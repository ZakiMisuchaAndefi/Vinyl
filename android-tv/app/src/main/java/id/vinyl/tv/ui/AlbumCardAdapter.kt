package id.vinyl.tv.ui

import android.view.LayoutInflater
import android.view.ViewGroup
import androidx.core.content.ContextCompat
import androidx.recyclerview.widget.RecyclerView
import id.vinyl.tv.R
import id.vinyl.tv.data.ImageLoader
import id.vinyl.tv.databinding.ItemAlbumCardBinding
import id.vinyl.tv.model.Track

/**
 * Kartu album besar rounded (152x152dp) untuk carousel Beranda ala Vinyl Denia / Android TV.
 */
class AlbumCardAdapter(
    private val onClick: (Track, Int) -> Unit,
    private val onLongClick: ((Track) -> Unit)? = null
) : RecyclerView.Adapter<AlbumCardAdapter.Holder>() {

    private var items: List<Track> = emptyList()
    private var activeTrackId: String? = null

    fun submitList(newItems: List<Track>, playingId: String? = activeTrackId) {
        items = newItems
        activeTrackId = playingId
        notifyDataSetChanged()
    }

    fun setActiveTrackId(trackId: String?) {
        if (activeTrackId == trackId) return
        val prev = activeTrackId
        activeTrackId = trackId
        items.forEachIndexed { idx, track ->
            if (track.id == prev || track.id == trackId) notifyItemChanged(idx)
        }
    }

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): Holder {
        val binding = ItemAlbumCardBinding.inflate(LayoutInflater.from(parent.context), parent, false)
        M3Style.clipRounded(binding.imgAlbumCover, 18f)
        M3Style.attachFocusScale(binding.root, scale = 1.055f)
        return Holder(binding)
    }

    override fun onBindViewHolder(holder: Holder, position: Int) {
        val track = items[position]
        val isActive = track.id == activeTrackId
        holder.bind(track, isActive)
        holder.itemView.setOnClickListener { onClick(track, position) }
        holder.itemView.setOnLongClickListener {
            onLongClick?.invoke(track)
            onLongClick != null
        }
    }

    override fun getItemCount(): Int = items.size

    class Holder(private val binding: ItemAlbumCardBinding) : RecyclerView.ViewHolder(binding.root) {
        fun bind(track: Track, isActive: Boolean) {
            val ctx = binding.root.context
            binding.txtAlbumTitle.text = track.title
            binding.txtAlbumTitle.setTextColor(
                ContextCompat.getColor(
                    ctx,
                    if (isActive) R.color.md_primary else R.color.md_on_surface
                )
            )
            binding.txtAlbumArtist.text = track.artist.ifBlank { "YouTube" }
            ImageLoader.load(binding.imgAlbumCover, track.thumbnailUrl, targetPx = 240)
        }
    }
}
