package id.vinyl.tv

import android.content.Intent
import android.os.Bundle
import android.speech.RecognizerIntent
import android.view.KeyEvent
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.togetherWith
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
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Album
import androidx.compose.material.icons.rounded.Favorite
import androidx.compose.material.icons.rounded.Headphones
import androidx.compose.material.icons.rounded.Home
import androidx.compose.material.icons.rounded.MusicNote
import androidx.compose.material.icons.rounded.QueueMusic
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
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
import id.vinyl.tv.network.InnerTubeClient
import id.vinyl.tv.player.PlaybackUiState
import id.vinyl.tv.ui.components.AlbumArtwork
import id.vinyl.tv.ui.components.MiniEqualizerBars
import id.vinyl.tv.ui.screens.FavoritesScreen
import id.vinyl.tv.ui.screens.HomeScreen
import id.vinyl.tv.ui.screens.NowPlayingScreen
import id.vinyl.tv.ui.screens.QueueScreen
import id.vinyl.tv.ui.screens.SearchScreen
import id.vinyl.tv.ui.theme.VinylColors
import id.vinyl.tv.ui.theme.VinylTheme
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {

    private enum class TvTab(val label: String, val icon: ImageVector) {
        HOME("Beranda", Icons.Rounded.Home),
        SEARCH("Cari", Icons.Rounded.Search),
        NOW_PLAYING("Diputar", Icons.Rounded.MusicNote),
        FAVORITES("Favorit", Icons.Rounded.Favorite),
        QUEUE("Antrean", Icons.Rounded.QueueMusic)
    }

    private val app get() = application as VinylTvApp
    private val playback get() = app.playback
    private val store get() = app.store

    private var activeTabState = mutableStateOf(TvTab.HOME)
    private var lastNonPlayerTab: TvTab = TvTab.HOME
    private var lastBackPressedMs: Long = 0L

    private var searchQueryState = mutableStateOf("")
    private var searchResultsState = mutableStateOf<List<Track>>(emptyList())
    private var searchLoadingState = mutableStateOf(false)
    private var hasSearchedState = mutableStateOf(false)
    private var searchJob: Job? = null

    private val voiceSearchLauncher =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            val spoken = result.data
                ?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)
                ?.firstOrNull()
                ?.trim()
            if (!spoken.isNullOrEmpty()) {
                activeTabState.value = TvTab.SEARCH
                searchQueryState.value = spoken
                triggerSearch(spoken)
            }
        }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            VinylTheme {
                VinylTvAppRoot()
            }
        }
    }

    private fun triggerSearch(raw: String) {
        val q = raw.trim()
        if (q.isEmpty()) return
        searchJob?.cancel()
        searchLoadingState.value = true
        hasSearchedState.value = true
        searchJob = kotlinx.coroutines.MainScope().launch {
            val res = InnerTubeClient.search(q, limit = 25)
            searchResultsState.value = res
            searchLoadingState.value = false
        }
    }

    private fun launchVoiceSearch() {
        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_PROMPT, "Sebutkan judul lagu atau artis")
        }
        runCatching { voiceSearchLauncher.launch(intent) }.onFailure {
            Toast.makeText(this, "Pencarian suara tidak tersedia di TV ini", Toast.LENGTH_SHORT).show()
        }
    }

    @Composable
    private fun VinylTvAppRoot() {
        val scope = rememberCoroutineScope()
        val playbackState by playback.state.collectAsState()
        val activeTab by activeTabState

        var ambientColor by remember { mutableStateOf(VinylColors.RoseContainer) }
        var storeTick by remember { mutableIntStateOf(0) }
        var homeRecs by remember { mutableStateOf<List<Track>>(emptyList()) }
        var homeLoadingRecs by remember { mutableStateOf(false) }

        val history = remember(storeTick, playbackState.currentTrack?.id) { store.getHistory() }
        val favorites = remember(storeTick) { store.getFavorites() }
        val isCurrentFav = remember(storeTick, playbackState.currentTrack?.id) {
            playbackState.currentTrack?.id?.let { store.isFavorite(it) } ?: false
        }

        // Otomatis isi rekomendasi di Beranda bila riwayat masih kosong
        LaunchedEffect(history.isEmpty()) {
            if (history.isEmpty() && homeRecs.isEmpty() && !homeLoadingRecs) {
                homeLoadingRecs = true
                homeRecs = InnerTubeClient.search("lagu pop indonesia populer", limit = 12)
                homeLoadingRecs = false
            }
        }

        fun openTab(tab: TvTab) {
            if (tab != TvTab.NOW_PLAYING) lastNonPlayerTab = tab
            activeTabState.value = tab
        }

        Row(
            modifier = Modifier
                .fillMaxSize()
                .background(VinylColors.PureBlack)
                .padding(20.dp)
        ) {
            // Left Floating Material 3 Expressive Navigation Rail
            NavigationRailPane(
                activeTab = activeTab,
                qualityLabel = playbackState.quality.name,
                onSelectTab = ::openTab,
                onCycleQuality = {
                    val next = playback.cycleQuality()
                    Toast.makeText(this@MainActivity, "Kualitas: ${next.label}", Toast.LENGTH_SHORT).show()
                }
            )

            Spacer(Modifier.width(20.dp))

            // Right Main Stage + Floating Animated Mini Player
            Column(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxHeight()
            ) {
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxWidth()
                ) {
                    AnimatedContent(
                        targetState = activeTab,
                        transitionSpec = {
                            fadeIn(tween(240)) togetherWith fadeOut(tween(180))
                        },
                        label = "tab_content"
                    ) { tab ->
                        when (tab) {
                            TvTab.HOME -> {
                                val tracks = if (history.isNotEmpty()) history else homeRecs
                                HomeScreen(
                                    sectionTitle = if (history.isNotEmpty()) "Baru diputar" else "Rekomendasi untukmu",
                                    tracks = tracks,
                                    activeTrackId = playbackState.currentTrack?.id,
                                    isPlaying = playbackState.isPlaying,
                                    isLoadingRecs = homeLoadingRecs,
                                    onQuickStartClick = { preset ->
                                        openTab(TvTab.SEARCH)
                                        searchQueryState.value = preset.title
                                        triggerSearch(preset.query)
                                    },
                                    onTrackClick = { track ->
                                        playback.playTrack(track, tracks)
                                        storeTick++
                                        openTab(TvTab.NOW_PLAYING)
                                    }
                                )
                            }

                            TvTab.SEARCH -> {
                                SearchScreen(
                                    query = searchQueryState.value,
                                    onQueryChange = { searchQueryState.value = it },
                                    onSearchSubmit = { triggerSearch(searchQueryState.value) },
                                    onVoiceSearch = ::launchVoiceSearch,
                                    isLoading = searchLoadingState.value,
                                    results = searchResultsState.value,
                                    hasSearched = hasSearchedState.value,
                                    activeTrackId = playbackState.currentTrack?.id,
                                    isPlaying = playbackState.isPlaying,
                                    onTrackClick = { track ->
                                        playback.playTrack(track, searchResultsState.value)
                                        storeTick++
                                        openTab(TvTab.NOW_PLAYING)
                                    }
                                )
                            }

                            TvTab.NOW_PLAYING -> {
                                NowPlayingScreen(
                                    state = playbackState,
                                    isFavorite = isCurrentFav,
                                    ambientColor = ambientColor,
                                    onAccentExtracted = { ambientColor = it },
                                    onTogglePlayPause = { playback.togglePlayPause() },
                                    onPrevious = { playback.previous() },
                                    onNext = { playback.next() },
                                    onSeekBy = { playback.seekBy(it) },
                                    onToggleFavorite = {
                                        val cur = playbackState.currentTrack ?: return@NowPlayingScreen
                                        val nowFav = store.toggleFavorite(cur)
                                        storeTick++
                                        Toast.makeText(
                                            this@MainActivity,
                                            if (nowFav) "Disimpan ke Favorit" else "Dihapus dari Favorit",
                                            Toast.LENGTH_SHORT
                                        ).show()
                                    },
                                    onToggleRadio = {
                                        val on = playback.toggleRadio()
                                        Toast.makeText(
                                            this@MainActivity,
                                            if (on) "Radio otomatis aktif" else "Radio otomatis dimatikan",
                                            Toast.LENGTH_SHORT
                                        ).show()
                                    }
                                )
                            }

                            TvTab.FAVORITES -> {
                                FavoritesScreen(
                                    favorites = favorites,
                                    activeTrackId = playbackState.currentTrack?.id,
                                    isPlaying = playbackState.isPlaying,
                                    onTrackClick = { track ->
                                        playback.playTrack(track, favorites)
                                        openTab(TvTab.NOW_PLAYING)
                                    }
                                )
                            }

                            TvTab.QUEUE -> {
                                QueueScreen(
                                    queue = playbackState.queue,
                                    activeTrackId = playbackState.currentTrack?.id,
                                    isPlaying = playbackState.isPlaying,
                                    onQueueItemClick = { idx ->
                                        playback.playFromQueue(idx)
                                        openTab(TvTab.NOW_PLAYING)
                                    },
                                    onStartRadio = {
                                        scope.launch { playback.startRadioNow() }
                                        Toast.makeText(this@MainActivity, "Memuat radio otomatis…", Toast.LENGTH_SHORT).show()
                                    }
                                )
                            }
                        }
                    }
                }

                // Floating Animated Mini Player Pill
                AnimatedVisibility(
                    visible = playbackState.currentTrack != null && activeTab != TvTab.NOW_PLAYING,
                    enter = fadeIn(tween(240)) + slideInVertically { it / 2 },
                    exit = fadeOut(tween(180)) + slideOutVertically { it / 2 }
                ) {
                    FloatingMiniPlayer(
                        state = playbackState,
                        onClick = { openTab(TvTab.NOW_PLAYING) }
                    )
                }
            }
        }
    }

    @Composable
    private fun NavigationRailPane(
        activeTab: TvTab,
        qualityLabel: String,
        onSelectTab: (TvTab) -> Unit,
        onCycleQuality: () -> Unit
    ) {
        Column(
            modifier = Modifier
                .width(214.dp)
                .fillMaxHeight()
                .clip(RoundedCornerShape(28.dp))
                .background(VinylColors.SurfaceLow)
                .border(1.dp, VinylColors.DeniaRose.copy(alpha = 0.12f), RoundedCornerShape(28.dp))
                .padding(16.dp)
        ) {
            // Brand Header
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.padding(start = 4.dp, bottom = 22.dp)
            ) {
                Box(
                    modifier = Modifier
                        .size(36.dp)
                        .clip(CircleShape)
                        .background(VinylColors.RoseContainer),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        imageVector = Icons.Rounded.Album,
                        contentDescription = null,
                        tint = VinylColors.DeniaRose,
                        modifier = Modifier.size(22.dp)
                    )
                }
                Spacer(Modifier.width(10.dp))
                Column {
                    Text(
                        text = "Vinyl",
                        style = MaterialTheme.typography.titleLarge.copy(fontSize = 20.sp),
                        color = VinylColors.OnSurface
                    )
                    Text(
                        text = "Material 3 · TV",
                        style = MaterialTheme.typography.labelSmall,
                        color = VinylColors.DeniaRose
                    )
                }
            }

            TvTab.entries.forEach { tab ->
                NavRailPill(
                    label = tab.label,
                    icon = tab.icon,
                    selected = tab == activeTab,
                    onClick = { onSelectTab(tab) }
                )
                Spacer(Modifier.height(6.dp))
            }

            Spacer(Modifier.weight(1f))

            NavRailPill(
                label = qualityLabel,
                icon = Icons.Rounded.Headphones,
                selected = false,
                tonalIdle = true,
                onClick = onCycleQuality
            )
        }
    }

    @Composable
    private fun NavRailPill(
        label: String,
        icon: ImageVector,
        selected: Boolean,
        tonalIdle: Boolean = false,
        onClick: () -> Unit
    ) {
        val interactionSource = remember { MutableInteractionSource() }
        val focused by interactionSource.collectIsFocusedAsState()

        val scale by animateFloatAsState(
            targetValue = if (focused) 1.05f else 1f,
            animationSpec = spring(
                dampingRatio = Spring.DampingRatioMediumBouncy,
                stiffness = Spring.StiffnessMedium
            ),
            label = "nav_scale"
        )
        val bg by animateColorAsState(
            targetValue = when {
                focused -> VinylColors.DeniaRose
                selected -> VinylColors.SecondaryContainer
                tonalIdle -> VinylColors.SurfaceHigh
                else -> Color.Transparent
            },
            animationSpec = tween(180),
            label = "nav_bg"
        )
        val fg by animateColorAsState(
            targetValue = when {
                focused -> VinylColors.OnRose
                selected -> VinylColors.OnRoseContainer
                else -> VinylColors.OnSurfaceVariant
            },
            animationSpec = tween(180),
            label = "nav_fg"
        )

        Row(
            modifier = Modifier
                .fillMaxWidth()
                .height(46.dp)
                .scale(scale)
                .clip(CircleShape)
                .background(bg)
                .clickable(interactionSource = interactionSource, indication = null, onClick = onClick)
                .focusable(interactionSource = interactionSource)
                .padding(horizontal = 14.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Icon(
                imageVector = icon,
                contentDescription = null,
                tint = fg,
                modifier = Modifier.size(20.dp)
            )
            Spacer(Modifier.width(12.dp))
            Text(
                text = label,
                color = fg,
                fontSize = 15.sp,
                fontWeight = if (selected || focused) FontWeight.Bold else FontWeight.Medium,
                maxLines = 1
            )
        }
    }

    @Composable
    private fun FloatingMiniPlayer(
        state: PlaybackUiState,
        onClick: () -> Unit
    ) {
        val track = state.currentTrack ?: return
        val interactionSource = remember { MutableInteractionSource() }
        val focused by interactionSource.collectIsFocusedAsState()

        val scale by animateFloatAsState(
            targetValue = if (focused) 1.02f else 1f,
            animationSpec = spring(
                dampingRatio = Spring.DampingRatioMediumBouncy,
                stiffness = Spring.StiffnessMedium
            ),
            label = "mini_scale"
        )
        val border by animateColorAsState(
            targetValue = if (focused) VinylColors.DeniaRose else VinylColors.DeniaRose.copy(alpha = 0.18f),
            animationSpec = tween(180),
            label = "mini_border"
        )

        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(top = 12.dp)
                .height(68.dp)
                .scale(scale)
                .clip(RoundedCornerShape(28.dp))
                .background(if (focused) VinylColors.SurfaceHighest else VinylColors.SurfaceContainer)
                .border(if (focused) 2.dp else 1.dp, border, RoundedCornerShape(28.dp))
                .clickable(interactionSource = interactionSource, indication = null, onClick = onClick)
                .focusable(interactionSource = interactionSource)
                .padding(horizontal = 12.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            AlbumArtwork(
                url = track.thumbnailUrl,
                cornerRadius = 14.dp,
                targetPx = 128,
                modifier = Modifier.size(46.dp)
            )
            Spacer(Modifier.width(14.dp))
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = track.title,
                    style = MaterialTheme.typography.labelLarge,
                    color = VinylColors.OnSurface,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                Text(
                    text = track.artist.ifBlank { "YouTube" },
                    style = MaterialTheme.typography.bodyMedium.copy(fontSize = 12.sp),
                    color = VinylColors.OnSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
            MiniEqualizerBars(
                isPlaying = state.isPlaying,
                color = VinylColors.DeniaRose,
                modifier = Modifier.padding(end = 12.dp)
            )
            Text(
                text = when {
                    state.isLoading -> "Memuat…"
                    state.streamInfo != null -> state.streamInfo.badgeText()
                    state.isPlaying -> "Diputar"
                    else -> "Jeda"
                },
                color = VinylColors.OnAmethystContainer,
                fontSize = 11.sp,
                fontWeight = FontWeight.Bold,
                modifier = Modifier
                    .clip(CircleShape)
                    .background(VinylColors.AmethystContainer)
                    .padding(horizontal = 12.dp, vertical = 5.dp)
            )
        }
    }

    override fun onKeyDown(keyCode: Int, event: KeyEvent?): Boolean {
        return when (keyCode) {
            KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE -> {
                playback.togglePlayPause()
                true
            }
            KeyEvent.KEYCODE_MEDIA_PLAY -> {
                if (!playback.state.value.isPlaying) playback.togglePlayPause()
                true
            }
            KeyEvent.KEYCODE_MEDIA_PAUSE -> {
                if (playback.state.value.isPlaying) playback.togglePlayPause()
                true
            }
            KeyEvent.KEYCODE_MEDIA_NEXT -> {
                playback.next()
                true
            }
            KeyEvent.KEYCODE_MEDIA_PREVIOUS -> {
                playback.previous()
                true
            }
            KeyEvent.KEYCODE_SEARCH -> {
                activeTabState.value = TvTab.SEARCH
                launchVoiceSearch()
                true
            }
            KeyEvent.KEYCODE_BACK -> {
                if (activeTabState.value == TvTab.NOW_PLAYING) {
                    activeTabState.value = lastNonPlayerTab
                    true
                } else {
                    val now = System.currentTimeMillis()
                    if (now - lastBackPressedMs < 2000L) {
                        finish()
                    } else {
                        lastBackPressedMs = now
                        Toast.makeText(this, getString(R.string.press_back_again), Toast.LENGTH_SHORT).show()
                    }
                    true
                }
            }
            else -> super.onKeyDown(keyCode, event)
        }
    }
}
