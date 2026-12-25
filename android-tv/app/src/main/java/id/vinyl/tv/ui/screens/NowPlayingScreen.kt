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
import androidx.compose.material.icons.rounded.MusicNote
import androidx.compose.material.icons.rounded.Pause
import androidx.compose.material.icons.rounded.PlayArrow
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
import id.vinyl.tv.ui.components.extractDominantAccent
import id.vinyl.tv.ui.components.formatMs
import id.vinyl.tv.ui.theme.VinylColors

@Composable
fun NowPlayingScreen(
    state: PlaybackUiState,
    isFavorite: Boolean,
    ambientColor: Color,
    onAccentExtracted: (Color) -> Unit,
    onTogglePlayPause: () -> Unit,
    onPrevious: () -> Unit,
    onNext: () -> Unit,
    onSeekBy: (Long) -> Unit,
    onToggleFavorite: () -> Unit,
    onToggleRadio: () -> Unit
) {
    val animatedAccent by animateColorAsState(
        targetValue = ambientColor,
        animationSpec = tween(durationMillis = 750),
        label = "ambient_accent"
    )

    val track = state.currentTrack

    // Full-screen Dynamic Ambient Radial Glow ala Mochy Music / Material You
    Box(
        modifier = Modifier
            .fillMaxSize()
            .clip(RoundedCornerShape(28.dp))
            .background(
                Brush.radialGradient(
                    colors = listOf(
                        animatedAccent.copy(alpha = 0.34f),
                        VinylColors.SurfaceLow.copy(alpha = 0.94f),
                        VinylColors.PureBlack
                    ),
                    center = Offset(260f, 180f),
                    radius = 900f
                )
            )
            .border(1.dp, animatedAccent.copy(alpha = 0.28f), RoundedCornerShape(28.dp))
            .padding(24.dp)
    ) {
        if (track == null) {
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                Text(
                    text = "Belum ada lagu yang diputar",
                    style = MaterialTheme.typography.titleLarge,
                    color = VinylColors.TextMuted
                )
            }
            return@Box
        }

        Row(
            modifier = Modifier.fillMaxSize(),
            horizontalArrangement = Arrangement.spacedBy(24.dp)
        ) {
            // LEFT: Album Art + Metadata + Expressive Controls
            Column(
                modifier = Modifier
                    .weight(0.95f)
                    .fillMaxHeight(),
                horizontalAlignment = Alignment.CenterHorizontally
            ) {
                val artScale by animateFloatAsState(
                    targetValue = if (state.isPlaying) 1f else 0.93f,
                    animationSpec = spring(
                        dampingRatio = Spring.DampingRatioMediumBouncy,
                        stiffness = Spring.StiffnessLow
                    ),
                    label = "art_breathing_scale"
                )

                AlbumArtwork(
                    url = track.thumbnailUrl,
                    cornerRadius = 26.dp,
                    targetPx = 320,
                    onBitmapLoaded = { bmp -> onAccentExtracted(extractDominantAccent(bmp)) },
                    modifier = Modifier
                        .size(236.dp)
                        .scale(artScale)
                        .border(1.5.dp, animatedAccent.copy(alpha = 0.45f), RoundedCornerShape(26.dp))
                )

                Spacer(Modifier.height(20.dp))

                // Title + Artist + Favorite Heart
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = track.title,
                            style = MaterialTheme.typography.titleLarge,
                            color = VinylColors.OnSurface,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        Spacer(Modifier.height(2.dp))
                        Text(
                            text = track.artist.ifBlank { "YouTube" },
                            style = MaterialTheme.typography.bodyMedium,
                            color = VinylColors.OnSurfaceVariant,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                    Spacer(Modifier.width(10.dp))
                    TvExpressiveIconButton(
                        icon = if (isFavorite) Icons.Rounded.Favorite else Icons.Rounded.FavoriteBorder,
                        contentDescription = "Favorit",
                        selected = isFavorite,
                        onClick = onToggleFavorite,
                        size = 44.dp
                    )
                }

                Spacer(Modifier.height(10.dp))

                // Quality badge + status
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp)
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
                                .padding(horizontal = 12.dp, vertical = 4.dp)
                        )
                    }
                    state.statusMessage?.takeIf { it.isNotBlank() }?.let { msg ->
                        Text(
                            text = msg,
                            color = VinylColors.DeniaRose,
                            fontSize = 12.sp,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                }

                Spacer(Modifier.height(16.dp))

                // Smooth Animated Progress Bar
                val progressFraction = (state.positionMs.toFloat() / state.durationMs.coerceAtLeast(1L).toFloat())
                    .coerceIn(0f, 1f)
                val smoothProgress by animateFloatAsState(
                    targetValue = progressFraction,
                    animationSpec = tween(260),
                    label = "progress_anim"
                )

                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(6.dp)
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
                Spacer(Modifier.height(6.dp))
                Row(modifier = Modifier.fillMaxWidth()) {
                    Text(
                        text = formatMs(state.positionMs),
                        color = VinylColors.TextMuted,
                        fontSize = 12.sp,
                        modifier = Modifier.weight(1f)
                    )
                    Text(
                        text = formatMs(state.durationMs),
                        color = VinylColors.TextMuted,
                        fontSize = 12.sp
                    )
                }

                Spacer(Modifier.weight(1f))

                // Material 3 Expressive Transport Row (Morphing Play/Pause FAB)
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    TvExpressiveIconButton(
                        icon = Icons.Rounded.Radio,
                        contentDescription = "Radio Otomatis",
                        selected = state.radioEnabled,
                        onClick = onToggleRadio,
                        size = 44.dp
                    )
                    TvExpressiveIconButton(
                        icon = Icons.Rounded.SkipPrevious,
                        contentDescription = "Sebelumnya",
                        onClick = onPrevious,
                        size = 46.dp
                    )
                    MorphingPlayFab(
                        isPlaying = state.isPlaying,
                        onClick = onTogglePlayPause
                    )
                    TvExpressiveIconButton(
                        icon = Icons.Rounded.SkipNext,
                        contentDescription = "Berikutnya",
                        onClick = onNext,
                        size = 46.dp
                    )
                    TvExpressiveIconButton(
                        icon = Icons.Rounded.Forward10,
                        contentDescription = "Maju 10 detik",
                        onClick = { onSeekBy(10_000L) },
                        size = 44.dp
                    )
                }
            }

            // RIGHT: Silky Animated Synced Lyrics Card
            Column(
                modifier = Modifier
                    .weight(1.25f)
                    .fillMaxHeight()
                    .clip(RoundedCornerShape(24.dp))
                    .background(VinylColors.SurfaceLow.copy(alpha = 0.72f))
                    .border(1.dp, VinylColors.DeniaRose.copy(alpha = 0.12f), RoundedCornerShape(24.dp))
                    .padding(22.dp)
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Icon(
                        imageVector = Icons.Rounded.MusicNote,
                        contentDescription = null,
                        tint = VinylColors.DeniaRose,
                        modifier = Modifier.size(18.dp)
                    )
                    Spacer(Modifier.width(8.dp))
                    Text(
                        text = "Lirik Sinkron",
                        style = MaterialTheme.typography.titleMedium,
                        color = VinylColors.DeniaRose,
                        modifier = Modifier.weight(1f)
                    )
                    TvExpressiveIconButton(
                        icon = Icons.Rounded.Replay10,
                        contentDescription = "Mundur 10 detik",
                        onClick = { onSeekBy(-10_000L) },
                        size = 38.dp,
                        iconSize = 18.dp
                    )
                }

                Spacer(Modifier.height(12.dp))

                val lyrics = state.lyrics
                when {
                    state.lyricsLoading -> {
                        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                            Text("Mencari lirik di LRCLIB…", color = VinylColors.TextMuted, fontSize = 17.sp)
                        }
                    }
                    lyrics == null || lyrics.lines.isEmpty() -> {
                        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                            Text("Lirik tidak tersedia untuk lagu ini.", color = VinylColors.TextMuted, fontSize = 17.sp)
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
                            contentPadding = PaddingValues(top = 24.dp, bottom = 140.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp),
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
                                    accentColor = animatedAccent
                                )
                            }
                        }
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
        targetValue = if (focused) 1.14f else 1f,
        animationSpec = spring(
            dampingRatio = Spring.DampingRatioMediumBouncy,
            stiffness = Spring.StiffnessMedium
        ),
        label = "fab_scale"
    )
    // Material 3 Expressive: morphing squircle (18dp) saat bermain <-> circle (34dp) saat jeda
    val corner by animateDpAsState(
        targetValue = if (isPlaying) 20.dp else 34.dp,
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
            .size(68.dp)
            .scale(scale)
            .clip(RoundedCornerShape(corner))
            .background(bg)
            .border(
                width = if (focused) 3.dp else 0.dp,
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
            modifier = Modifier.size(34.dp)
        )
    }
}

