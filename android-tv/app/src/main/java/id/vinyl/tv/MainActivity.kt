package id.vinyl.tv

import android.content.Intent
import android.os.Bundle
import android.speech.RecognizerIntent
import android.view.KeyEvent
import android.view.View
import android.view.inputmethod.EditorInfo
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import androidx.recyclerview.widget.LinearLayoutManager
import id.vinyl.tv.data.ImageLoader
import id.vinyl.tv.databinding.ActivityMainBinding
import id.vinyl.tv.model.LyricsResult
import id.vinyl.tv.model.Track
import id.vinyl.tv.network.InnerTubeClient
import id.vinyl.tv.player.PlaybackUiState
import id.vinyl.tv.ui.LyricsAdapter
import id.vinyl.tv.ui.QuickChipAdapter
import id.vinyl.tv.ui.TrackAdapter
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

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
    private var lastArtTrackId: String? = null
    private var lastLyricsRef: LyricsResult? = null

    private lateinit var recentAdapter: TrackAdapter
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

        setupNavRail()
        setupHomePanel()
        setupSearchPanel()
        setupNowPlayingPanel()
        setupFavoritesAndQueue()
        observePlayback()

        selectTab(Tab.HOME)
        binding.navHome.requestFocus()
    }

    private fun setupNavRail() {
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

        binding.miniPlayer.setOnClickListener {
            selectTab(Tab.NOW_PLAYING)
            binding.btnPlayPause.requestFocus()
        }
    }

    private fun setupHomePanel() {
        val quickQueries = listOf(
            "YOASOBI",
            "Tulus",
            "Hindia",
            "NIKI",
            "Bernadya",
            "City Pop Japan",
            "Lofi Chill"
        )
        binding.rvQuickPicks.layoutManager =
            LinearLayoutManager(this, LinearLayoutManager.HORIZONTAL, false)
        binding.rvQuickPicks.adapter = QuickChipAdapter(quickQueries) { q ->
            selectTab(Tab.SEARCH)
            binding.edtSearch.setText(q)
            performSearch(q)
        }

        recentAdapter = TrackAdapter(
            onClick = { track, _ ->
                playback.playTrack(track, store.getHistory())
                selectTab(Tab.NOW_PLAYING)
                binding.btnPlayPause.requestFocus()
            },
            onLongClick = { track ->
                playback.enqueue(track)
                Toast.makeText(this, "Ditambahkan ke antrean", Toast.LENGTH_SHORT).show()
            }
        )
        binding.rvHomeRecent.layoutManager = LinearLayoutManager(this)
        binding.rvHomeRecent.adapter = recentAdapter
        refreshHomeRecent()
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
        binding.rvLyrics.itemAnimator = null // hindari animasi berat di TV spek rendah
        binding.rvLyrics.adapter = lyricsAdapter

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
        binding.btnNavQuality.text = st.quality.name
        binding.btnRadioToggle.text = getString(if (st.radioEnabled) R.string.radio_on else R.string.radio_off)

        val track = st.currentTrack
        val activeId = track?.id
        recentAdapter.setActiveTrackId(activeId)
        searchAdapter.setActiveTrackId(activeId)
        favAdapter.setActiveTrackId(activeId)
        queueAdapter.submitList(st.queue, activeId)
        binding.txtQueueEmpty.visibility = if (st.queue.isEmpty()) View.VISIBLE else View.GONE

        if (track == null) {
            binding.miniPlayer.visibility = View.GONE
            binding.txtNowTitle.text = getString(R.string.now_playing_empty)
            binding.txtNowArtist.text = ""
            binding.txtNowBadge.visibility = View.INVISIBLE
            binding.btnPlayPause.text = "Putar"
            return
        }

        // Update mini player visibility
        binding.miniPlayer.visibility = if (activeTab == Tab.NOW_PLAYING) View.GONE else View.VISIBLE
        binding.txtMiniTitle.text = track.title
        binding.txtMiniArtist.text = track.artist.ifBlank { "YouTube" }
        binding.txtMiniState.text = when {
            st.isLoading -> "Memuat..."
            st.isPlaying -> "▶ Diputar"
            else -> "⏸ Jeda"
        }

        // Update Now Playing panel
        binding.txtNowTitle.text = track.title
        binding.txtNowArtist.text = track.artist.ifBlank { "YouTube" }
        binding.btnPlayPause.text = when {
            st.isLoading -> "Memuat…"
            st.isPlaying -> "Jeda"
            else -> "Putar"
        }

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
            ImageLoader.load(binding.imgNowArt, track.thumbnailUrl, targetPx = 320)
            ImageLoader.load(binding.imgMiniArt, track.thumbnailUrl, targetPx = 128)
            updateFavoriteButton(track.id)
            refreshHomeRecent()
        }

        // Progress bar
        val dur = st.durationMs.coerceAtLeast(1L)
        val pos = st.positionMs.coerceIn(0L, dur)
        binding.progressNow.progress = ((pos * 1000L) / dur).toInt()
        binding.txtTimePos.text = formatMs(pos)
        binding.txtTimeDur.text = formatMs(st.durationMs)

        // Lyrics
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
                    val offset = binding.rvLyrics.height / 3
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

        val hasTrack = playback.state.value.currentTrack != null
        binding.miniPlayer.visibility = if (hasTrack && tab != Tab.NOW_PLAYING) View.VISIBLE else View.GONE

        if (tab == Tab.HOME) refreshHomeRecent()
        if (tab == Tab.FAVORITES) refreshFavorites()
    }

    private fun refreshHomeRecent() {
        val recent = store.getHistory()
        recentAdapter.submitList(recent, playback.state.value.currentTrack?.id)
        binding.txtHomeEmpty.visibility = if (recent.isEmpty()) View.VISIBLE else View.GONE
    }

    private fun refreshFavorites() {
        val favs = store.getFavorites()
        favAdapter.submitList(favs, playback.state.value.currentTrack?.id)
        binding.txtFavEmpty.visibility = if (favs.isEmpty()) View.VISIBLE else View.GONE
    }

    private fun updateFavoriteButton(trackId: String) {
        val isFav = store.isFavorite(trackId)
        binding.btnFavorite.text = if (isFav) "♥ Favorit" else "♡ Favorit"
        binding.btnFavorite.isSelected = isFav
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
