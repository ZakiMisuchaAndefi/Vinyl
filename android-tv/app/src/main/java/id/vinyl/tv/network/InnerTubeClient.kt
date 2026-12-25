package id.vinyl.tv.network

import id.vinyl.tv.model.AudioQuality
import id.vinyl.tv.model.StreamInfo
import id.vinyl.tv.model.Track
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject

/**
 * Port langsung dari api/_innertube.js, api/_lib.js (visionOS), dan api/radio.js milik Vinyl.
 * Berjalan langsung dari Android TV tanpa butuh server proxy tambahan.
 */
object InnerTubeClient {

    private const val YT_API_BASE = "https://youtubei.googleapis.com/youtubei/v1/"
    private const val YT_WEB_KEY = "AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8"
    private const val YT_MUSIC_KEY = "AIzaSyC9XL3ZjWddXya6X74dJoCTL-WEYFDNX30"
    private const val MUSIC_SONGS_PARAMS = "EgWKAQIIAWoKEAkQBRAKEAMQBA%3D%3D"
    private const val SIGNATURE_TIMESTAMP = 20754
    private const val BOOTSTRAP_TTL_MS = 30L * 60L * 1000L

    private val JSON_MEDIA = "application/json; charset=utf-8".toMediaType()
    private val ID_REGEX = Regex("^[A-Za-z0-9_-]{11}$")
    private val SKIP_RADIO_REGEX = Regex(
        "full album|compilation|kompilasi|podcast|medley|nonstop|non-stop|greatest hits|mega hits|dj mix|megamix",
        RegexOption.IGNORE_CASE
    )

    private data class BootstrapSession(
        val visitorData: String,
        val cookies: String,
        val createdAtMs: Long
    )

    private val bootstrapMutex = Mutex()
    @Volatile
    private var cachedBootstrap: BootstrapSession? = null

    suspend fun search(query: String, limit: Int = 25): List<Track> = withContext(Dispatchers.IO) {
        val clean = query.trim().take(80)
        if (clean.isEmpty()) return@withContext emptyList()

        // Coba YouTube Music (Songs) dulu untuk hasil musik bersih; fallback ke YouTube Web.
        val musicTracks = runCatching { searchMusic(clean, limit) }.getOrDefault(emptyList())
        if (musicTracks.isNotEmpty()) return@withContext musicTracks
        runCatching { searchWeb(clean, limit) }.getOrDefault(emptyList())
    }

    private fun searchMusic(query: String, limit: Int): List<Track> {
        val body = JSONObject().apply {
            put("context", JSONObject().put("client", JSONObject().apply {
                put("clientName", "WEB_REMIX")
                put("clientVersion", "1.20230724.00.00")
                put("gl", "US")
                put("hl", "en")
            }))
            put("query", query)
            put("params", MUSIC_SONGS_PARAMS)
        }
        val req = Request.Builder()
            .url("${YT_API_BASE}search?key=$YT_MUSIC_KEY&alt=json&prettyPrint=false")
            .post(body.toString().toRequestBody(JSON_MEDIA))
            .header("User-Agent", HttpClients.DESKTOP_UA)
            .header("X-YouTube-Client-Name", "67")
            .header("X-YouTube-Client-Version", "1.20230724.00.00")
            .header("Origin", "https://music.youtube.com")
            .header("Referer", "https://music.youtube.com/")
            .build()

        HttpClients.client.newCall(req).execute().use { res ->
            if (!res.isSuccessful) error("InnerTube music search HTTP ${res.code}")
            val json = JSONObject(res.body?.string() ?: "{}")
            val items = mutableListOf<JSONObject>()
            collectKey(json, "musicResponsiveListItemRenderer", items, 0)

            val seen = HashSet<String>()
            val out = mutableListOf<Track>()
            for (item in items) {
                val track = parseMusicItem(item) ?: continue
                if (seen.add(track.id)) {
                    out.add(track)
                    if (out.size >= limit) break
                }
            }
            return out
        }
    }

