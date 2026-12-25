package id.vinyl.tv.model

import org.json.JSONObject

data class Track(
    val id: String,
    val title: String,
    val artist: String,
    val durationSec: Int = 0,
    val thumbnailUrl: String = "https://i.ytimg.com/vi/$id/hqdefault.jpg"
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("id", id)
        put("title", title)
        put("artist", artist)
        put("durationSec", durationSec)
        put("thumbnailUrl", thumbnailUrl)
    }

    companion object {
        fun fromJson(obj: JSONObject): Track? {
            val id = obj.optString("id", "").trim()
            val title = obj.optString("title", "").trim()
            if (id.isEmpty() || title.isEmpty()) return null
            return Track(
                id = id,
                title = title,
                artist = obj.optString("artist", ""),
                durationSec = obj.optInt("durationSec", 0),
                thumbnailUrl = obj.optString(
                    "thumbnailUrl",
                    "https://i.ytimg.com/vi/$id/hqdefault.jpg"
                )
            )
        }
    }
}

data class StreamInfo(
    val url: String,
    val codec: String,
    val bitrateBps: Int = 0,
    val lossless: Boolean = false,
    val headers: Map<String, String> = emptyMap()
) {
    fun badgeText(): String = when {
        lossless -> "FLAC"
        bitrateBps >= 1000 -> "$codec · ${bitrateBps / 1000} kbps"
        else -> codec
    }
}

data class LyricLine(
    val timeMs: Long,
    val text: String
)

data class LyricsResult(
    val synced: Boolean,
    val lines: List<LyricLine>
)

enum class AudioQuality(val label: String, val maxBitrateBps: Int) {
    FLAC("FLAC Lossless (Otomatis)", Int.MAX_VALUE),
    BEST("Terbaik (YouTube)", Int.MAX_VALUE),
    MEDIUM("Hemat Data (~160 kbps)", 170_000),
    LOW("Sangat Hemat (~96 kbps)", 96_000)
}
