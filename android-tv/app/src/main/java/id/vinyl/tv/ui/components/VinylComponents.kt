package id.vinyl.tv.ui.components

import android.graphics.Bitmap
import android.graphics.Color as AndroidColor
import androidx.compose.animation.Crossfade
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.MusicNote
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import id.vinyl.tv.data.ImageLoader
import id.vinyl.tv.model.Track
import id.vinyl.tv.ui.theme.VinylColors
import kotlin.math.abs

/**
 * Ekstrak warna aksen dominan dari cover art secara instan (12x12 grid, tanpa alokasi berat)
 * untuk ambient dynamic glow ala Mochy Music / Material You.
 */
fun extractDominantAccent(bitmap: Bitmap): Color {
    val w = bitmap.width
    val h = bitmap.height
    if (w <= 0 || h <= 0) return VinylColors.RoseContainer

    val stepX = (w / 12).coerceAtLeast(1)
    val stepY = (h / 12).coerceAtLeast(1)
    val hsv = FloatArray(3)

    var bestColor = AndroidColor.parseColor("#7C1E47")
    var bestScore = -1f

    var y = stepY
    while (y < h - stepY) {
        var x = stepX
        while (x < w - stepX) {
            val pixel = bitmap.getPixel(x, y)
            AndroidColor.colorToHSV(pixel, hsv)
            val sat = hsv[1]
            val value = hsv[2]
            if (value in 0.20f..0.92f && sat > 0.22f) {
                val score = sat * 1.45f + (1f - abs(value - 0.55f))
                if (score > bestScore) {
                    bestScore = score
                    bestColor = pixel
                }
            }
            x += stepX
        }
        y += stepY
    }
    return Color(bestColor)
}

@Composable
fun AlbumArtwork(
    url: String?,
    modifier: Modifier = Modifier,
    cornerRadius: Dp = 18.dp,
    targetPx: Int = 256,
    onBitmapLoaded: ((Bitmap) -> Unit)? = null
) {
    var bitmap by remember(url) { mutableStateOf<Bitmap?>(null) }

    LaunchedEffect(url, targetPx) {
        val loaded = ImageLoader.loadBitmap(url, targetPx)
        bitmap = loaded
        if (loaded != null) onBitmapLoaded?.invoke(loaded)
    }

    val shape = RoundedCornerShape(cornerRadius)
    Box(
        modifier = modifier
            .clip(shape)
            .background(
                Brush.linearGradient(
                    listOf(VinylColors.SurfaceHigh, VinylColors.SurfaceContainer)
                )
            ),
        contentAlignment = Alignment.Center
    ) {
        Crossfade(
            targetState = bitmap,
            animationSpec = tween(durationMillis = 320),
            label = "artwork_crossfade"
        ) { bmp ->
            if (bmp != null && !bmp.isRecycled) {
                Image(
                    bitmap = bmp.asImageBitmap(),
                    contentDescription = null,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize()
                )
            } else {
                Box(
                    modifier = Modifier.fillMaxSize(),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        imageVector = Icons.Rounded.MusicNote,
                        contentDescription = null,
                        tint = VinylColors.DeniaRose.copy(alpha = 0.45f),
                        modifier = Modifier.size(32.dp)
                    )
                }
            }
        }
    }
}

@Composable
fun MiniEqualizerBars(
    isPlaying: Boolean,
    color: Color = VinylColors.DeniaRose,
    modifier: Modifier = Modifier
) {
    val transition = rememberInfiniteTransition(label = "eq_bars")
    val h1 by transition.animateFloat(
        initialValue = 0.25f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(
            animation = tween(420, easing = FastOutSlowInEasing),
            repeatMode = RepeatMode.Reverse
        ),
        label = "eq1"
    )
    val h2 by transition.animateFloat(
        initialValue = 0.9f,
        targetValue = 0.25f,
        animationSpec = infiniteRepeatable(
            animation = tween(360, easing = FastOutSlowInEasing),
            repeatMode = RepeatMode.Reverse
        ),
        label = "eq2"
    )
    val h3 by transition.animateFloat(
        initialValue = 0.35f,
        targetValue = 0.95f,
        animationSpec = infiniteRepeatable(
            animation = tween(500, easing = FastOutSlowInEasing),
            repeatMode = RepeatMode.Reverse
        ),
        label = "eq3"
    )

    Row(
        modifier = modifier.height(16.dp),
        horizontalArrangement = Arrangement.spacedBy(3.dp),
        verticalAlignment = Alignment.Bottom
    ) {
        val values = if (isPlaying) listOf(h1, h2, h3) else listOf(0.35f, 0.55f, 0.35f)
        values.forEach { frac ->
            Box(
                modifier = Modifier
                    .width(3.dp)
                    .height((16f * frac).dp)
                    .clip(CircleShape)
                    .background(color)
            )
        }
    }
}

