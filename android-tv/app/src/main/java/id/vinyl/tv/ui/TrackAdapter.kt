package id.vinyl.tv.ui

import android.view.LayoutInflater
import android.view.ViewGroup
import androidx.core.content.ContextCompat
import androidx.recyclerview.widget.RecyclerView
import id.vinyl.tv.R
import id.vinyl.tv.data.ImageLoader
import id.vinyl.tv.databinding.ItemTrackBinding
import id.vinyl.tv.model.Track

class TrackAdapter(
    private val onClick: (Track, Int) -> Unit,
    private val onLongClick: ((Track) -> Unit)? = null
) : RecyclerView.Adapter<TrackAdapter.Holder>() {

    private var items: List<Track> = emptyList()
    private var playingTrackId: String? = null

    fun submitList(newItems: List<Track>, activeTrackId: String? = playingTrackId) {
        items = newItems
        playingTrackId = activeTrackId
        notifyDataSetChanged()
    }

    fun setActiveTrackId(trackId: String?) {
        if (playingTrackId == trackId) return
        val prev = playingTrackId
        playingTrackId = trackId
        items.forEachIndexed { idx, track ->
            if (track.id == prev || track.id == trackId) notifyItemChanged(idx)
        }
    }

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): Holder {
        val binding = ItemTrackBinding.inflate(LayoutInflater.from(parent.context), parent, false)
        M3Style.clipRounded(binding.imgCover, 12f)
        M3Style.attachFocusScale(binding.root, scale = 1.02f)
        return Holder(binding)
    }

    override fun onBindViewHolder(holder: Holder, position: Int) {
        val track = items[position]
        val isActive = track.id == playingTrackId
        holder.bind(track, isActive)
        holder.itemView.setOnClickListener { onClick(track, position) }
        holder.itemView.setOnLongClickListener {
            onLongClick?.invoke(track)
            onLongClick != null
        }
    }

    override fun getItemCount(): Int = items.size

    class Holder(private val binding: ItemTrackBinding) : RecyclerView.ViewHolder(binding.root) {
        fun bind(track: Track, isActive: Boolean) {
            val ctx = binding.root.context
            binding.root.isSelected = isActive
            binding.txtTitle.text = track.title
            binding.txtTitle.setTextColor(
                ContextCompat.getColor(
                    ctx,
                    if (isActive) R.color.md_primary else R.color.md_on_surface
                )
            )
            binding.txtArtist.text = track.artist.ifBlank { "YouTube" }
            binding.txtDuration.text = formatSec(track.durationSec)
            ImageLoader.load(binding.imgCover, track.thumbnailUrl, targetPx = 128)
        }
    }

    companion object {
        fun formatSec(sec: Int): String {
            if (sec <= 0) return ""
            val m = sec / 60
            val s = sec % 60
            return "%d:%02d".format(m, s)
        }
    }
}
