package id.vinyl.tv.network

import id.vinyl.tv.model.LyricLine
import id.vinyl.tv.model.LyricsResult
import id.vinyl.tv.model.Track
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.Request
import org.json.JSONArray
import java.net.URLEncoder
import java.text.Normalizer
import kotlin.math.abs

/**
 * Pencarian lirik sinkron dari LRCLIB (lrclib.net), diport dari js/lyrics.js milik Vinyl.
 */
object LyricsClient {

    private const val ENDPOINT = "https://lrclib.net/api/search"
    private const val CLIENT_HEADER = "VinylTV (https://github.com/ZakiMisuchaAndefi/Vinyl)"
    private val LRC_TAG = Regex("\\[(\\d{1,2}):(\\d{2})(?:\\.(\\d{1,3}))?]")

    private val cache = object : LinkedHashMap<String, LyricsResult?>(32, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, LyricsResult?>?): Boolean =
            size > 40
    }

    suspend fun lookup(track: Track): LyricsResult? = withContext(Dispatchers.IO) {
        synchronized(cache) {
            if (cache.containsKey(track.id)) return@withContext cache[track.id]
        }

        val query = listOf(track.artist, track.title)
            .filter { it.isNotBlank() }
            .joinToString(" ")
            .trim()
        if (query.isEmpty()) return@withContext null

        val url = "$ENDPOINT?q=${URLEncoder.encode(query, "UTF-8")}"
        val req = Request.Builder()
            .url(url)
            .header("Lrclib-Client", CLIENT_HEADER)
            .header("User-Agent", CLIENT_HEADER)
            .build()

        val result = runCatching {
            HttpClients.client.newCall(req).execute().use { res ->
                if (!res.isSuccessful) return@use null
                val arr = JSONArray(res.body?.string() ?: "[]")
                findBestMatch(arr, track)
            }
        }.getOrNull()

        synchronized(cache) {
            cache[track.id] = result
        }
        result
    }

    private fun findBestMatch(records: JSONArray, track: Track): LyricsResult? {
        val targetTitle = normalize(track.title)
        val targetArtist = normalize(track.artist)
        if (targetTitle.isEmpty()) return null

        var bestLyrics: String? = null
        var bestSynced = false
        var bestScore = -1

        for (i in 0 until records.length()) {
            val rec = records.optJSONObject(i) ?: continue
            val candTitle = normalize(rec.optString("trackName", ""))
            val candArtist = normalize(rec.optString("artistName", ""))
            if (candTitle.isEmpty()) continue

            val titleMatches = candTitle == targetTitle ||
                (targetTitle.length > 3 && (candTitle.contains(targetTitle) || targetTitle.contains(candTitle)))
            if (!titleMatches) continue

            val artistMatches = targetArtist.isEmpty() || candArtist.isEmpty() ||
                candArtist == targetArtist || candArtist.contains(targetArtist) || targetArtist.contains(candArtist)
            if (!artistMatches) continue

            val candDur = rec.optDouble("duration", 0.0).toInt()
            if (track.durationSec > 0 && candDur > 0 && abs(track.durationSec - candDur) > 12) continue

            val synced = rec.optString("syncedLyrics", "").trim()
            val plain = rec.optString("plainLyrics", "").trim()
            val raw = synced.ifEmpty { plain }
            if (raw.isEmpty()) continue

            val score = (if (candTitle == targetTitle) 4 else 2) +
                (if (candArtist == targetArtist) 3 else 1) +
                (if (synced.isNotEmpty()) 2 else 0)

            if (score > bestScore) {
                bestScore = score
                bestLyrics = raw
                bestSynced = synced.isNotEmpty()
            }
        }

        val lyrics = bestLyrics ?: return null
        return if (bestSynced) {
            val parsed = parseLrc(lyrics)
            if (parsed.isNotEmpty()) LyricsResult(synced = true, lines = parsed)
            else LyricsResult(synced = false, lines = parsePlain(lyrics))
        } else {
            LyricsResult(synced = false, lines = parsePlain(lyrics))
        }
    }

    private fun parseLrc(raw: String): List<LyricLine> {
        val out = mutableListOf<LyricLine>()
        raw.lineSequence().forEach { line ->
            val matches = LRC_TAG.findAll(line).toList()
            if (matches.isEmpty()) return@forEach
            val text = LRC_TAG.replace(line, "").trim()
            if (text.isEmpty()) return@forEach
            for (m in matches) {
                val min = m.groupValues[1].toLongOrNull() ?: 0L
                val sec = m.groupValues[2].toLongOrNull() ?: 0L
                val fracRaw = m.groupValues[3]
                val ms = when (fracRaw.length) {
                    1 -> (fracRaw.toLongOrNull() ?: 0L) * 100L
                    2 -> (fracRaw.toLongOrNull() ?: 0L) * 10L
                    3 -> fracRaw.toLongOrNull() ?: 0L
                    else -> 0L
                }
                out.add(LyricLine((min * 60L + sec) * 1000L + ms, text))
            }
        }
        return out.sortedBy { it.timeMs }
    }

    private fun parsePlain(raw: String): List<LyricLine> =
        raw.lineSequence()
            .map { it.trim() }
            .filter { it.isNotEmpty() }
            .mapIndexed { idx, s -> LyricLine(idx.toLong(), s) }
            .toList()

    private fun normalize(value: String): String =
        Normalizer.normalize(value, Normalizer.Form.NFKD)
            .replace(Regex("\\p{InCombiningDiacriticalMarks}+"), "")
            .lowercase()
            .replace(Regex("[^\\p{L}\\p{N}]+"), " ")
            .trim()
}
