package id.vinyl.tv

import android.content.Intent
import android.content.res.ColorStateList
import android.os.Bundle
import android.speech.RecognizerIntent
import android.view.KeyEvent
import android.view.View
import android.view.inputmethod.EditorInfo
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import androidx.recyclerview.widget.GridLayoutManager
import androidx.recyclerview.widget.LinearLayoutManager
import id.vinyl.tv.data.ImageLoader
import id.vinyl.tv.databinding.ActivityMainBinding
import id.vinyl.tv.model.LyricsResult
import id.vinyl.tv.model.Track
import id.vinyl.tv.network.InnerTubeClient
import id.vinyl.tv.player.PlaybackUiState
import id.vinyl.tv.ui.AlbumCardAdapter
import id.vinyl.tv.ui.LyricsAdapter
import id.vinyl.tv.ui.M3Style
import id.vinyl.tv.ui.QuickChipAdapter
import id.vinyl.tv.ui.TrackAdapter
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import java.util.Calendar

class MainActivity : AppCompatActivity() {

    private enum class Tab { HOME, SEARCH, NOW_PLAYING, FAVORITES, QUEUE }

    private lateinit var binding: ActivityMainBinding
    private val app get() = application as VinylTvApp
    private val playback get() = app.playback
    private val store get() = app.store

    private var activeTab: Tab = Tab.HOME
    private var lastNonPlayerTab: Tab = Tab.HOME
    private var lastBackPressedMs: Long = 0L

    private var searchJob: Job? = null
    private var currentSearchResults: List<Track> = emptyList()
    private var homeCarouselTracks: List<Track> = emptyList()
    private var lastArtTrackId: String? = null
    private var lastLyricsRef: LyricsResult? = null

    private lateinit var homeAlbumAdapter: AlbumCardAdapter
    private lateinit var searchAdapter: TrackAdapter
    private lateinit var favAdapter: TrackAdapter
    private lateinit var queueAdapter: TrackAdapter
    private lateinit var lyricsAdapter: LyricsAdapter

