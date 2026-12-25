package id.vinyl.tv.ui

import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.view.LayoutInflater
import android.view.ViewGroup
import androidx.annotation.DrawableRes
import androidx.recyclerview.widget.RecyclerView
import id.vinyl.tv.databinding.ItemQuickCardBinding

data class QuickStartItem(
    val title: String,
    val query: String,
    @DrawableRes val iconRes: Int,
    val badgeBgColor: Int,
    val iconTintColor: Int
)

/**
 * Grid Quick Start 3x2 bergaya Material 3 Expressive (seperti Vinyl Web & Desktop).
 */
class QuickChipAdapter(
    private val items: List<QuickStartItem>,
    private val onClick: (QuickStartItem) -> Unit
) : RecyclerView.Adapter<QuickChipAdapter.Holder>() {

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): Holder {
        val binding = ItemQuickCardBinding.inflate(LayoutInflater.from(parent.context), parent, false)
        M3Style.attachFocusScale(binding.root, scale = 1.04f)
        return Holder(binding)
    }

    override fun onBindViewHolder(holder: Holder, position: Int) {
        val item = items[position]
        holder.binding.txtQuickTitle.text = item.title
        holder.binding.imgQuickIcon.setImageResource(item.iconRes)
        holder.binding.imgQuickIcon.imageTintList = ColorStateList.valueOf(item.iconTintColor)
        holder.binding.imgQuickIcon.background = GradientDrawable().apply {
            shape = GradientDrawable.OVAL
            setColor(item.badgeBgColor)
        }
        holder.binding.root.setOnClickListener { onClick(item) }
    }

    override fun getItemCount(): Int = items.size

    class Holder(val binding: ItemQuickCardBinding) : RecyclerView.ViewHolder(binding.root)

    companion object {
        fun defaults(): List<QuickStartItem> = listOf(
            QuickStartItem(
                title = "Rekomendasi harian",
                query = "top hits indonesia pop",
                iconRes = id.vinyl.tv.R.drawable.ic_m3_sparkle,
                badgeBgColor = Color.parseColor("#7C1E47"),
                iconTintColor = Color.parseColor("#FFD8E6")
            ),
            QuickStartItem(
                title = "Lagu galau",
                query = "lagu galau indonesia populer",
                iconRes = id.vinyl.tv.R.drawable.ic_m3_heart,
                badgeBgColor = Color.parseColor("#473282"),
                iconTintColor = Color.parseColor("#EADDFF")
            ),
            QuickStartItem(
                title = "Akustik santai",
                query = "akustik santai indie indonesia",
                iconRes = id.vinyl.tv.R.drawable.ic_m3_music,
                badgeBgColor = Color.parseColor("#492A38"),
                iconTintColor = Color.parseColor("#FFB0CF")
            ),
            QuickStartItem(
                title = "Nostalgia 2000an",
                query = "lagu nostalgia indonesia 2000an",
                iconRes = id.vinyl.tv.R.drawable.ic_m3_queue,
                badgeBgColor = Color.parseColor("#473282"),
                iconTintColor = Color.parseColor("#EADDFF")
            ),
            QuickStartItem(
                title = "J-Pop & Anime",
                query = "YOASOBI natori official audio",
                iconRes = id.vinyl.tv.R.drawable.ic_m3_radio,
                badgeBgColor = Color.parseColor("#7C1E47"),
                iconTintColor = Color.parseColor("#FFD8E6")
            ),
            QuickStartItem(
                title = "Pop internasional",
                query = "NIKI Bruno Mars The Weeknd",
                iconRes = id.vinyl.tv.R.drawable.ic_m3_quality,
                badgeBgColor = Color.parseColor("#492A38"),
                iconTintColor = Color.parseColor("#FFB0CF")
            )
        )
    }
}
