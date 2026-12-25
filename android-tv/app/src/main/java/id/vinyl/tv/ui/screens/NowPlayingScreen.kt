package id.vinyl.tv.ui.screens

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateDpAsState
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
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Favorite
import androidx.compose.material.icons.rounded.FavoriteBorder
import androidx.compose.material.icons.rounded.Forward10
import androidx.compose.material.icons.rounded.Headphones
import androidx.compose.material.icons.rounded.KeyboardArrowDown
import androidx.compose.material.icons.rounded.MusicNote
import androidx.compose.material.icons.rounded.Pause
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.QueueMusic
import androidx.compose.material.icons.rounded.Radio
import androidx.compose.material.icons.rounded.Replay10
import androidx.compose.material.icons.rounded.SkipNext
import androidx.compose.material.icons.rounded.SkipPrevious
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import id.vinyl.tv.player.PlaybackUiState
import id.vinyl.tv.ui.components.AlbumArtwork
import id.vinyl.tv.ui.components.TvExpressiveIconButton
import id.vinyl.tv.ui.components.TvPillButton
import id.vinyl.tv.ui.components.extractDominantAccent
import id.vinyl.tv.ui.components.formatMs
import id.vinyl.tv.ui.theme.VinylColors

/**
 * Layar Diputar full-screen (tanpa sidebar) persis mengikuti Vinyl Desktop/Web (preview-lyrics.png)
 * dan dihitung presisi untuk viewport Android TV 960x540dp agar tidak ada elemen terpotong.
 */