    private fun searchWeb(query: String, limit: Int): List<Track> {
        val body = JSONObject().apply {
            put("context", JSONObject().put("client", JSONObject().apply {
                put("clientName", "WEB")
                put("clientVersion", "2.20250626.01.00")
                put("gl", "US")
                put("hl", "en")
            }))
            put("query", query)
            put("params", "EgIQAQ%3D%3D")
        }
        val req = Request.Builder()
            .url("${YT_API_BASE}search?key=$YT_WEB_KEY&alt=json&prettyPrint=false")
            .post(body.toString().toRequestBody(JSON_MEDIA))
            .header("User-Agent", HttpClients.DESKTOP_UA)
            .header("X-YouTube-Client-Name", "1")
            .header("X-YouTube-Client-Version", "2.20250626.01.00")
            .header("Referer", "https://www.youtube.com/")
            .build()

        HttpClients.client.newCall(req).execute().use { res ->
            if (!res.isSuccessful) error("InnerTube web search HTTP ${res.code}")
            val json = JSONObject(res.body?.string() ?: "{}")
            val items = mutableListOf<JSONObject>()
            collectKey(json, "videoRenderer", items, 0)

            val seen = HashSet<String>()
            val out = mutableListOf<Track>()
            for (item in items) {
                val id = item.optString("videoId", "")
                if (!ID_REGEX.matches(id) || !seen.add(id)) continue
                val title = extractText(item.opt("title")).trim()
                if (title.isEmpty()) continue
                val artist = extractText(item.opt("ownerText")).ifBlank {
                    extractText(item.opt("shortBylineText"))
                }.trim()
                val duration = parseDuration(extractText(item.opt("lengthText")))
                if (duration in 1..25) continue // skip short clips
                out.add(Track(id = id, title = title, artist = artist, durationSec = duration))
                if (out.size >= limit) break
            }
            return out
        }
    }

    /**
     * Resolusi URL audio YouTube memakai klien visionOS agar stream bisa diputar penuh
     * tanpa terputus 403 di atas 1 MB.
     */
    suspend fun resolveAudio(videoId: String, quality: AudioQuality): StreamInfo? =
        withContext(Dispatchers.IO) {
            if (!ID_REGEX.matches(videoId)) return@withContext null

            var session = getBootstrap(force = false)
            var result = requestVisionOsPlayer(videoId, session, quality)
            if (result == null) {
                // Ulangi sekali dengan sesi bootstrap baru bila visitorData kedaluwarsa.
                session = getBootstrap(force = true)
                result = requestVisionOsPlayer(videoId, session, quality)
            }
            result
        }

    suspend fun getRadioTracks(videoId: String, limit: Int = 25): List<Track> =
        withContext(Dispatchers.IO) {
            if (!ID_REGEX.matches(videoId)) return@withContext emptyList()
            val body = JSONObject().apply {
                put("context", JSONObject().put("client", JSONObject().apply {
                    put("clientName", "WEB")
                    put("clientVersion", "2.20250626.01.00")
                    put("clientScreen", "WATCH")
                    put("platform", "DESKTOP")
                    put("hl", "en")
                    put("gl", "US")
                }))
                put("videoId", videoId)
                put("playlistId", "RD$videoId")
            }
            val req = Request.Builder()
                .url("${YT_API_BASE}next?prettyPrint=false")
                .post(body.toString().toRequestBody(JSON_MEDIA))
                .header("User-Agent", HttpClients.DESKTOP_UA)
                .header("X-YouTube-Client-Name", "1")
                .header("X-YouTube-Client-Version", "2.20250626.01.00")
                .header("Referer", "https://www.youtube.com/")
                .build()

            runCatching {
                HttpClients.client.newCall(req).execute().use { res ->
                    if (!res.isSuccessful) return@use emptyList()
                    val json = JSONObject(res.body?.string() ?: "{}")
                    val renderers = mutableListOf<JSONObject>()
                    collectKey(json, "playlistPanelVideoRenderer", renderers, 0)

                    val seen = HashSet<String>().apply { add(videoId) }
                    val out = mutableListOf<Track>()
                    for (r in renderers) {
                        val id = r.optString("videoId", "")
                        if (!ID_REGEX.matches(id) || !seen.add(id)) continue
                        val title = extractText(r.opt("title")).trim()
                        val artist = extractText(r.opt("shortBylineText")).ifBlank {
                            extractText(r.opt("longBylineText"))
                        }.trim()
                        val duration = parseDuration(extractText(r.opt("lengthText")))
                        if (title.isEmpty() || duration < 60 || duration > 600) continue
                        if (SKIP_RADIO_REGEX.containsMatchIn(title) || SKIP_RADIO_REGEX.containsMatchIn(artist)) continue
                        out.add(Track(id = id, title = title, artist = artist, durationSec = duration))
                        if (out.size >= limit) break
                    }
                    out
                }
            }.getOrDefault(emptyList())
        }

