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
import androidx.compose.material.icons.rounded.History
import androidx.compose.material.icons.rounded.Home
import androidx.compose.material.icons.rounded.MusicNote
import androidx.compose.material.icons.rounded.Pause
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.QueueMusic
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material.icons.rounded.SkipNext
import androidx.compose.material.icons.rounded.SkipPrevious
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
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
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
import id.vinyl.tv.ui.components.TvExpressiveIconButton
import id.vinyl.tv.ui.screens.FavoritesScreen
import id.vinyl.tv.ui.screens.HistoryScreen
import id.vinyl.tv.ui.screens.HomeScreen
import id.vinyl.tv.ui.screens.NowPlayingScreen
import id.vinyl.tv.ui.screens.QueueScreen
import id.vinyl.tv.ui.screens.SearchScreen
import id.vinyl.tv.ui.theme.VinylColors
import id.vinyl.tv.ui.theme.VinylTheme
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {

    private enum class TvTab {
        HOME, SEARCH, NOW_PLAYING, HISTORY, FAVORITES, QUEUE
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
        val homeNavFocus = remember { FocusRequester() }

        val history = remember(storeTick, playbackState.currentTrack?.id) { store.getHistory() }
        val favorites = remember(storeTick) { store.getFavorites() }
        val isCurrentFav = remember(storeTick, playbackState.currentTrack?.id) {
            playbackState.currentTrack?.id?.let { store.isFavorite(it) } ?: false
        }

        LaunchedEffect(Unit) {
            runCatching { homeNavFocus.requestFocus() }
            if (homeRecs.isEmpty() && !homeLoadingRecs) {
                homeLoadingRecs = true
                homeRecs = InnerTubeClient.search("lagu pop indonesia populer", limit = 12)
                homeLoadingRecs = false
            }
        }

        fun openTab(tab: TvTab) {
            if (tab != TvTab.NOW_PLAYING) lastNonPlayerTab = tab
            activeTabState.value = tab
        }

        // Transisi mulus antara Mode Browse (Sidebar + Konten + Mini Player) dan Full-Screen Now Playing
        AnimatedContent(
            targetState = activeTab == TvTab.NOW_PLAYING,
            transitionSpec = {
                fadeIn(tween(260)) togetherWith fadeOut(tween(200))
            },
            label = "root_mode"
        ) { isFullPlayer ->
            if (isFullPlayer) {
                NowPlayingScreen(
                    state = playbackState,
                    isFavorite = isCurrentFav,
                    ambientColor = ambientColor,
                    onAccentExtracted = { ambientColor = it },
                    onBack = { openTab(lastNonPlayerTab) },
                    onOpenQueue = { openTab(TvTab.QUEUE) },
                    onCycleQuality = {
                        val next = playback.cycleQuality()
                        Toast.makeText(this@MainActivity, "Kualitas: ${next.label}", Toast.LENGTH_SHORT).show()
                    },
                    onTogglePlayPause = { playback.togglePlayPause() },
                    onPrevious = { playback.previous() },
                    onNext = { playback.next() },
                    onSeekBy = { playback.seekBy(it) },
                    onSeekTo = { playback.seekTo(it) },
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
            } else {
                Row(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(VinylColors.PureBlack)
                ) {
                    // Edge-to-edge Vinyl Desktop Sidebar (#0C090D) persis preview-home.png
                    DesktopStyleSidebar(
                        activeTab = activeTab,
                        qualityLabel = playbackState.quality.name,
                        homeFocusRequester = homeNavFocus,
                        onSelectTab = ::openTab,
                        onCycleQuality = {
                            val next = playback.cycleQuality()
                            Toast.makeText(this@MainActivity, "Kualitas: ${next.label}", Toast.LENGTH_SHORT).show()
                        }
                    )

                    // Subtle hairline divider
                    Box(
                        modifier = Modifier
                            .width(1.dp)
                            .fillMaxHeight()
                            .background(VinylColors.DeniaRose.copy(alpha = 0.09f))
                    )

                    // Right Stage + Floating Mini Player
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
                                    fadeIn(tween(220)) togetherWith fadeOut(tween(160))
                                },
                                label = "browse_tab"
                            ) { tab ->
                                when (tab) {
                                    TvTab.HOME -> HomeScreen(
                                        recommendedTracks = homeRecs,
                                        recentTracks = history,
                                        activeTrackId = playbackState.currentTrack?.id,
                                        isPlaying = playbackState.isPlaying,
                                        isLoadingRecs = homeLoadingRecs,
                                        onQuickStartClick = { preset ->
                                            openTab(TvTab.SEARCH)
                                            searchQueryState.value = preset.title
                                            triggerSearch(preset.query)
                                        },
                                        onTrackClick = { track, list ->
                                            playback.playTrack(track, list)
                                            storeTick++
                                            openTab(TvTab.NOW_PLAYING)
                                        }
                                    )

                                    TvTab.SEARCH -> SearchScreen(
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

                                    TvTab.HISTORY -> HistoryScreen(
                                        history = history,
                                        activeTrackId = playbackState.currentTrack?.id,
                                        isPlaying = playbackState.isPlaying,
                                        onTrackClick = { track ->
                                            playback.playTrack(track, history)
                                            openTab(TvTab.NOW_PLAYING)
                                        }
                                    )

                                    TvTab.FAVORITES -> FavoritesScreen(
                                        favorites = favorites,
                                        activeTrackId = playbackState.currentTrack?.id,
                                        isPlaying = playbackState.isPlaying,
                                        onTrackClick = { track ->
                                            playback.playTrack(track, favorites)
                                            openTab(TvTab.NOW_PLAYING)
                                        }
                                    )

                                    TvTab.QUEUE -> QueueScreen(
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

                                    TvTab.NOW_PLAYING -> Unit
                                }
                            }
                        }

                        // Floating Pill Mini Player persis preview-home.png
                        AnimatedVisibility(
                            visible = playbackState.currentTrack != null,
                            enter = fadeIn(tween(220)) + slideInVertically { it / 2 },
                            exit = fadeOut(tween(180)) + slideOutVertically { it / 2 }
                        ) {
                            FloatingMiniPlayer(
                                state = playbackState,
                                onOpenFullPlayer = { openTab(TvTab.NOW_PLAYING) },
                                onTogglePlayPause = { playback.togglePlayPause() },
                                onPrev = { playback.previous() },
                                onNext = { playback.next() }
                            )
                        }
                    }
                }
            }
        }
    }

    @Composable
    private fun DesktopStyleSidebar(
        activeTab: TvTab,
        qualityLabel: String,
        homeFocusRequester: FocusRequester,
        onSelectTab: (TvTab) -> Unit,
        onCycleQuality: () -> Unit
    ) {
        Column(
            modifier = Modifier
                .width(196.dp)
                .fillMaxHeight()
                .background(VinylColors.SurfaceLow)
                .padding(horizontal = 14.dp, vertical = 18.dp)
        ) {
            // Brand Header
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.padding(start = 6.dp, bottom = 14.dp)
            ) {
                Box(
                    modifier = Modifier
                        .size(30.dp)
                        .clip(CircleShape)
                        .background(VinylColors.RoseContainer),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        imageVector = Icons.Rounded.Album,
                        contentDescription = null,
                        tint = VinylColors.DeniaRose,
                        modifier = Modifier.size(18.dp)
                    )
                }
                Spacer(Modifier.width(9.dp))
                Text(
                    text = "Vinyl",
                    style = MaterialTheme.typography.titleLarge.copy(fontSize = 19.sp),
                    color = VinylColors.OnSurface
                )
            }

            // Pill Search Entry (persis preview-home.png)
            SidebarNavPill(
                label = "Cari",
                icon = Icons.Rounded.Search,
                selected = activeTab == TvTab.SEARCH,
                tonalIdle = true,
                onClick = { onSelectTab(TvTab.SEARCH) }
            )

            Spacer(Modifier.height(10.dp))

            SidebarNavPill(
                label = "Beranda",
                icon = Icons.Rounded.Home,
                selected = activeTab == TvTab.HOME,
                onClick = { onSelectTab(TvTab.HOME) },
                modifier = Modifier.focusRequester(homeFocusRequester)
            )
            Spacer(Modifier.height(4.dp))
            SidebarNavPill(
                label = "Diputar",
                icon = Icons.Rounded.MusicNote,
                selected = activeTab == TvTab.NOW_PLAYING,
                onClick = { onSelectTab(TvTab.NOW_PLAYING) }
            )

            Spacer(Modifier.height(14.dp))
            Text(
                text = "PERPUSTAKAAN",
                color = VinylColors.TextMuted,
                fontSize = 10.sp,
                fontWeight = FontWeight.Bold,
                letterSpacing = 1.sp,
                modifier = Modifier.padding(start = 12.dp, bottom = 6.dp)
            )

            SidebarNavPill(
                label = "Riwayat",
                icon = Icons.Rounded.History,
                selected = activeTab == TvTab.HISTORY,
                onClick = { onSelectTab(TvTab.HISTORY) }
            )
            Spacer(Modifier.height(4.dp))
            SidebarNavPill(
                label = "Favorit",
                icon = Icons.Rounded.Favorite,
                selected = activeTab == TvTab.FAVORITES,
                onClick = { onSelectTab(TvTab.FAVORITES) }
            )
            Spacer(Modifier.height(4.dp))
            SidebarNavPill(
                label = "Antrean",
                icon = Icons.Rounded.QueueMusic,
                selected = activeTab == TvTab.QUEUE,
                onClick = { onSelectTab(TvTab.QUEUE) }
            )

            Spacer(Modifier.weight(1f))

            SidebarNavPill(
                label = qualityLabel,
                icon = Icons.Rounded.Headphones,
                selected = false,
                tonalIdle = true,
                onClick = onCycleQuality
            )
        }
    }

    @Composable
    private fun SidebarNavPill(
        label: String,
        icon: ImageVector,
        selected: Boolean,
        tonalIdle: Boolean = false,
        onClick: () -> Unit,
        modifier: Modifier = Modifier
    ) {
        val interactionSource = remember { MutableInteractionSource() }
        val focused by interactionSource.collectIsFocusedAsState()

        val scale by animateFloatAsState(
            targetValue = if (focused) 1.04f else 1f,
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
            animationSpec = tween(170),
            label = "nav_bg"
        )
        val fg by animateColorAsState(
            targetValue = when {
                focused -> VinylColors.OnRose
                selected -> VinylColors.OnRoseContainer
                else -> VinylColors.OnSurfaceVariant
            },
            animationSpec = tween(170),
            label = "nav_fg"
        )

        Row(
            modifier = modifier
                .fillMaxWidth()
                .height(38.dp)
                .scale(scale)
                .clip(CircleShape)
                .background(bg)
                .clickable(interactionSource = interactionSource, indication = null, onClick = onClick)
                .focusable(interactionSource = interactionSource)
                .padding(horizontal = 12.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Icon(
                imageVector = icon,
                contentDescription = null,
                tint = fg,
                modifier = Modifier.size(18.dp)
            )
            Spacer(Modifier.width(10.dp))
            Text(
                text = label,
                color = fg,
                fontSize = 14.sp,
                fontWeight = if (selected || focused) FontWeight.Bold else FontWeight.Medium,
                maxLines = 1
            )
        }
    }

    @Composable
    private fun FloatingMiniPlayer(
        state: PlaybackUiState,
        onOpenFullPlayer: () -> Unit,
        onTogglePlayPause: () -> Unit,
        onPrev: () -> Unit,
        onNext: () -> Unit
    ) {
        val track = state.currentTrack ?: return
        val infoInteraction = remember { MutableInteractionSource() }
        val infoFocused by infoInteraction.collectIsFocusedAsState()

        val infoBorder by animateColorAsState(
            targetValue = if (infoFocused) VinylColors.DeniaRose else Color.Transparent,
            animationSpec = tween(170),
            label = "mini_info_border"
        )

        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(start = 24.dp, end = 24.dp, bottom = 12.dp, top = 4.dp)
                .height(60.dp)
                .clip(RoundedCornerShape(22.dp))
                .background(VinylColors.SurfaceHigh)
                .border(1.dp, VinylColors.DeniaRose.copy(alpha = 0.14f), RoundedCornerShape(22.dp))
                .padding(horizontal = 10.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            // Track info area — klik/OK untuk buka full-screen Now Playing + Lirik
            Row(
                modifier = Modifier
                    .weight(1f)
                    .clip(RoundedCornerShape(16.dp))
                    .border(1.5.dp, infoBorder, RoundedCornerShape(16.dp))
                    .clickable(interactionSource = infoInteraction, indication = null, onClick = onOpenFullPlayer)
                    .focusable(interactionSource = infoInteraction)
                    .padding(horizontal = 6.dp, vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                AlbumArtwork(
                    url = track.thumbnailUrl,
                    cornerRadius = 11.dp,
                    targetPx = 128,
                    modifier = Modifier.size(40.dp)
                )
                Spacer(Modifier.width(10.dp))
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = track.title,
                        style = MaterialTheme.typography.labelLarge.copy(fontSize = 13.sp),
                        color = if (infoFocused) VinylColors.DeniaRose else VinylColors.OnSurface,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                    Text(
                        text = track.artist.ifBlank { "YouTube" },
                        style = MaterialTheme.typography.bodyMedium.copy(fontSize = 11.sp),
                        color = VinylColors.OnSurfaceVariant,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
                MiniEqualizerBars(
                    isPlaying = state.isPlaying,
                    color = VinylColors.DeniaRose,
                    modifier = Modifier.padding(end = 6.dp)
                )
            }

            Spacer(Modifier.width(10.dp))

            // Direct transport controls persis preview-home.png
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                TvExpressiveIconButton(
                    icon = Icons.Rounded.SkipPrevious,
                    contentDescription = "Sebelumnya",
                    onClick = onPrev,
                    size = 36.dp,
                    iconSize = 18.dp
                )
                TvExpressiveIconButton(
                    icon = if (state.isPlaying) Icons.Rounded.Pause else Icons.Rounded.PlayArrow,
                    contentDescription = if (state.isPlaying) "Jeda" else "Putar",
                    selected = true,
                    onClick = onTogglePlayPause,
                    size = 38.dp,
                    iconSize = 20.dp
                )
                TvExpressiveIconButton(
                    icon = Icons.Rounded.SkipNext,
                    contentDescription = "Berikutnya",
                    onClick = onNext,
                    size = 36.dp,
                    iconSize = 18.dp
                )
            }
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