@Composable
fun NowPlayingScreen(
    state: PlaybackUiState,
    isFavorite: Boolean,
    ambientColor: Color,
    onAccentExtracted: (Color) -> Unit,
    onBack: () -> Unit,
    onOpenQueue: () -> Unit,
    onCycleQuality: () -> Unit,
    onTogglePlayPause: () -> Unit,
    onPrevious: () -> Unit,
    onNext: () -> Unit,
    onSeekBy: (Long) -> Unit,
    onSeekTo: (Long) -> Unit,
    onToggleFavorite: () -> Unit,
    onToggleRadio: () -> Unit
) {
    val animatedAccent by animateColorAsState(
        targetValue = ambientColor,
        animationSpec = tween(durationMillis = 750),
        label = "ambient_accent"
    )

    val track = state.currentTrack

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(
                Brush.radialGradient(
                    colors = listOf(
                        animatedAccent.copy(alpha = 0.28f),
                        VinylColors.PureBlack
                    ),
                    center = Offset(260f, 180f),
                    radius = 960f
                )
            )
            .padding(horizontal = 24.dp, vertical = 16.dp)
    ) {
        Column(modifier = Modifier.fillMaxSize()) {
            // Top Bar persis preview-lyrics.png (38dp)
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(38.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                TvExpressiveIconButton(
                    icon = Icons.Rounded.KeyboardArrowDown,
                    contentDescription = "Kembali",
                    onClick = onBack,
                    size = 36.dp,
                    iconSize = 20.dp
                )

                Column(
                    modifier = Modifier.weight(1f),
                    horizontalAlignment = Alignment.CenterHorizontally
                ) {
                    Text(
                        text = "NOW PLAYING",
                        color = VinylColors.DeniaRose,
                        fontSize = 10.sp,
                        fontWeight = FontWeight.Bold,
                        letterSpacing = 1.2.sp
                    )
                    Text(
                        text = if (state.streamInfo?.lossless == true) "Dari Tracks · FLAC Lossless" else "Dari YouTube",
                        color = VinylColors.OnSurface,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.SemiBold
                    )
                }

                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    TvPillButton(
                        text = state.quality.name,
                        icon = Icons.Rounded.Headphones,
                        onClick = onCycleQuality
                    )
                    TvPillButton(
                        text = "Antrean",
                        icon = Icons.Rounded.QueueMusic,
                        onClick = onOpenQueue
                    )
                }
            }

            Spacer(Modifier.height(12.dp))

            if (track == null) {
                Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    Text(
                        text = "Belum ada lagu yang diputar",
                        style = MaterialTheme.typography.titleLarge,
                        color = VinylColors.TextMuted
                    )
                }
                return@Column
            }

            // Main Split Row: Left Player Card (0.42) + Right Synced Lyrics Card (0.58)
            Row(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(16.dp)
            ) {
                // LEFT PLAYER CARD
                Column(
                    modifier = Modifier
                        .weight(0.42f)
                        .fillMaxHeight()
                        .clip(RoundedCornerShape(26.dp))
                        .background(
                            Brush.verticalGradient(
                                listOf(
                                    animatedAccent.copy(alpha = 0.20f),
                                    VinylColors.SurfaceLow.copy(alpha = 0.94f)
                                )
                            )
                        )
                        .border(1.dp, animatedAccent.copy(alpha = 0.26f), RoundedCornerShape(26.dp))
                        .padding(horizontal = 20.dp, vertical = 18.dp),
                    horizontalAlignment = Alignment.CenterHorizontally
                ) {
                    val artScale by animateFloatAsState(
                        targetValue = if (state.isPlaying) 1f else 0.93f,
                        animationSpec = spring(
                            dampingRatio = Spring.DampingRatioMediumBouncy,
                            stiffness = Spring.StiffnessLow
                        ),
                        label = "art_breathing"
                    )

                    AlbumArtwork(
                        url = track.thumbnailUrl,
                        cornerRadius = 22.dp,
                        targetPx = 300,
                        onBitmapLoaded = { bmp -> onAccentExtracted(extractDominantAccent(bmp)) },
                        modifier = Modifier
                            .size(180.dp)
                            .scale(artScale)
                            .border(1.5.dp, animatedAccent.copy(alpha = 0.40f), RoundedCornerShape(22.dp))
                    )

                    Spacer(Modifier.height(14.dp))

                    // Title + Artist + Favorite Heart
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = track.title,
                                style = MaterialTheme.typography.titleLarge.copy(fontSize = 18.sp, lineHeight = 22.sp),
                                color = VinylColors.OnSurface,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                            Spacer(Modifier.height(2.dp))
                            Text(
                                text = track.artist.ifBlank { "YouTube" },
                                style = MaterialTheme.typography.bodyMedium.copy(fontSize = 13.sp),
                                color = VinylColors.OnSurfaceVariant,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                        Spacer(Modifier.width(8.dp))
                        TvExpressiveIconButton(
                            icon = if (isFavorite) Icons.Rounded.Favorite else Icons.Rounded.FavoriteBorder,
                            contentDescription = "Favorit",
                            selected = isFavorite,
                            onClick = onToggleFavorite,
                            size = 38.dp,
                            iconSize = 19.dp
                        )
                    }

                    Spacer(Modifier.height(8.dp))

                    // Amethyst Quality Badge + Status
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        state.streamInfo?.let { info ->
                            Text(
                                text = info.badgeText(),
                                color = VinylColors.OnAmethystContainer,
                                fontSize = 11.sp,
                                fontWeight = FontWeight.Bold,
                                modifier = Modifier
                                    .clip(CircleShape)
                                    .background(VinylColors.AmethystContainer)
                                    .padding(horizontal = 10.dp, vertical = 3.dp)
                            )
                        }
                        state.statusMessage?.takeIf { it.isNotBlank() }?.let { msg ->
                            Text(
                                text = msg,
                                color = VinylColors.DeniaRose,
                                fontSize = 11.sp,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                    }

                    Spacer(Modifier.height(12.dp))

                    // Smooth Progress Bar
                    val progressFraction = (state.positionMs.toFloat() / state.durationMs.coerceAtLeast(1L).toFloat())
                        .coerceIn(0f, 1f)
                    val smoothProgress by animateFloatAsState(
                        targetValue = progressFraction,
                        animationSpec = tween(250),
                        label = "progress_anim"
                    )

                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(5.dp)
                            .clip(CircleShape)
                            .background(VinylColors.SurfaceHighest)
                    ) {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth(smoothProgress)
                                .fillMaxHeight()
                                .clip(CircleShape)
                                .background(VinylColors.DeniaRose)
                        )
                    }
                    Spacer(Modifier.height(5.dp))
                    Row(modifier = Modifier.fillMaxWidth()) {
                        Text(
                            text = formatMs(state.positionMs),
                            color = VinylColors.TextMuted,
                            fontSize = 11.sp,
                            modifier = Modifier.weight(1f)
                        )
                        Text(
                            text = formatMs(state.durationMs),
                            color = VinylColors.TextMuted,
                            fontSize = 11.sp
                        )
                    }

                    Spacer(Modifier.weight(1f))

                    // Expressive Transport Controls (total width ~266dp, muat lega di 336dp!)
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        TvExpressiveIconButton(
                            icon = Icons.Rounded.Radio,
                            contentDescription = "Radio Otomatis",
                            selected = state.radioEnabled,
                            onClick = onToggleRadio,
                            size = 40.dp,
                            iconSize = 19.dp
                        )
                        TvExpressiveIconButton(
                            icon = Icons.Rounded.SkipPrevious,
                            contentDescription = "Sebelumnya",
                            onClick = onPrevious,
                            size = 42.dp,
                            iconSize = 21.dp
                        )
                        MorphingPlayFab(
                            isPlaying = state.isPlaying,
                            onClick = onTogglePlayPause
                        )
                        TvExpressiveIconButton(
                            icon = Icons.Rounded.SkipNext,
                            contentDescription = "Berikutnya",
                            onClick = onNext,
                            size = 42.dp,
                            iconSize = 21.dp
                        )
                        TvExpressiveIconButton(
                            icon = Icons.Rounded.Forward10,
                            contentDescription = "Maju 10 detik",
                            onClick = { onSeekBy(10_000L) },
                            size = 40.dp,
                            iconSize = 19.dp
                        )
                    }
                }

                // RIGHT SYNCED LYRICS CARD (persis preview-lyrics.png)
                Column(
                    modifier = Modifier
                        .weight(0.58f)
                        .fillMaxHeight()
                        .clip(RoundedCornerShape(26.dp))
                        .background(VinylColors.SurfaceLow.copy(alpha = 0.90f))
                        .border(1.dp, VinylColors.DeniaRose.copy(alpha = 0.12f), RoundedCornerShape(26.dp))
                        .padding(horizontal = 22.dp, vertical = 18.dp)
                ) {
                    val lyrics = state.lyrics
                    Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
                        when {
                            state.lyricsLoading -> {
                                Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                                    Text("Mencari lirik di LRCLIB…", color = VinylColors.TextMuted, fontSize = 16.sp)
                                }
                            }
                            lyrics == null || lyrics.lines.isEmpty() -> {
                                Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                                    Text("Lirik tidak tersedia untuk lagu ini.", color = VinylColors.TextMuted, fontSize = 16.sp)
                                }
                            }
                            else -> {
                                val activeIndex = remember(lyrics, state.positionMs) {
                                    if (!lyrics.synced) -1
                                    else {
                                        var lo = 0
                                        var hi = lyrics.lines.lastIndex
                                        var found = -1
                                        while (lo <= hi) {
                                            val mid = (lo + hi) ushr 1
                                            if (lyrics.lines[mid].timeMs <= state.positionMs + 160L) {
                                                found = mid
                                                lo = mid + 1
                                            } else {
                                                hi = mid - 1
                                            }
                                        }
                                        found
                                    }
                                }

                                val listState = rememberLazyListState()
                                LaunchedEffect(activeIndex) {
                                    if (activeIndex >= 0) {
                                        listState.animateScrollToItem(
                                            index = (activeIndex - 2).coerceAtLeast(0)
                                        )
                                    }
                                }

                                LazyColumn(
                                    state = listState,
                                    contentPadding = PaddingValues(top = 20.dp, bottom = 120.dp),
                                    verticalArrangement = Arrangement.spacedBy(6.dp),
                                    modifier = Modifier.fillMaxSize()
                                ) {
                                    itemsIndexed(lyrics.lines) { idx, line ->
                                        val isActive = lyrics.synced && idx == activeIndex
                                        val isPast = lyrics.synced && activeIndex >= 0 && idx < activeIndex
                                        AnimatedLyricLine(
                                            text = line.text,
                                            isActive = isActive,
                                            isPast = isPast,
                                            isSynced = lyrics.synced,
                                            accentColor = animatedAccent,
                                            onClick = if (lyrics.synced) {
                                                { onSeekTo(line.timeMs) }
                                            } else null
                                        )
                                    }
                                }
                            }
                        }
                    }

                    Spacer(Modifier.height(8.dp))

                    // Footer bar persis preview-lyrics.png ("♫ Lyrics" + "-10s" + "Ketuk baris untuk lompat")
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.MusicNote,
                            contentDescription = null,
                            tint = VinylColors.TextMuted,
                            modifier = Modifier.size(14.dp)
                        )
                        Spacer(Modifier.width(5.dp))
                        Text(
                            text = "Lirik",
                            color = VinylColors.TextMuted,
                            fontSize = 12.sp,
                            modifier = Modifier.weight(1f)
                        )
                        TvExpressiveIconButton(
                            icon = Icons.Rounded.Replay10,
                            contentDescription = "Mundur 10 detik",
                            onClick = { onSeekBy(-10_000L) },
                            size = 32.dp,
                            iconSize = 16.dp
                        )
                        Spacer(Modifier.width(10.dp))
                        Text(
                            text = "Pilih baris untuk lompat",
                            color = VinylColors.TextMuted,
                            fontSize = 11.sp
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun MorphingPlayFab(
    isPlaying: Boolean,
    onClick: () -> Unit
) {
    val interactionSource = remember { MutableInteractionSource() }
    val focused by interactionSource.collectIsFocusedAsState()

    val scale by animateFloatAsState(
        targetValue = if (focused) 1.12f else 1f,
        animationSpec = spring(
            dampingRatio = Spring.DampingRatioMediumBouncy,
            stiffness = Spring.StiffnessMedium
        ),
        label = "fab_scale"
    )
    val corner by animateDpAsState(
        targetValue = if (isPlaying) 18.dp else 29.dp,
        animationSpec = spring(
            dampingRatio = Spring.DampingRatioMediumBouncy,
            stiffness = Spring.StiffnessMediumLow
        ),
        label = "fab_corner"
    )
    val bg by animateColorAsState(
        targetValue = if (focused) VinylColors.OnRoseContainer else VinylColors.DeniaRose,
        animationSpec = tween(180),
        label = "fab_bg"
    )

    Box(
        modifier = Modifier
            .size(58.dp)
            .scale(scale)
            .clip(RoundedCornerShape(corner))
            .background(bg)
            .border(
                width = if (focused) 2.5.dp else 0.dp,
                color = if (focused) VinylColors.DeniaRose else Color.Transparent,
                shape = RoundedCornerShape(corner)
            )
            .clickable(interactionSource = interactionSource, indication = null, onClick = onClick)
            .focusable(interactionSource = interactionSource),
        contentAlignment = Alignment.Center
    ) {
        Icon(
            imageVector = if (isPlaying) Icons.Rounded.Pause else Icons.Rounded.PlayArrow,
            contentDescription = if (isPlaying) "Jeda" else "Putar",
            tint = VinylColors.OnRose,
            modifier = Modifier.size(30.dp)
        )
    }
}

@Composable
private fun AnimatedLyricLine(
    text: String,
    isActive: Boolean,
    isPast: Boolean,
    isSynced: Boolean,
    accentColor: Color,
    onClick: (() -> Unit)?
) {
    val interactionSource = remember { MutableInteractionSource() }
    val focused by interactionSource.collectIsFocusedAsState()

    val alpha by animateFloatAsState(
        targetValue = when {
            isActive || focused -> 1f
            !isSynced -> 0.88f
            isPast -> 0.42f
            else -> 0.66f
        },
        animationSpec = tween(260),
        label = "lyric_alpha"
    )
    val bg by animateColorAsState(
        targetValue = when {
            focused -> VinylColors.SurfaceHighest
            isActive -> accentColor.copy(alpha = 0.22f)
            else -> Color.Transparent
        },
        animationSpec = tween(260),
        label = "lyric_bg"
    )
    val border by animateColorAsState(
        targetValue = when {
            focused -> VinylColors.DeniaRose
            isActive -> VinylColors.DeniaRose.copy(alpha = 0.22f)
            else -> Color.Transparent
        },
        animationSpec = tween(240),
        label = "lyric_border"
    )
    val textColor by animateColorAsState(
        targetValue = when {
            isActive || focused -> VinylColors.DeniaRose
            !isSynced -> VinylColors.OnSurface
            else -> VinylColors.OnSurfaceVariant
        },
        animationSpec = tween(240),
        label = "lyric_color"
    )

    val clickableMod = if (onClick != null) {
        Modifier
            .clickable(interactionSource = interactionSource, indication = null, onClick = onClick)
            .focusable(interactionSource = interactionSource)
    } else {
        Modifier
    }

    Box(
        modifier = Modifier
            .fillMaxWidth()
            .alpha(alpha)
            .clip(RoundedCornerShape(16.dp))
            .background(bg)
            .border(if (focused) 1.5.dp else 1.dp, border, RoundedCornerShape(16.dp))
            .then(clickableMod)
            .padding(horizontal = 16.dp, vertical = if (isActive) 11.dp else 6.dp)
    ) {
        Text(
            text = text,
            color = textColor,
            fontSize = if (isActive) 21.sp else 17.sp,
            fontWeight = if (isActive || focused) FontWeight.Bold else FontWeight.Medium,
            lineHeight = if (isActive) 28.sp else 23.sp
        )
    }
}