    private suspend fun getBootstrap(force: Boolean): BootstrapSession {
        val current = cachedBootstrap
        if (!force && current != null && System.currentTimeMillis() - current.createdAtMs < BOOTSTRAP_TTL_MS) {
            return current
        }
        return bootstrapMutex.withLock {
            val again = cachedBootstrap
            if (!force && again != null && System.currentTimeMillis() - again.createdAtMs < BOOTSTRAP_TTL_MS) {
                return again
            }
            val loaded = fetchBootstrapSession()
            cachedBootstrap = loaded
            loaded
        }
    }

    private fun fetchBootstrapSession(): BootstrapSession {
        val req = Request.Builder()
            .url("https://www.youtube.com/")
            .header("User-Agent", HttpClients.VISIONOS_UA)
            .header("Accept-Language", "en-us,en;q=0.5")
            .build()
        HttpClients.client.newCall(req).execute().use { res ->
            val html = res.body?.string() ?: ""
            val cookies = res.headers("Set-Cookie")
                .mapNotNull { it.substringBefore(';').trim().takeIf(String::isNotEmpty) }
                .distinctBy { it.substringBefore('=') }
                .joinToString("; ")
            val visitorMatch = Regex("\"visitorData\":\"(.*?)\"").find(html)
            val visitorData = visitorMatch?.groupValues?.getOrNull(1) ?: ""
            return BootstrapSession(visitorData, cookies, System.currentTimeMillis())
        }
    }

    private fun requestVisionOsPlayer(
        videoId: String,
        session: BootstrapSession,
        quality: AudioQuality
    ): StreamInfo? {
        val clientObj = JSONObject().apply {
            put("clientName", "VISIONOS")
            put("clientVersion", "1.02")
            put("deviceMake", "Apple")
            put("deviceModel", "RealityDevice17,1")
            put("userAgent", HttpClients.VISIONOS_UA)
            put("osName", "visionOS")
            put("osVersion", "26.5.23O471")
            put("hl", "en")
            put("timeZone", "UTC")
            put("utcOffsetMinutes", 0)
            if (session.visitorData.isNotEmpty()) put("visitorData", session.visitorData)
        }
        val body = JSONObject().apply {
            put("context", JSONObject().put("client", clientObj))
            put("videoId", videoId)
            put("playbackContext", JSONObject().put(
                "contentPlaybackContext",
                JSONObject().apply {
                    put("html5Preference", "HTML5_PREF_WANTS")
                    put("signatureTimestamp", SIGNATURE_TIMESTAMP)
                }
            ))
            put("contentCheckOk", true)
            put("racyCheckOk", true)
        }

        val reqBuilder = Request.Builder()
            .url("https://www.youtube.com/youtubei/v1/player?prettyPrint=false&key=$YT_WEB_KEY")
            .post(body.toString().toRequestBody(JSON_MEDIA))
            .header("User-Agent", HttpClients.VISIONOS_UA)
            .header("X-Youtube-Client-Name", "101")
            .header("X-Youtube-Client-Version", "1.02")
            .header("Origin", "https://www.youtube.com")
        if (session.visitorData.isNotEmpty()) {
            reqBuilder.header("X-Goog-Visitor-Id", session.visitorData)
        }
        if (session.cookies.isNotEmpty()) {
            reqBuilder.header("Cookie", session.cookies)
        }

        return runCatching {
            HttpClients.client.newCall(reqBuilder.build()).execute().use { res ->
                if (!res.isSuccessful) return@use null
                val json = JSONObject(res.body?.string() ?: "{}")
                val streamingData = json.optJSONObject("streamingData") ?: return@use null
                val adaptive = streamingData.optJSONArray("adaptiveFormats") ?: JSONArray()

                val candidates = mutableListOf<JSONObject>()
                for (i in 0 until adaptive.length()) {
                    val f = adaptive.optJSONObject(i) ?: continue
                    val mime = f.optString("mimeType", "").lowercase()
                    val url = f.optString("url", "")
                    if (mime.startsWith("audio/") && url.startsWith("http")) {
                        candidates.add(f)
                    }
                }
                if (candidates.isEmpty()) return@use null

                val limit = quality.maxBitrateBps
                val filtered = candidates.filter { it.optInt("bitrate", 0) <= limit }
                val pool = if (filtered.isNotEmpty()) filtered else candidates

                // Utamakan bitrate tertinggi (dan Opus jika setara).
                val best = pool.maxWithOrNull(
                    compareBy<JSONObject> { it.optInt("bitrate", 0) }
                        .thenBy { if (it.optString("mimeType").contains("opus", true)) 1 else 0 }
                ) ?: return@use null

                val mime = best.optString("mimeType", "").lowercase()
                val codec = when {
                    mime.contains("opus") || mime.contains("webm") -> "OPUS"
                    mime.contains("mp4a") || mime.contains("aac") || mime.contains("mp4") -> "AAC"
                    else -> "AUDIO"
                }

                StreamInfo(
                    url = best.getString("url"),
                    codec = codec,
                    bitrateBps = best.optInt("bitrate", 0),
                    lossless = false,
                    headers = mapOf("User-Agent" to HttpClients.VISIONOS_UA)
                )
            }
        }.getOrNull()
    }

