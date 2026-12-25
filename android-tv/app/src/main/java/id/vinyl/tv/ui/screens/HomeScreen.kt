package id.vinyl.tv.ui.screens

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.AutoAwesome
import androidx.compose.material.icons.rounded.Favorite
import androidx.compose.material.icons.rounded.Headphones
import androidx.compose.material.icons.rounded.History
import androidx.compose.material.icons.rounded.MusicNote
import androidx.compose.material.icons.rounded.Radio
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import id.vinyl.tv.model.Track
import id.vinyl.tv.ui.components.TvAlbumCard
import id.vinyl.tv.ui.theme.VinylColors
import java.util.Calendar

data class QuickStartPreset(
    val title: String,
    val query: String,
    val icon: ImageVector,
    val badgeBg: Color,
    val iconTint: Color
)

private val QuickStartPresets = listOf(
    QuickStartPreset("Rekomendasi harian", "top hits indonesia pop", Icons.Rounded.AutoAwesome, VinylColors.RoseContainer, VinylColors.OnRoseContainer),
    QuickStartPreset("Lagu galau", "lagu galau indonesia populer", Icons.Rounded.Favorite, VinylColors.AmethystContainer, VinylColors.OnAmethystContainer),
    QuickStartPreset("Akustik santai", "akustik santai indie indonesia", Icons.Rounded.MusicNote, VinylColors.SecondaryContainer, VinylColors.DeniaRose),
    QuickStartPreset("Nostalgia 2000an", "lagu nostalgia indonesia 2000an", Icons.Rounded.History, VinylColors.AmethystContainer, VinylColors.OnAmethystContainer),
    QuickStartPreset("J-Pop & Anime", "YOASOBI natori official audio", Icons.Rounded.Radio, VinylColors.RoseContainer, VinylColors.OnRoseContainer),
    QuickStartPreset("Pop internasional", "NIKI Bruno Mars The Weeknd", Icons.Rounded.Headphones, VinylColors.SecondaryContainer, VinylColors.DeniaRose)
)

@Composable
fun HomeScreen(
    sectionTitle: String,
    tracks: List<Track>,
    activeTrackId: String?,
    isPlaying: Boolean,
    isLoadingRecs: Boolean,
    onQuickStartClick: (QuickStartPreset) -> Unit,
    onTrackClick: (Track) -> Unit
) {
    val greeting = remember {
        when (Calendar.getInstance().get(Calendar.HOUR_OF_DAY)) {
            in 4..10 -> "Selamat pagi."
            in 11..14 -> "Selamat siang."
            in 15..18 -> "Selamat sore."
            else -> "Selamat malam."
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(top = 4.dp)
    ) {
        // Expressive Header
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = greeting,
                    style = MaterialTheme.typography.displaySmall,
                    color = VinylColors.OnSurface
                )
                Spacer(Modifier.height(2.dp))
                Text(
                    text = "Streaming musik ringan tanpa iklan · FLAC Lossless & YouTube",
                    style = MaterialTheme.typography.bodyMedium,
                    color = VinylColors.OnSurfaceVariant
                )
            }
            Row(
                modifier = Modifier
                    .clip(CircleShape)
                    .background(VinylColors.AmethystContainer)
                    .padding(horizontal = 14.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                Icon(
                    imageVector = Icons.Rounded.MusicNote,
                    contentDescription = null,
                    tint = VinylColors.DeniaAmethyst,
                    modifier = Modifier.size(15.dp)
                )
                Text(
                    text = "Made for you",
                    color = VinylColors.OnAmethystContainer,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Bold
                )
            }
        }

        Spacer(Modifier.height(18.dp))

        Text(
            text = "Quick start",
            style = MaterialTheme.typography.titleMedium,
            color = VinylColors.OnSurface
        )
        Spacer(Modifier.height(10.dp))

        // 3x2 Expressive Tonal Grid
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            QuickStartPresets.chunked(3).forEach { rowItems ->
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    rowItems.forEach { preset ->
                        QuickStartCard(
                            preset = preset,
                            onClick = { onQuickStartClick(preset) },
                            modifier = Modifier.weight(1f)
                        )
                    }
                }
            }
        }

        Spacer(Modifier.height(20.dp))

        Text(
            text = sectionTitle,
            style = MaterialTheme.typography.titleMedium.copy(fontSize = 18.sp),
            color = VinylColors.OnSurface
        )
        Spacer(Modifier.height(10.dp))

        if (tracks.isEmpty()) {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(160.dp),
                contentAlignment = Alignment.CenterStart
            ) {
                Text(
                    text = if (isLoadingRecs) "Memuat rekomendasi musik untukmu…" else "Pilih Quick start di atas atau buka menu Cari.",
                    color = VinylColors.TextMuted,
                    fontSize = 15.sp
                )
            }
        } else {
            LazyRow(
                contentPadding = PaddingValues(horizontal = 4.dp, vertical = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                items(tracks, key = { it.id }) { track ->
                    TvAlbumCard(
                        track = track,
                        isActive = track.id == activeTrackId,
                        isPlaying = isPlaying,
                        onClick = { onTrackClick(track) }
                    )
                }
            }
        }
    }
}

@Composable
private fun QuickStartCard(
    preset: QuickStartPreset,
    onClick: () -> Unit,
    modifier: Modifier = Modifier
) {
    val interactionSource = remember { MutableInteractionSource() }
    val focused by interactionSource.collectIsFocusedAsState()

    val scale by animateFloatAsState(
        targetValue = if (focused) 1.045f else 1f,
        animationSpec = spring(
            dampingRatio = Spring.DampingRatioMediumBouncy,
            stiffness = Spring.StiffnessMedium
        ),
        label = "quick_scale"
    )
    val bg by animateColorAsState(
        targetValue = if (focused) VinylColors.SurfaceHighest else VinylColors.SurfaceContainer,
        animationSpec = tween(180),
        label = "quick_bg"
    )
    val border by animateColorAsState(
        targetValue = if (focused) VinylColors.DeniaRose else VinylColors.DeniaRose.copy(alpha = 0.08f),
        animationSpec = tween(180),
        label = "quick_border"
    )

    Row(
        modifier = modifier
            .height(66.dp)
            .scale(scale)
            .clip(RoundedCornerShape(20.dp))
            .background(bg)
            .border(if (focused) 2.5.dp else 1.dp, border, RoundedCornerShape(20.dp))
            .clickable(interactionSource = interactionSource, indication = null, onClick = onClick)
            .focusable(interactionSource = interactionSource)
            .padding(horizontal = 12.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Box(
            modifier = Modifier
                .size(40.dp)
                .clip(RoundedCornerShape(14.dp))
                .background(preset.badgeBg),
            contentAlignment = Alignment.Center
        ) {
            Icon(
                imageVector = preset.icon,
                contentDescription = null,
                tint = preset.iconTint,
                modifier = Modifier.size(20.dp)
            )
        }
        Spacer(Modifier.width(12.dp))
        Text(
            text = preset.title,
            style = MaterialTheme.typography.labelLarge,
            color = if (focused) VinylColors.OnRoseContainer else VinylColors.OnSurface,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
    }
}