    private val voiceSearchLauncher =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            val spoken = result.data
                ?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)
                ?.firstOrNull()
                ?.trim()
            if (!spoken.isNullOrEmpty()) {
                binding.edtSearch.setText(spoken)
                performSearch(spoken)
            }
        }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)

        applyRoundedOutlines()
        setupNavRail()
        setupHomePanel()
        setupSearchPanel()
        setupNowPlayingPanel()
        setupFavoritesAndQueue()
        observePlayback()

        selectTab(Tab.HOME)
        binding.navHome.requestFocus()
    }

    private fun applyRoundedOutlines() {
        M3Style.clipRounded(binding.imgNowArt, 24f)
        M3Style.clipRounded(binding.imgMiniArt, 12f)
    }

    private fun setupNavRail() {
        val navPairs = listOf(
            Triple(binding.navHome, binding.icNavHome, binding.txtNavHome),
            Triple(binding.navSearch, binding.icNavSearch, binding.txtNavSearch),
            Triple(binding.navNowPlaying, binding.icNavPlaying, binding.txtNavPlaying),
            Triple(binding.navFavorites, binding.icNavFav, binding.txtNavFav),
            Triple(binding.navQueue, binding.icNavQueue, binding.txtNavQueue)
        )
        for ((container, icon, label) in navPairs) {
            setupNavPillFocus(container, icon, label)
        }
        setupNavPillFocus(binding.btnNavQuality, binding.icNavQuality, binding.txtNavQuality)

        binding.navHome.setOnClickListener { selectTab(Tab.HOME) }
        binding.navSearch.setOnClickListener {
            selectTab(Tab.SEARCH)
            binding.edtSearch.requestFocus()
        }
        binding.navNowPlaying.setOnClickListener {
            selectTab(Tab.NOW_PLAYING)
            binding.btnPlayPause.requestFocus()
        }
        binding.navFavorites.setOnClickListener { selectTab(Tab.FAVORITES) }
        binding.navQueue.setOnClickListener { selectTab(Tab.QUEUE) }

        binding.btnNavQuality.setOnClickListener {
            val next = playback.cycleQuality()
            Toast.makeText(this, "Kualitas: ${next.label}", Toast.LENGTH_SHORT).show()
        }

        M3Style.attachFocusScale(binding.miniPlayer, scale = 1.015f)
        binding.miniPlayer.setOnClickListener {
            selectTab(Tab.NOW_PLAYING)
            binding.btnPlayPause.requestFocus()
        }
    }

    private fun setupNavPillFocus(container: LinearLayout, icon: ImageView, label: TextView) {
        fun syncColors(hasFocus: Boolean) {
            val color = when {
                hasFocus -> ContextCompat.getColor(this, R.color.md_on_primary)
                container.isSelected -> ContextCompat.getColor(this, R.color.md_on_primary_container)
                else -> ContextCompat.getColor(this, R.color.md_on_surface_variant)
            }
            icon.imageTintList = ColorStateList.valueOf(color)
            label.setTextColor(color)
        }
        syncColors(container.hasFocus())
        container.setOnFocusChangeListener { _, hasFocus -> syncColors(hasFocus) }
    }

    private fun refreshAllNavColors() {
        val navPairs = listOf(
            Triple(binding.navHome, binding.icNavHome, binding.txtNavHome),
            Triple(binding.navSearch, binding.icNavSearch, binding.txtNavSearch),
            Triple(binding.navNowPlaying, binding.icNavPlaying, binding.txtNavPlaying),
            Triple(binding.navFavorites, binding.icNavFav, binding.txtNavFav),
            Triple(binding.navQueue, binding.icNavQueue, binding.txtNavQueue),
            Triple(binding.btnNavQuality, binding.icNavQuality, binding.txtNavQuality)
        )
        for ((container, icon, label) in navPairs) {
            val color = when {
                container.hasFocus() -> ContextCompat.getColor(this, R.color.md_on_primary)
                container.isSelected -> ContextCompat.getColor(this, R.color.md_on_primary_container)
                else -> ContextCompat.getColor(this, R.color.md_on_surface_variant)
            }
            icon.imageTintList = ColorStateList.valueOf(color)
            label.setTextColor(color)
        }
    }

    private fun setupHomePanel() {
        binding.txtHomeGreeting.text = greetingForNow()

        binding.rvQuickPicks.layoutManager = GridLayoutManager(this, 3)
        binding.rvQuickPicks.adapter = QuickChipAdapter(QuickChipAdapter.defaults()) { item ->
            selectTab(Tab.SEARCH)
            binding.edtSearch.setText(item.title)
            performSearch(item.query)
        }

        homeAlbumAdapter = AlbumCardAdapter(
            onClick = { track, _ ->
                playback.playTrack(track, homeCarouselTracks)
                selectTab(Tab.NOW_PLAYING)
                binding.btnPlayPause.requestFocus()
            },
            onLongClick = { track ->
                playback.enqueue(track)
                Toast.makeText(this, "Ditambahkan ke antrean", Toast.LENGTH_SHORT).show()
            }
        )
        binding.rvHomeRecent.layoutManager =
            LinearLayoutManager(this, LinearLayoutManager.HORIZONTAL, false)
        binding.rvHomeRecent.adapter = homeAlbumAdapter
        refreshHomeCarousel()
    }

    private fun greetingForNow(): String {
        val hour = Calendar.getInstance().get(Calendar.HOUR_OF_DAY)
        return when (hour) {
            in 4..10 -> "Selamat pagi."
            in 11..14 -> "Selamat siang."
            in 15..18 -> "Selamat sore."
            else -> "Selamat malam."
        }
    }

    private fun refreshHomeCarousel() {
        val recent = store.getHistory()
        if (recent.isNotEmpty()) {
            binding.txtHomeSectionTitle.text = "Baru diputar"
            binding.txtHomeEmpty.visibility = View.GONE
            homeCarouselTracks = recent
            homeAlbumAdapter.submitList(recent, playback.state.value.currentTrack?.id)
            return
        }

        binding.txtHomeSectionTitle.text = "Rekomendasi untukmu"
        if (homeCarouselTracks.isNotEmpty()) return

        binding.txtHomeEmpty.text = "Memuat rekomendasi musik..."
        binding.txtHomeEmpty.visibility = View.VISIBLE
        lifecycleScope.launch {
            val recs = InnerTubeClient.search("lagu pop indonesia populer", limit = 12)
            if (store.getHistory().isEmpty()) {
                homeCarouselTracks = recs
                homeAlbumAdapter.submitList(recs, playback.state.value.currentTrack?.id)
                binding.txtHomeEmpty.visibility = if (recs.isEmpty()) View.VISIBLE else View.GONE
                if (recs.isEmpty()) {
                    binding.txtHomeEmpty.text = getString(R.string.home_empty_hint)
                }
            }
        }
    }

    private fun setupSearchPanel() {
        searchAdapter = TrackAdapter(
            onClick = { track, _ ->
                playback.playTrack(track, currentSearchResults)
                selectTab(Tab.NOW_PLAYING)
                binding.btnPlayPause.requestFocus()
            },
            onLongClick = { track ->
                playback.enqueue(track)
                Toast.makeText(this, "Ditambahkan ke antrean", Toast.LENGTH_SHORT).show()
            }
        )
        binding.rvSearchResults.layoutManager = LinearLayoutManager(this)
        binding.rvSearchResults.adapter = searchAdapter

        M3Style.attachFocusScale(binding.btnSearchGo, scale = 1.05f)
        M3Style.attachIconButtonFocus(binding.btnVoiceSearch)

        binding.btnSearchGo.setOnClickListener {
            performSearch(binding.edtSearch.text?.toString().orEmpty())
        }
        binding.edtSearch.setOnEditorActionListener { _, actionId, event ->
            if (actionId == EditorInfo.IME_ACTION_SEARCH ||
                (event?.keyCode == KeyEvent.KEYCODE_ENTER && event.action == KeyEvent.ACTION_DOWN)
            ) {
                performSearch(binding.edtSearch.text?.toString().orEmpty())
                true
            } else {
                false
            }
        }
        binding.btnVoiceSearch.setOnClickListener { launchVoiceSearch() }
    }

    private fun setupNowPlayingPanel() {
        lyricsAdapter = LyricsAdapter()
        binding.rvLyrics.layoutManager = LinearLayoutManager(this)
        binding.rvLyrics.itemAnimator = null
        binding.rvLyrics.adapter = lyricsAdapter

        M3Style.attachFocusScale(binding.btnPlayPause, scale = 1.09f)
        M3Style.attachIconButtonFocus(binding.btnPrev)
        M3Style.attachIconButtonFocus(binding.btnNext)
        M3Style.attachIconButtonFocus(binding.btnFavorite)
        M3Style.attachIconButtonFocus(binding.btnRadioToggle)
        M3Style.attachFocusScale(binding.btnFwd, scale = 1.08f)
        M3Style.attachFocusScale(binding.btnRew, scale = 1.06f)

        binding.btnPlayPause.setOnClickListener { playback.togglePlayPause() }
        binding.btnPrev.setOnClickListener { playback.previous() }
        binding.btnNext.setOnClickListener { playback.next() }
        binding.btnRew.setOnClickListener { playback.seekBy(-10_000L) }
        binding.btnFwd.setOnClickListener { playback.seekBy(10_000L) }

        binding.btnFavorite.setOnClickListener {
            val track = playback.state.value.currentTrack ?: return@setOnClickListener
            val fav = store.toggleFavorite(track)
            updateFavoriteButton(track.id)
            refreshFavorites()
            Toast.makeText(
                this,
                if (fav) "Disimpan ke Favorit" else "Dihapus dari Favorit",
                Toast.LENGTH_SHORT
            ).show()
        }

        binding.btnRadioToggle.setOnClickListener {
            val enabled = playback.toggleRadio()
            binding.btnRadioToggle.isSelected = enabled
            M3Style.refreshIconTint(binding.btnRadioToggle)
            Toast.makeText(
                this,
                if (enabled) "Radio otomatis aktif" else "Radio otomatis dimatikan",
                Toast.LENGTH_SHORT
            ).show()
        }
    }

    private fun setupFavoritesAndQueue() {
        favAdapter = TrackAdapter(
            onClick = { track, _ ->
                playback.playTrack(track, store.getFavorites())
                selectTab(Tab.NOW_PLAYING)
                binding.btnPlayPause.requestFocus()
            },
            onLongClick = { track ->
                playback.enqueue(track)
                Toast.makeText(this, "Ditambahkan ke antrean", Toast.LENGTH_SHORT).show()
            }
        )
        binding.rvFavorites.layoutManager = LinearLayoutManager(this)
        binding.rvFavorites.adapter = favAdapter

        queueAdapter = TrackAdapter(
            onClick = { _, index ->
                playback.playFromQueue(index)
                selectTab(Tab.NOW_PLAYING)
                binding.btnPlayPause.requestFocus()
            }
        )
        binding.rvQueue.layoutManager = LinearLayoutManager(this)
        binding.rvQueue.adapter = queueAdapter

        M3Style.attachFocusScale(binding.btnQueueRadio, scale = 1.05f)
        binding.btnQueueRadio.setOnClickListener {
            playback.startRadioNow()
            Toast.makeText(this, "Memuat rekomendasi radio...", Toast.LENGTH_SHORT).show()
        }
    }

    private fun observePlayback() {
        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                playback.state.collect { st ->
                    renderPlaybackState(st)
                }
            }
        }
    }

    private fun renderPlaybackState(st: PlaybackUiState) {
        binding.txtNavQuality.text = st.quality.name
        binding.btnRadioToggle.isSelected = st.radioEnabled
        M3Style.refreshIconTint(binding.btnRadioToggle)

        val track = st.currentTrack
        val activeId = track?.id
        homeAlbumAdapter.setActiveTrackId(activeId)
        searchAdapter.setActiveTrackId(activeId)
        favAdapter.setActiveTrackId(activeId)
        queueAdapter.submitList(st.queue, activeId)
        binding.txtQueueEmpty.visibility = if (st.queue.isEmpty()) View.VISIBLE else View.GONE

        if (track == null) {
            binding.miniPlayer.visibility = View.GONE
            binding.txtNowTitle.text = getString(R.string.now_playing_empty)
            binding.txtNowArtist.text = ""
            binding.txtNowBadge.visibility = View.INVISIBLE
            binding.btnPlayPause.setImageResource(R.drawable.ic_m3_play)
            return
        }

        binding.miniPlayer.visibility = if (activeTab == Tab.NOW_PLAYING) View.GONE else View.VISIBLE
        binding.txtMiniTitle.text = track.title
        binding.txtMiniArtist.text = track.artist.ifBlank { "YouTube" }
        binding.txtMiniState.text = when {
            st.isLoading -> "Memuat..."
            st.isPlaying -> st.streamInfo?.badgeText()?.let { "▶  $it" } ?: "▶  Diputar"
            else -> "⏸  Jeda"
        }

        binding.txtNowTitle.text = track.title
        binding.txtNowArtist.text = track.artist.ifBlank { "YouTube" }
        binding.btnPlayPause.setImageResource(
            if (st.isPlaying) R.drawable.ic_m3_pause else R.drawable.ic_m3_play
        )

        if (st.streamInfo != null) {
            binding.txtNowBadge.text = st.streamInfo.badgeText()
            binding.txtNowBadge.visibility = View.VISIBLE
        } else {
            binding.txtNowBadge.visibility = View.INVISIBLE
        }

        if (!st.statusMessage.isNullOrBlank()) {
            binding.txtNowStatus.text = st.statusMessage
            binding.txtNowStatus.visibility = View.VISIBLE
        } else {
            binding.txtNowStatus.visibility = View.GONE
        }

        if (lastArtTrackId != track.id) {
            lastArtTrackId = track.id
            ImageLoader.load(binding.imgNowArt, track.thumbnailUrl, targetPx = 320) { bmp ->
                // Dynamic ambient tint dari warna cover art (ala Mochy & Material You)
                val accent = M3Style.extractAccentColor(bmp)
                binding.cardNowPlayer.background =
                    M3Style.createAmbientCardDrawable(binding.cardNowPlayer, accent)
            }
            ImageLoader.load(binding.imgMiniArt, track.thumbnailUrl, targetPx = 128)
            updateFavoriteButton(track.id)
            refreshHomeCarousel()
        }

        val dur = st.durationMs.coerceAtLeast(1L)
        val pos = st.positionMs.coerceIn(0L, dur)
        binding.progressNow.progress = ((pos * 1000L) / dur).toInt()
        binding.txtTimePos.text = formatMs(pos)
        binding.txtTimeDur.text = formatMs(st.durationMs)

        when {
            st.lyricsLoading -> {
                if (lastLyricsRef != null) {
                    lastLyricsRef = null
                    lyricsAdapter.submit(emptyList(), false)
                }
                binding.txtLyricsEmpty.text = getString(R.string.lyrics_loading)
                binding.txtLyricsEmpty.visibility = View.VISIBLE
            }
            st.lyrics == null || st.lyrics.lines.isEmpty() -> {
                if (lastLyricsRef != null) {
                    lastLyricsRef = null
                    lyricsAdapter.submit(emptyList(), false)
                }
                binding.txtLyricsEmpty.text = getString(R.string.lyrics_unavailable)
                binding.txtLyricsEmpty.visibility = View.VISIBLE
            }
            else -> {
                binding.txtLyricsEmpty.visibility = View.GONE
                if (lastLyricsRef !== st.lyrics) {
                    lastLyricsRef = st.lyrics
                    lyricsAdapter.submit(st.lyrics.lines, st.lyrics.synced)
                }
                val newIdx = lyricsAdapter.updatePosition(pos)
                if (newIdx >= 0 && activeTab == Tab.NOW_PLAYING) {
                    val lm = binding.rvLyrics.layoutManager as? LinearLayoutManager
                    val offset = (binding.rvLyrics.height * 0.34f).toInt()
                    lm?.scrollToPositionWithOffset(newIdx, offset)
                }
            }
        }
    }

    private fun selectTab(tab: Tab) {
        activeTab = tab
        if (tab != Tab.NOW_PLAYING) lastNonPlayerTab = tab

        binding.panelHome.visibility = if (tab == Tab.HOME) View.VISIBLE else View.GONE
        binding.panelSearch.visibility = if (tab == Tab.SEARCH) View.VISIBLE else View.GONE
        binding.panelNowPlaying.visibility = if (tab == Tab.NOW_PLAYING) View.VISIBLE else View.GONE
        binding.panelFavorites.visibility = if (tab == Tab.FAVORITES) View.VISIBLE else View.GONE
        binding.panelQueue.visibility = if (tab == Tab.QUEUE) View.VISIBLE else View.GONE

        binding.navHome.isSelected = tab == Tab.HOME
        binding.navSearch.isSelected = tab == Tab.SEARCH
        binding.navNowPlaying.isSelected = tab == Tab.NOW_PLAYING
        binding.navFavorites.isSelected = tab == Tab.FAVORITES
        binding.navQueue.isSelected = tab == Tab.QUEUE
        refreshAllNavColors()

        val hasTrack = playback.state.value.currentTrack != null
        binding.miniPlayer.visibility = if (hasTrack && tab != Tab.NOW_PLAYING) View.VISIBLE else View.GONE

        if (tab == Tab.HOME) refreshHomeCarousel()
        if (tab == Tab.FAVORITES) refreshFavorites()
    }

    private fun refreshFavorites() {
        val favs = store.getFavorites()
        favAdapter.submitList(favs, playback.state.value.currentTrack?.id)
        binding.txtFavEmpty.visibility = if (favs.isEmpty()) View.VISIBLE else View.GONE
    }

    private fun updateFavoriteButton(trackId: String) {
        val isFav = store.isFavorite(trackId)
        binding.btnFavorite.setImageResource(
            if (isFav) R.drawable.ic_m3_heart_filled else R.drawable.ic_m3_heart
        )
        binding.btnFavorite.isSelected = isFav
        M3Style.refreshIconTint(binding.btnFavorite)
    }

    private fun performSearch(rawQuery: String) {
        val q = rawQuery.trim()
        if (q.isEmpty()) return
        searchJob?.cancel()
        binding.txtSearchStatus.text = getString(R.string.search_loading)
        binding.txtSearchStatus.visibility = View.VISIBLE
        searchJob = lifecycleScope.launch {
            val results = InnerTubeClient.search(q, limit = 25)
            currentSearchResults = results
            searchAdapter.submitList(results, playback.state.value.currentTrack?.id)
            if (results.isEmpty()) {
                binding.txtSearchStatus.text = getString(R.string.search_no_result)
                binding.txtSearchStatus.visibility = View.VISIBLE
            } else {
                binding.txtSearchStatus.visibility = View.GONE
                binding.rvSearchResults.post {
                    binding.rvSearchResults.findViewHolderForAdapterPosition(0)?.itemView?.requestFocus()
                }
            }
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
                selectTab(Tab.SEARCH)
                launchVoiceSearch()
                true
            }
            KeyEvent.KEYCODE_BACK -> {
                handleBackNavigation()
                true
            }
            else -> super.onKeyDown(keyCode, event)
        }
    }

    private fun handleBackNavigation() {
        if (activeTab == Tab.NOW_PLAYING) {
            selectTab(lastNonPlayerTab)
            focusNavForTab(lastNonPlayerTab)
            return
        }
        val focusedInRail = currentFocus?.let { binding.navRail.indexOfChild(it) >= 0 } == true
        if (!focusedInRail) {
            focusNavForTab(activeTab)
            return
        }
        val now = System.currentTimeMillis()
        if (now - lastBackPressedMs < 2000L) {
            finish()
        } else {
            lastBackPressedMs = now
            Toast.makeText(this, getString(R.string.press_back_again), Toast.LENGTH_SHORT).show()
        }
    }

    private fun focusNavForTab(tab: Tab) {
        when (tab) {
            Tab.HOME -> binding.navHome.requestFocus()
            Tab.SEARCH -> binding.navSearch.requestFocus()
            Tab.NOW_PLAYING -> binding.navNowPlaying.requestFocus()
            Tab.FAVORITES -> binding.navFavorites.requestFocus()
            Tab.QUEUE -> binding.navQueue.requestFocus()
        }
    }

    private fun formatMs(ms: Long): String {
        val totalSec = (ms / 1000L).coerceAtLeast(0L)
        val m = totalSec / 60L
        val s = totalSec % 60L
        return "%d:%02d".format(m, s)
    }
}