@Composable
private fun AnimatedLyricLine(
    text: String,
    isActive: Boolean,
    isPast: Boolean,
    isSynced: Boolean,
    accentColor: Color
) {
    val alpha by animateFloatAsState(
        targetValue = when {
            isActive -> 1f
            !isSynced -> 0.9f
            isPast -> 0.42f
            else -> 0.68f
        },
        animationSpec = tween(280),
        label = "lyric_alpha"
    )
    val scale by animateFloatAsState(
        targetValue = if (isActive) 1.03f else 0.98f,
        animationSpec = spring(
            dampingRatio = Spring.DampingRatioLowBouncy,
            stiffness = Spring.StiffnessMediumLow
        ),
        label = "lyric_scale"
    )
    val bg by animateColorAsState(
        targetValue = if (isActive) accentColor.copy(alpha = 0.22f) else Color.Transparent,
        animationSpec = tween(300),
        label = "lyric_bg"
    )
    val textColor by animateColorAsState(
        targetValue = when {
            isActive -> VinylColors.DeniaRose
            !isSynced -> VinylColors.OnSurface
            else -> VinylColors.OnSurfaceVariant
        },
        animationSpec = tween(260),
        label = "lyric_color"
    )

    Box(
        modifier = Modifier
            .fillMaxWidth()
            .scale(scale)
            .alpha(alpha)
            .clip(RoundedCornerShape(18.dp))
            .background(bg)
            .padding(horizontal = 16.dp, vertical = if (isActive) 12.dp else 7.dp)
    ) {
        Text(
            text = text,
            color = textColor,
            fontSize = if (isActive) 24.sp else 19.sp,
            fontWeight = if (isActive) FontWeight.Bold else FontWeight.Medium,
            lineHeight = if (isActive) 31.sp else 26.sp
        )
    }
}
