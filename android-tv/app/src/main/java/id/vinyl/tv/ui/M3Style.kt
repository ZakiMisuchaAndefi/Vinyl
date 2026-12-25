package id.vinyl.tv.ui

import android.content.res.ColorStateList
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Outline
import android.graphics.drawable.GradientDrawable
import android.view.View
import android.view.ViewOutlineProvider
import android.view.animation.DecelerateInterpolator
import android.widget.ImageView
import androidx.core.content.ContextCompat
import id.vinyl.tv.R

/**
 * Helper visual Material 3 Expressive yang 100% hemat RAM/GPU untuk Android TV:
 * - Rounded corner hardware-accelerated via ViewOutlineProvider (tanpa duplikasi bitmap).
 * - Animasi fokus D-Pad ringan (scale GPU).
 * - Ekstraktor warna dominan 16x16 untuk dynamic ambient tint ala Mochy / Material You.
 */
object M3Style {

    private val interpolator = DecelerateInterpolator(1.6f)

    fun dp(view: View, dp: Float): Float = dp * view.resources.displayMetrics.density

    fun clipRounded(view: View, radiusDp: Float) {
        val px = dp(view, radiusDp)
        view.outlineProvider = object : ViewOutlineProvider() {
            override fun getOutline(v: View, outline: Outline) {
                outline.setRoundRect(0, 0, v.width, v.height, px)
            }
        }
        view.clipToOutline = true
    }

    fun attachFocusScale(view: View, scale: Float = 1.045f) {
        val existing = view.onFocusChangeListener
        view.setOnFocusChangeListener { v, hasFocus ->
            existing?.onFocusChange(v, hasFocus)
            v.animate()
                .scaleX(if (hasFocus) scale else 1f)
                .scaleY(if (hasFocus) scale else 1f)
                .setDuration(110L)
                .setInterpolator(interpolator)
                .start()
        }
    }

    fun attachIconButtonFocus(button: ImageView, scale: Float = 1.08f) {
        val ctx = button.context
        val tintFocused = ContextCompat.getColor(ctx, R.color.md_on_primary)
        val tintIdle = ContextCompat.getColor(ctx, R.color.md_on_surface)
        val tintSelected = ContextCompat.getColor(ctx, R.color.md_primary)

        fun applyTint(hasFocus: Boolean) {
            val c = when {
                hasFocus -> tintFocused
                button.isSelected -> tintSelected
                else -> tintIdle
            }
            button.imageTintList = ColorStateList.valueOf(c)
        }

        applyTint(button.hasFocus())
        button.setOnFocusChangeListener { v, hasFocus ->
            applyTint(hasFocus)
            v.animate()
                .scaleX(if (hasFocus) scale else 1f)
                .scaleY(if (hasFocus) scale else 1f)
                .setDuration(110L)
                .setInterpolator(interpolator)
                .start()
        }
    }

    fun refreshIconTint(button: ImageView) {
        val ctx = button.context
        val c = when {
            button.hasFocus() -> ContextCompat.getColor(ctx, R.color.md_on_primary)
            button.isSelected -> ContextCompat.getColor(ctx, R.color.md_primary)
            else -> ContextCompat.getColor(ctx, R.color.md_on_surface)
        }
        button.imageTintList = ColorStateList.valueOf(c)
    }

    /**
     * Sampling cepat 16x16 piksel dari cover art untuk menghasilkan warna aksen dinamis.
     */
    fun extractAccentColor(bitmap: Bitmap): Int {
        val w = bitmap.width
        val h = bitmap.height
        if (w <= 0 || h <= 0) return Color.parseColor("#7C1E47")

        val stepX = (w / 12).coerceAtLeast(1)
        val stepY = (h / 12).coerceAtLeast(1)
        val hsv = FloatArray(3)

        var bestColor = Color.parseColor("#7C1E47")
        var bestScore = -1f

        var y = stepY
        while (y < h - stepY) {
            var x = stepX
            while (x < w - stepX) {
                val pixel = bitmap.getPixel(x, y)
                Color.colorToHSV(pixel, hsv)
                val sat = hsv[1]
                val value = hsv[2]
                // Utamakan warna yang cukup jenuh dan tidak terlalu gelap/putih
                if (value in 0.22f..0.92f && sat > 0.25f) {
                    val score = sat * 1.4f + (1f - kotlin.math.abs(value - 0.55f))
                    if (score > bestScore) {
                        bestScore = score
                        bestColor = pixel
                    }
                }
                x += stepX
            }
            y += stepY
        }
        return bestColor
    }

    /**
     * Membuat background kartu Now Playing dengan subtle dynamic gradient ke Pure AMOLED.
     */
    fun createAmbientCardDrawable(view: View, accentColor: Int): GradientDrawable {
        val topTint = blendOver(Color.parseColor("#0C090D"), accentColor, 0.26f)
        val bottomTint = Color.parseColor("#0C090D")
        val strokeColor = blendOver(Color.parseColor("#2A212C"), accentColor, 0.35f)
        return GradientDrawable(
            GradientDrawable.Orientation.TOP_BOTTOM,
            intArrayOf(topTint, bottomTint)
        ).apply {
            cornerRadius = dp(view, 28f)
            setStroke(dp(view, 1f).toInt().coerceAtLeast(1), strokeColor)
        }
    }

    private fun blendOver(base: Int, overlay: Int, ratio: Float): Int {
        val inv = 1f - ratio
        val r = (Color.red(base) * inv + Color.red(overlay) * ratio).toInt().coerceIn(0, 255)
        val g = (Color.green(base) * inv + Color.green(overlay) * ratio).toInt().coerceIn(0, 255)
        val b = (Color.blue(base) * inv + Color.blue(overlay) * ratio).toInt().coerceIn(0, 255)
        return Color.rgb(r, g, b)
    }
}
