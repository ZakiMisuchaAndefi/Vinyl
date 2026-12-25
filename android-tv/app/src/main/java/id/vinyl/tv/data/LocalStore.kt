package id.vinyl.tv.data

import android.content.Context
import id.vinyl.tv.model.AudioQuality
import id.vinyl.tv.model.Track
import org.json.JSONArray

/**
 * Penyimpanan lokal super ringan memakai SharedPreferences + JSON.
 * Tidak membutuhkan SQLite/Room sehingga startup TV tetap cepat dan hemat RAM.
 */
class LocalStore(context: Context) {

    private val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    fun getFavorites(): List<Track> = readTrackList(KEY_FAVORITES)

    fun isFavorite(trackId: String): Boolean =
        getFavorites().any { it.id == trackId }

    fun toggleFavorite(track: Track): Boolean {
        val list = getFavorites().toMutableList()
        val idx = list.indexOfFirst { it.id == track.id }
        val nowFavorite = if (idx >= 0) {
            list.removeAt(idx)
            false
        } else {
            list.add(0, track)
            if (list.size > MAX_FAVORITES) list.subList(MAX_FAVORITES, list.size).clear()
            true
        }
        writeTrackList(KEY_FAVORITES, list)
        return nowFavorite
    }

    fun getHistory(): List<Track> = readTrackList(KEY_HISTORY)

    fun addToHistory(track: Track) {
        val list = getHistory().toMutableList()
        list.removeAll { it.id == track.id }
        list.add(0, track)
        if (list.size > MAX_HISTORY) {
            list.subList(MAX_HISTORY, list.size).clear()
        }
        writeTrackList(KEY_HISTORY, list)
    }

    fun getQuality(): AudioQuality {
        val raw = prefs.getString(KEY_QUALITY, AudioQuality.FLAC.name) ?: AudioQuality.FLAC.name
        return runCatching { AudioQuality.valueOf(raw) }.getOrDefault(AudioQuality.FLAC)
    }

    fun setQuality(quality: AudioQuality) {
        prefs.edit().putString(KEY_QUALITY, quality.name).apply()
    }

    fun isRadioEnabled(): Boolean = prefs.getBoolean(KEY_RADIO_ENABLED, true)

    fun setRadioEnabled(enabled: Boolean) {
        prefs.edit().putBoolean(KEY_RADIO_ENABLED, enabled).apply()
    }

    private fun readTrackList(key: String): List<Track> {
        val raw = prefs.getString(key, null) ?: return emptyList()
        return runCatching {
            val arr = JSONArray(raw)
            buildList(arr.length()) {
                for (i in 0 until arr.length()) {
                    val obj = arr.optJSONObject(i) ?: continue
                    Track.fromJson(obj)?.let(::add)
                }
            }
        }.getOrDefault(emptyList())
    }

    private fun writeTrackList(key: String, tracks: List<Track>) {
        val arr = JSONArray()
        tracks.forEach { arr.put(it.toJson()) }
        prefs.edit().putString(key, arr.toString()).apply()
    }

    companion object {
        private const val PREFS_NAME = "vinyl_tv_store"
        private const val KEY_FAVORITES = "favorites_v1"
        private const val KEY_HISTORY = "history_v1"
        private const val KEY_QUALITY = "quality_v1"
        private const val KEY_RADIO_ENABLED = "radio_enabled_v1"
        private const val MAX_HISTORY = 40
        private const val MAX_FAVORITES = 200
    }
}