    private fun parseMusicItem(item: JSONObject): Track? {
        val videoId = item.optJSONObject("playlistItemData")?.optString("videoId", "")
            ?.takeIf { ID_REGEX.matches(it) }
            ?: findVideoId(item)
            ?: return null

        val cols = item.optJSONArray("flexColumns") ?: return null
        val title = cols.optJSONObject(0)
            ?.optJSONObject("musicResponsiveListItemFlexColumnRenderer")
            ?.opt("text")
            ?.let(::extractText)
            ?.trim()
            .orEmpty()
        if (title.isEmpty()) return null

        val metaRuns = cols.optJSONObject(1)
            ?.optJSONObject("musicResponsiveListItemFlexColumnRenderer")
            ?.optJSONObject("text")
            ?.optJSONArray("runs")

        var artist = ""
        var duration = 0
        if (metaRuns != null) {
            val parts = mutableListOf<String>()
            for (i in 0 until metaRuns.length()) {
                val txt = metaRuns.optJSONObject(i)?.optString("text", "")?.trim().orEmpty()
                if (txt.isEmpty() || txt == "•" || txt == "·") continue
                val dur = parseDuration(txt)
                if (dur > 0 && Regex("^\\d+:\\d{2}(:\\d{2})?$").matches(txt)) {
                    duration = dur
                } else if (!txt.equals("Song", true) && !txt.equals("Video", true)) {
                    parts.add(txt)
                }
            }
            artist = parts.firstOrNull().orEmpty()
        }

        val thumb = item.optJSONObject("thumbnail")
            ?.optJSONObject("musicThumbnailRenderer")
            ?.optJSONObject("thumbnail")
            ?.optJSONArray("thumbnails")
            ?.let { arr -> if (arr.length() > 0) arr.optJSONObject(arr.length() - 1)?.optString("url") else null }
            ?.takeIf { it.startsWith("http") }
            ?: "https://i.ytimg.com/vi/$videoId/hqdefault.jpg"

        return Track(
            id = videoId,
            title = title,
            artist = artist,
            durationSec = duration,
            thumbnailUrl = thumb
        )
    }

    private fun findVideoId(node: Any?, depth: Int = 0): String? {
        if (node == null || depth > 12) return null
        when (node) {
            is JSONObject -> {
                val v = node.optString("videoId", "")
                if (ID_REGEX.matches(v)) return v
                val keys = node.keys()
                while (keys.hasNext()) {
                    findVideoId(node.opt(keys.next()), depth + 1)?.let { return it }
                }
            }
            is JSONArray -> {
                for (i in 0 until node.length()) {
                    findVideoId(node.opt(i), depth + 1)?.let { return it }
                }
            }
        }
        return null
    }

    private fun collectKey(node: Any?, targetKey: String, out: MutableList<JSONObject>, depth: Int) {
        if (node == null || depth > 35 || out.size > 80) return
        when (node) {
            is JSONObject -> {
                node.optJSONObject(targetKey)?.let { out.add(it) }
                val keys = node.keys()
                while (keys.hasNext()) {
                    val k = keys.next()
                    if (k == targetKey) continue
                    collectKey(node.opt(k), targetKey, out, depth + 1)
                }
            }
            is JSONArray -> {
                for (i in 0 until node.length()) {
                    collectKey(node.opt(i), targetKey, out, depth + 1)
                }
            }
        }
    }

    private fun extractText(node: Any?): String = when (node) {
        null -> ""
        is String -> node
        is JSONObject -> {
            val simple = node.optString("simpleText", "")
            if (simple.isNotEmpty()) simple
            else {
                val runs = node.optJSONArray("runs")
                if (runs != null) {
                    buildString {
                        for (i in 0 until runs.length()) {
                            append(runs.optJSONObject(i)?.optString("text", "").orEmpty())
                        }
                    }
                } else node.optString("text", "")
            }
        }
        else -> ""
    }

    private fun parseDuration(raw: String): Int {
        val parts = raw.trim().split(":")
        if (parts.size !in 2..3) return 0
        var total = 0
        for (p in parts) {
            val n = p.toIntOrNull() ?: return 0
            total = total * 60 + n
        }
        return total
    }
}
