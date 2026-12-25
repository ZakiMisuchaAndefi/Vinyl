package id.vinyl.tv.ui

import android.view.LayoutInflater
import android.view.ViewGroup
import androidx.recyclerview.widget.RecyclerView
import id.vinyl.tv.databinding.ItemQuickChipBinding

class QuickChipAdapter(
    private val chips: List<String>,
    private val onClick: (String) -> Unit
) : RecyclerView.Adapter<QuickChipAdapter.Holder>() {

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): Holder {
        val binding = ItemQuickChipBinding.inflate(LayoutInflater.from(parent.context), parent, false)
        return Holder(binding)
    }

    override fun onBindViewHolder(holder: Holder, position: Int) {
        val label = chips[position]
        holder.binding.txtChip.text = label
        holder.binding.txtChip.setOnClickListener { onClick(label) }
    }

    override fun getItemCount(): Int = chips.size

    class Holder(val binding: ItemQuickChipBinding) : RecyclerView.ViewHolder(binding.root)
}
