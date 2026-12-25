package id.vinyl.tv.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

object VinylColors {
    val PureBlack = Color(0xFF000000)
    val SurfaceLow = Color(0xFF0C090D)
    val SurfaceContainer = Color(0xFF151016)
    val SurfaceHigh = Color(0xFF1F1821)
    val SurfaceHighest = Color(0xFF2A212C)

    val DeniaRose = Color(0xFFFFB0CF)
    val OnRose = Color(0xFF5C0F31)
    val RoseContainer = Color(0xFF7C1E47)
    val OnRoseContainer = Color(0xFFFFD8E6)

    val SecondaryContainer = Color(0xFF492A38)
    val DeniaAmethyst = Color(0xFFD0BCFF)
    val OnAmethyst = Color(0xFF361E72)
    val AmethystContainer = Color(0xFF473282)
    val OnAmethystContainer = Color(0xFFEADDFF)

    val OnSurface = Color(0xFFF4EBF0)
    val OnSurfaceVariant = Color(0xFFC8B4BD)
    val TextMuted = Color(0xFF8F7B84)
    val OutlineVariant = Color(0xFF382B33)
}

private val DeniaDarkColorScheme = darkColorScheme(
    primary = VinylColors.DeniaRose,
    onPrimary = VinylColors.OnRose,
    primaryContainer = VinylColors.RoseContainer,
    onPrimaryContainer = VinylColors.OnRoseContainer,
    secondary = VinylColors.DeniaRose,
    onSecondary = VinylColors.OnRose,
    secondaryContainer = VinylColors.SecondaryContainer,
    onSecondaryContainer = VinylColors.OnRoseContainer,
    tertiary = VinylColors.DeniaAmethyst,
    onTertiary = VinylColors.OnAmethyst,
    tertiaryContainer = VinylColors.AmethystContainer,
    onTertiaryContainer = VinylColors.OnAmethystContainer,
    background = VinylColors.PureBlack,
    onBackground = VinylColors.OnSurface,
    surface = VinylColors.SurfaceLow,
    onSurface = VinylColors.OnSurface,
    surfaceVariant = VinylColors.SurfaceHigh,
    onSurfaceVariant = VinylColors.OnSurfaceVariant,
    outlineVariant = VinylColors.OutlineVariant
)

private val VinylTypography = Typography(
    displaySmall = TextStyle(
        fontWeight = FontWeight.Bold,
        fontSize = 34.sp,
        lineHeight = 40.sp,
        letterSpacing = (-0.6).sp
    ),
    headlineMedium = TextStyle(
        fontWeight = FontWeight.Bold,
        fontSize = 26.sp,
        lineHeight = 32.sp,
        letterSpacing = (-0.3).sp
    ),
    titleLarge = TextStyle(
        fontWeight = FontWeight.Bold,
        fontSize = 22.sp,
        lineHeight = 28.sp
    ),
    titleMedium = TextStyle(
        fontWeight = FontWeight.SemiBold,
        fontSize = 16.sp,
        lineHeight = 22.sp
    ),
    bodyMedium = TextStyle(
        fontWeight = FontWeight.Normal,
        fontSize = 14.sp,
        lineHeight = 20.sp
    ),
    labelLarge = TextStyle(
        fontWeight = FontWeight.SemiBold,
        fontSize = 14.sp,
        lineHeight = 18.sp
    ),
    labelSmall = TextStyle(
        fontWeight = FontWeight.Bold,
        fontSize = 11.sp,
        lineHeight = 14.sp,
        letterSpacing = 0.4.sp
    )
)

@Composable
fun VinylTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = DeniaDarkColorScheme,
        typography = VinylTypography,
        content = content
    )
}
