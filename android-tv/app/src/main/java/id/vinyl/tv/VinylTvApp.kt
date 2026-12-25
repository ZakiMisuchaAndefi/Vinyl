package id.vinyl.tv

import android.app.Application
import android.content.ComponentCallbacks2
import id.vinyl.tv.data.ImageLoader
import id.vinyl.tv.data.LocalStore
import id.vinyl.tv.player.PlaybackController

class VinylTvApp : Application() {

    lateinit var store: LocalStore
        private set

    lateinit var playback: PlaybackController
        private set

    override fun onCreate() {
        super.onCreate()
        store = LocalStore(this)
        playback = PlaybackController(this, store)
    }

    override fun onTrimMemory(level: Int) {
        super.onTrimMemory(level)
        if (level >= ComponentCallbacks2.TRIM_MEMORY_MODERATE) {
            ImageLoader.clearMemory()
        }
    }

    override fun onLowMemory() {
        super.onLowMemory()
        ImageLoader.clearMemory()
    }
}