@Composable
fun TvAlbumCard(
    track: Track,
    isActive: Boolean,
    isPlaying: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier
) {
    val interactionSource = remember { MutableInteractionSource() }
    val focused by interactionSource.collectIsFocusedAsState()

    val scale by animateFloatAsState(
        targetValue = if (focused) 1.05f else 1f,
        animationSpec = spring(
            dampingRatio = Spring.DampingRatioMediumBouncy,
            stiffness = Spring.StiffnessMediumLow
        ),
        label = "album_scale"
    )
    val containerColor by animateColorAsState(
        targetValue = when {
            focused -> VinylColors.SurfaceHigh
            isActive -> VinylColors.SecondaryContainer.copy(alpha = 0.45f)
            else -> Color.Transparent
        },
        animationSpec = tween(200),
        label = "album_bg"
    )
    val borderColor by animateColorAsState(
        targetValue = when {
            focused -> VinylColors.DeniaRose
            isActive -> VinylColors.DeniaRose.copy(alpha = 0.35f)
            else -> Color.Transparent
        },
        animationSpec = tween(200),
        label = "album_border"
    )

    Column(
        modifier = modifier
            .width(146.dp)
            .scale(scale)
            .clip(RoundedCornerShape(18.dp))
            .background(containerColor)
            .border(if (focused) 2.dp else 1.dp, borderColor, RoundedCornerShape(18.dp))
            .clickable(interactionSource = interactionSource, indication = null, onClick = onClick)
            .focusable(interactionSource = interactionSource)
            .padding(8.dp)
    ) {
        Box {
            AlbumArtwork(
                url = track.thumbnailUrl,
                cornerRadius = 14.dp,
                targetPx = 220,
                modifier = Modifier.size(130.dp)
            )
            if (isActive) {
                Box(
                    modifier = Modifier
                        .align(Alignment.BottomEnd)
                        .padding(6.dp)
                        .clip(CircleShape)
                        .background(VinylColors.PureBlack.copy(alpha = 0.80f))
                        .padding(horizontal = 7.dp, vertical = 5.dp)
                ) {
                    MiniEqualizerBars(isPlaying = isPlaying, color = VinylColors.DeniaRose)
                }
            }
        }
        Spacer(Modifier.height(8.dp))
        Text(
            text = track.title,
            style = MaterialTheme.typography.labelLarge.copy(fontSize = 13.sp),
            color = if (isActive || focused) VinylColors.DeniaRose else VinylColors.OnSurface,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
        Spacer(Modifier.height(1.dp))
        Text(
            text = track.artist.ifBlank { "YouTube" },
            style = MaterialTheme.typography.bodyMedium.copy(fontSize = 11.sp),
            color = VinylColors.OnSurfaceVariant,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
    }
}

@Composable
fun TvTrackRow(
    track: Track,
    isActive: Boolean,
    isPlaying: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier
) {
    val interactionSource = remember { MutableInteractionSource() }
    val focused by interactionSource.collectIsFocusedAsState()

    val scale by animateFloatAsState(
        targetValue = if (focused) 1.015f else 1f,
        animationSpec = spring(
            dampingRatio = Spring.DampingRatioMediumBouncy,
            stiffness = Spring.StiffnessMedium
        ),
        label = "row_scale"
    )
    val bg by animateColorAsState(
        targetValue = when {
            focused -> VinylColors.SurfaceHighest
            isActive -> VinylColors.SecondaryContainer.copy(alpha = 0.65f)
            else -> VinylColors.SurfaceContainer.copy(alpha = 0.85f)
        },
        animationSpec = tween(180),
        label = "row_bg"
    )
    val border by animateColorAsState(
        targetValue = when {
            focused -> VinylColors.DeniaRose
            isActive -> VinylColors.DeniaRose.copy(alpha = 0.3f)
            else -> VinylColors.DeniaRose.copy(alpha = 0.08f)
        },
        animationSpec = tween(180),
        label = "row_border"
    )

    Row(
        modifier = modifier
            .fillMaxWidth()
            .scale(scale)
            .clip(RoundedCornerShape(18.dp))
            .background(bg)
            .border(if (focused) 2.dp else 1.dp, border, RoundedCornerShape(18.dp))
            .clickable(interactionSource = interactionSource, indication = null, onClick = onClick)
            .focusable(interactionSource = interactionSource)
            .padding(horizontal = 12.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        AlbumArtwork(
            url = track.thumbnailUrl,
            cornerRadius = 10.dp,
            targetPx = 128,
            modifier = Modifier.size(44.dp)
        )
        Spacer(Modifier.width(12.dp))
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = track.title,
                style = MaterialTheme.typography.titleMedium.copy(fontSize = 15.sp),
                color = if (isActive) VinylColors.DeniaRose else VinylColors.OnSurface,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
            Spacer(Modifier.height(1.dp))
            Text(
                text = track.artist.ifBlank { "YouTube" },
                style = MaterialTheme.typography.bodyMedium.copy(fontSize = 12.sp),
                color = VinylColors.OnSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
        }
        if (isActive) {
            MiniEqualizerBars(
                isPlaying = isPlaying,
                color = VinylColors.DeniaRose,
                modifier = Modifier.padding(end = 12.dp)
            )
        }
        if (track.durationSec > 0) {
            Text(
                text = formatSec(track.durationSec),
                style = MaterialTheme.typography.bodyMedium.copy(fontSize = 13.sp),
                color = VinylColors.TextMuted,
                modifier = Modifier.padding(end = 6.dp)
            )
        }
    }
}

@Composable
fun TvExpressiveIconButton(
    icon: ImageVector,
    contentDescription: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    selected: Boolean = false,
    size: Dp = 48.dp,
    iconSize: Dp = 22.dp
) {
    val interactionSource = remember { MutableInteractionSource() }
    val focused by interactionSource.collectIsFocusedAsState()

    val scale by animateFloatAsState(
        targetValue = if (focused) 1.14f else 1f,
        animationSpec = spring(
            dampingRatio = Spring.DampingRatioMediumBouncy,
            stiffness = Spring.StiffnessMedium
        ),
        label = "icon_scale"
    )
    val corner by animateDpAsState(
        targetValue = if (focused) 16.dp else 24.dp,
        animationSpec = spring(stiffness = Spring.StiffnessMedium),
        label = "icon_corner"
    )
    val bg by animateColorAsState(
        targetValue = when {
            focused -> VinylColors.DeniaRose
            selected -> VinylColors.SecondaryContainer
            else -> VinylColors.SurfaceHigh.copy(alpha = 0.85f)
        },
        animationSpec = tween(180),
        label = "icon_bg"
    )
    val tint by animateColorAsState(
        targetValue = when {
            focused -> VinylColors.OnRose
            selected -> VinylColors.DeniaRose
            else -> VinylColors.OnSurface
        },
        animationSpec = tween(180),
        label = "icon_tint"
    )

    Box(
        modifier = modifier
            .size(size)
            .scale(scale)
            .clip(RoundedCornerShape(corner))
            .background(bg)
            .clickable(interactionSource = interactionSource, indication = null, onClick = onClick)
            .focusable(interactionSource = interactionSource),
        contentAlignment = Alignment.Center
    ) {
        Icon(
            imageVector = icon,
            contentDescription = contentDescription,
            tint = tint,
            modifier = Modifier.size(iconSize)
        )
    }
}

@Composable
fun TvPillButton(
    text: String,
    icon: ImageVector? = null,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    selected: Boolean = false
) {
    val interactionSource = remember { MutableInteractionSource() }
    val focused by interactionSource.collectIsFocusedAsState()

    val scale by animateFloatAsState(
        targetValue = if (focused) 1.07f else 1f,
        animationSpec = spring(
            dampingRatio = Spring.DampingRatioMediumBouncy,
            stiffness = Spring.StiffnessMedium
        ),
        label = "pill_scale"
    )
    val bg by animateColorAsState(
        targetValue = when {
            focused -> VinylColors.DeniaRose
            selected -> VinylColors.SecondaryContainer
            else -> VinylColors.SurfaceHigh
        },
        animationSpec = tween(180),
        label = "pill_bg"
    )
    val fg by animateColorAsState(
        targetValue = when {
            focused -> VinylColors.OnRose
            selected -> VinylColors.OnRoseContainer
            else -> VinylColors.OnSurface
        },
        animationSpec = tween(180),
        label = "pill_fg"
    )

    Row(
        modifier = modifier
            .scale(scale)
            .clip(CircleShape)
            .background(bg)
            .clickable(interactionSource = interactionSource, indication = null, onClick = onClick)
            .focusable(interactionSource = interactionSource)
            .padding(horizontal = 18.dp, vertical = 11.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        if (icon != null) {
            Icon(icon, contentDescription = null, tint = fg, modifier = Modifier.size(18.dp))
        }
        Text(text = text, color = fg, fontWeight = FontWeight.Bold, fontSize = 14.sp)
    }
}

fun formatSec(sec: Int): String {
    if (sec <= 0) return ""
    val m = sec / 60
    val s = sec % 60
    return "%d:%02d".format(m, s)
}

fun formatMs(ms: Long): String {
    val totalSec = (ms / 1000L).coerceAtLeast(0L)
    val m = totalSec / 60L
    val s = totalSec % 60L
    return "%d:%02d".format(m, s)
}
