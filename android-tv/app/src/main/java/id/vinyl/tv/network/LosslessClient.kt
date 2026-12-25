package id.vinyl.tv.network

import id.vinyl.tv.model.StreamInfo
import id.vinyl.tv.model.Track
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.Request
import org.json.JSONObject
import java.net.URLEncoder
import java.text.Normalizer
import kotlin.math.abs

/**
 * Pencari audio FLAC lossless lewat Tracks (tracks.monochrome.st),
 * diport dari api/_lossless.js milik Vinyl agar cocok ketat (judul, artis, durasi, versi).
 */
object LosslessClient {

    private const val BASE = "https://tracks.monochrome.st"
    private const val MAX_DURATION_DIFF_SEC = 15

    private val VERSION_WORDS = setOf(
        "live", "acoustic", "unplugged", "remix", "instrumental", "karaoke",
        "cover", "demo", "session", "rehearsal", "sped", "slowed", "nightcore",
        "orchestral", "piano", "8d", "extended", "reverb", "lofi", "spedup",
        "speedup", "acapella", "duet"
    )

    suspend fun findFlacStream(track: Track): StreamInfo? = withContext(Dispatchers.IO) {
        val query = listOf(track.artist, track.title)
            .filter { it.isNotBlank() }
            .joinToString(" ")
            .trim()
        if (query.isEmpty()) return@withContext null

        val encoded = URLEncoder.encode(query, "UTF-8")
        val req = Request.Builder()
            .url("$BASE/search/tracks?q=$encoded&limit=8")
            .header("User-Agent", HttpClients.DESKTOP_UA)
            .build()

        runCatching {
            HttpClients.client.newCall(req).execute().use { res ->
                if (!res.isSuccessful) return@use null
                val json = JSONObject(res.body?.string() ?: "{}")
                val arr = json.optJSONArray("tracks") ?: return@use null

                var bestId: String? = null
                var bestScore = Int.MIN_VALUE

                for (i in 0 until arr.length()) {
                    val candidate = arr.optJSONObject(i) ?: continue
                    if (!candidate.optBoolean("playable", true)) continue
                    val id = candidate.optString("trackId", "").ifBlank { candidate.optString("id", "") }
                    if (id.isBlank()) continue

                    val score = scoreCandidate(candidate, track)
                    if (score > bestScore) {
                        bestScore = score
                        bestId = id
                    }
                }

                if (bestId == null || bestScore < 100) return@use null
                StreamInfo(
                    url = "$BASE/track/${URLEncoder.encode(bestId, "UTF-8")}",
                    codec = "FLAC",
                    bitrateBps = 0,
                    lossless = true
                )
            }
        }.getOrNull()
    }

    private fun scoreCandidate(candidate: JSONObject, target: Track): Int {
        val targetTitle = titleKey(target.title)
        val candTitle = titleKey(candidate.optString("title", ""))
        if (targetTitle.isEmpty() || candTitle != targetTitle) return Int.MIN_VALUE

        var score = 100

        val targetArtist = slug(target.artist)
        if (targetArtist.isNotEmpty()) {
            val candArtists = extractArtists(candidate)
            val matched = candArtists.any { name ->
                val clean = slug(name)
                clean == targetArtist || clean.startsWith("$targetArtist ") || targetArtist.startsWith("$clean ")
            }
            if (!matched) return Int.MIN_VALUE
            score += 50
        }

        val candDurSec = (candidate.optLong("duration", 0L) / 1000L).toInt()
        if (target.durationSec > 0 && candDurSec > 0) {
            val diff = abs(target.durationSec - candDurSec)
            if (diff > MAX_DURATION_DIFF_SEC) return Int.MIN_VALUE
            score += when {
                diff <= 2 -> 30
                diff <= 5 -> 20
                else -> 5
            }
        }

        val targetVer = versionWords(target.title)
        val candVer = versionWords(candidate.optString("title", ""))
        if (targetVer != candVer) return Int.MIN_VALUE

        return score
    }

    private fun extractArtists(candidate: JSONObject): List<String> {
        val arr = candidate.optJSONArray("artists")
        if (arr != null && arr.length() > 0) {
            return buildList {
                for (i in 0 until arr.length()) {
                    val obj = arr.optJSONObject(i) ?: continue
                    val n = obj.optString("name", "").ifBlank { obj.optString("displayName", "") }
                    if (n.isNotBlank()) add(n)
                }
            }
        }
        val singleObj = candidate.optJSONObject("artist")
        val singleName = singleObj?.optString("name", "") ?: candidate.optString("artist", "")
        return if (singleName.isNotBlank()) listOf(singleName) else emptyList()
    }

    private fun slug(value: String): String {
        val norm = Normalizer.normalize(value, Normalizer.Form.NFKD)
            .replace(Regex("\\p{InCombiningDiacriticalMarks}+"), "")
            .lowercase()
            .replace(Regex("[^\\p{L}\\p{N}]+"), " ")
            .trim()
        return norm
    }

    private fun titleKey(raw: String): String {
        val stripped = raw
            .replace(Regex("\\([^)]*\\)"), " ")
            .replace(Regex("\\[[^]]*]"), " ")
        return slug(stripped)
    }

    private fun versionWords(raw: String): Set<String> =
        slug(raw).split(" ").filter { it in VERSION_WORDS }.toSet()
}
