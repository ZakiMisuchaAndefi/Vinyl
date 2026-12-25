package id.vinyl.tv.ui

import android.graphics.Typeface
import android.view.LayoutInflater
import android.view.ViewGroup
import androidx.core.content.ContextCompat
import androidx.recyclerview.widget.RecyclerView
import id.vinyl.tv.R
import id.vinyl.tv.databinding.ItemLyricLineBinding
import id.vinyl.tv.model.LyricLine

/**
 * Adapter lirik sinkron Material 3 Expressive:
 * - Baris aktif tampil di dalam soft rounded pill (bg_m3_lyric_active) dengan warna Denia Rose (#FFB0CF).
 * - Hanya memperbarui 2 baris saat lirik berpindah agar tetap enteng di TV spek rendah.
 */
class LyricsAdapter : RecyclerView.Adapter<LyricsAdapter.Holder>() {

    private var lines: List<LyricLine> = emptyList()
    private var synced: Boolean = false
    private var activeIndex: Int = -1

    fun submit(newLines: List<LyricLine>, isSynced: Boolean) {
        lines = newLines
        synced = isSynced
        activeIndex = -1
        notifyDataSetChanged()
    }

    fun updatePosition(positionMs: Long): Int {
        if (!synced || lines.isEmpty()) return -1
        var lo = 0
        var hi = lines.lastIndex
        var found = -1
        while (lo <= hi) {
            val mid = (lo + hi) ushr 1
            if (lines[mid].timeMs <= positionMs + 150L) {
                found = mid
                lo = mid + 1
            } else {
                hi = mid - 1
            }
        }
        if (found == activeIndex) return -1
        val prev = activeIndex
        activeIndex = found
        if (prev in lines.indices) notifyItemChanged(prev)
        if (found in lines.indices) notifyItemChanged(found)
        return found
    }

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): Holder {
        val binding = ItemLyricLineBinding.inflate(LayoutInflater.from(parent.context), parent, false)
        return Holder(binding)
    }

    override fun onBindViewHolder(holder: Holder, position: Int) {
        val isActive = synced && position == activeIndex
        val isPast = synced && activeIndex >= 0 && position < activeIndex
        holder.bind(lines[position].text, isActive, isPast, synced)
    }

    override fun getItemCount(): Int = lines.size

    class Holder(private val binding: ItemLyricLineBinding) : RecyclerView.ViewHolder(binding.root) {
        fun bind(text: String, isActive: Boolean, isPast: Boolean, synced: Boolean) {
            val ctx = binding.root.context
            binding.txtLyric.text = text
            when {
                isActive -> {
                    binding.txtLyric.setBackgroundResource(R.drawable.bg_m3_lyric_active)
                    binding.txtLyric.textSize = 24f
                    binding.txtLyric.setTypeface(null, Typeface.BOLD)
                    binding.txtLyric.setTextColor(ContextCompat.getColor(ctx, R.color.md_primary))
                    binding.txtLyric.alpha = 1f
                }
                !synced -> {
                    binding.txtLyric.background = null
                    binding.txtLyric.textSize = 18f
                    binding.txtLyric.setTypeface(null, Typeface.NORMAL)
                    binding.txtLyric.setTextColor(ContextCompat.getColor(ctx, R.color.md_on_surface))
                    binding.txtLyric.alpha = 0.92f
                }
                isPast -> {
                    binding.txtLyric.background = null
                    binding.txtLyric.textSize = 18f
                    binding.txtLyric.setTypeface(null, Typeface.NORMAL)
                    binding.txtLyric.setTextColor(ContextCompat.getColor(ctx, R.color.md_text_muted))
                    binding.txtLyric.alpha = 0.55f
                }
                else -> {
                    binding.txtLyric.background = null
                    binding.txtLyric.textSize = 19f
                    binding.txtLyric.setTypeface(null, Typeface.NORMAL)
                    binding.txtLyric.setTextColor(ContextCompat.getColor(ctx, R.color.md_on_surface_variant))
                    binding.txtLyric.alpha = 0.78f
                }
            }
        }
    }
}
