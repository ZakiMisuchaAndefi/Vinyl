package id.vinyl.tv.data

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.LruCache
import android.widget.ImageView
import id.vinyl.tv.R
import id.vinyl.tv.network.HttpClients
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.Request
import java.util.WeakHashMap

/**
 * Loader sampul lagu ultra-ringan khusus Android TV spek rendah:
 * - Cache memori dibatasi ketat (maks 10 MB atau 1/16 heap) agar tidak bikin OOM.
 * - Downsampling otomatis memakai inSampleSize sesuai ukuran target view.
 * - Membatalkan request lama saat RecyclerView di-scroll cepat.
 */
object ImageLoader {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val activeJobs = WeakHashMap<ImageView, Job>()

    private val cacheSizeKb: Int = run {
        val maxKb = (Runtime.getRuntime().maxMemory() / 1024L).toInt()
        minOf(maxKb / 16, 10 * 1024) // maks 10 MB
    }

    private val cache = object : LruCache<String, Bitmap>(cacheSizeKb.coerceAtLeast(2048)) {
        override fun sizeOf(key: String, value: Bitmap): Int = value.byteCount / 1024
    }

    fun load(
        imageView: ImageView,
        url: String?,
        targetPx: Int = 256,
        onLoaded: ((Bitmap) -> Unit)? = null
    ) {
        activeJobs.remove(imageView)?.cancel()
        if (url.isNullOrBlank()) {
            imageView.setImageResource(R.drawable.ic_vinyl_placeholder)
            return
        }

        val cacheKey = "$url@$targetPx"
        cache.get(cacheKey)?.let { cached ->
            if (!cached.isRecycled) {
                imageView.setImageBitmap(cached)
                onLoaded?.invoke(cached)
                return
            }
        }

        imageView.setImageResource(R.drawable.ic_vinyl_placeholder)
        imageView.tag = cacheKey

        val job = scope.launch {
            val bitmap = fetchDecodedBitmap(url, targetPx)
            if (bitmap != null) {
                cache.put(cacheKey, bitmap)
                withContext(Dispatchers.Main) {
                    if (imageView.tag == cacheKey) {
                        imageView.setImageBitmap(bitmap)
                        onLoaded?.invoke(bitmap)
                    }
                }
            }
        }
        activeJobs[imageView] = job
    }

    suspend fun loadBitmap(url: String?, targetPx: Int = 256): Bitmap? {
        if (url.isNullOrBlank()) return null
        val cacheKey = "$url@$targetPx"
        cache.get(cacheKey)?.let { cached ->
            if (!cached.isRecycled) return cached
        }
        return withContext(Dispatchers.IO) {
            fetchDecodedBitmap(url, targetPx)?.also { bmp ->
                cache.put(cacheKey, bmp)
            }
        }
    }

    fun clearMemory() {
        cache.evictAll()
    }

    private fun fetchDecodedBitmap(url: String, targetPx: Int): Bitmap? {
        return runCatching {
            val request = Request.Builder()
                .url(url)
                .header("User-Agent", HttpClients.DESKTOP_UA)
                .build()
            HttpClients.client.newCall(request).execute().use { response ->
                if (!response.isSuccessful) return null
                val bytes = response.body?.bytes() ?: return null
                decodeSampled(bytes, targetPx)
            }
        }.getOrNull()
    }

    private fun decodeSampled(bytes: ByteArray, reqSize: Int): Bitmap? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        var inSampleSize = 1
        val maxDim = maxOf(bounds.outWidth, bounds.outHeight)
        while (maxDim / (inSampleSize * 2) >= reqSize) {
            inSampleSize *= 2
        }
        val opts = BitmapFactory.Options().apply {
            this.inSampleSize = inSampleSize
            inPreferredConfig = Bitmap.Config.RGB_565 // 2 byte/pixel: hemat 50% RAM di TV!
        }
        return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, opts)
    }
}
