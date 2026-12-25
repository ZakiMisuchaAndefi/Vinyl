package id.vinyl.tv.player

import android.content.ComponentName
import android.content.Context
import android.net.Uri
import androidx.core.content.ContextCompat
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import id.vinyl.tv.data.LocalStore
import id.vinyl.tv.model.AudioQuality
import id.vinyl.tv.model.LyricsResult
import id.vinyl.tv.model.StreamInfo
import id.vinyl.tv.model.Track
import id.vinyl.tv.network.InnerTubeClient
import id.vinyl.tv.network.LosslessClient
import id.vinyl.tv.network.LyricsClient
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

/**
 * Bridge sederhana agar PlaybackController dapat memegang referensi ExoPlayer lokal
 * sambil tetap menjaga MediaSessionService aktif untuk tombol media remote TV.
 */
object PlaybackServiceBridge {
    @Volatile
    var player: ExoPlayer? = null
        private set

    private var onAttached: ((ExoPlayer) -> Unit)? = null

    fun attachPlayer(exo: ExoPlayer) {
        player = exo
        onAttached?.invoke(exo)
    }

    fun detachPlayer() {
        player = null
    }

    fun setAttachListener(listener: (ExoPlayer) -> Unit) {
        onAttached = listener
        player?.let(listener)
    }
}

data class PlaybackUiState(
    val currentTrack: Track? = null,
    val streamInfo: StreamInfo? = null,
    val queue: List<Track> = emptyList(),
    val currentIndex: Int = -1,
    val isPlaying: Boolean = false,
    val isLoading: Boolean = false,
    val positionMs: Long = 0L,
    val durationMs: Long = 0L,
    val lyrics: LyricsResult? = null,
    val lyricsLoading: Boolean = false,
    val radioEnabled: Boolean = true,
    val quality: AudioQuality = AudioQuality.FLAC,
    val statusMessage: String? = null
)

class PlaybackController(
    private val appContext: Context,
    private val store: LocalStore
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    private val _state = MutableStateFlow(
        PlaybackUiState(
            radioEnabled = store.isRadioEnabled(),
            quality = store.getQuality()
        )
    )
    val state: StateFlow<PlaybackUiState> = _state.asStateFlow()

    private var mediaController: MediaController? = null
    private var loadTrackJob: Job? = null
    private var lyricsJob: Job? = null
    private var radioJob: Job? = null
    private var tickerJob: Job? = null
    private var pendingTrackAfterConnect: Track? = null

    private val playerListener = object : Player.Listener {
        override fun onIsPlayingChanged(isPlaying: Boolean) {
            _state.update { it.copy(isPlaying = isPlaying) }
        }

        override fun onPlaybackStateChanged(playbackState: Int) {
            when (playbackState) {
                Player.STATE_BUFFERING -> _state.update { it.copy(isLoading = true) }
                Player.STATE_READY -> {
                    val dur = activePlayer()?.duration?.coerceAtLeast(0L) ?: 0L
                    _state.update { it.copy(isLoading = false, durationMs = dur, statusMessage = null) }
                }
                Player.STATE_ENDED -> {
                    next(autoAdvance = true)
                }
                Player.STATE_IDLE -> {
                    _state.update { it.copy(isLoading = false) }
                }
            }
        }

        override fun onPlayerError(error: PlaybackException) {
            _state.update {
                it.copy(
                    isLoading = false,
                    isPlaying = false,
                    statusMessage = "Gagal memutar audio (${error.errorCodeName}). Mencoba lagu berikutnya..."
                )
            }
            scope.launch {
                delay(1500)
                if (_state.value.queue.size > _state.value.currentIndex + 1) {
                    next(autoAdvance = true)
                }
            }
        }
    }

    init {
        PlaybackServiceBridge.setAttachListener { exo ->
            exo.removeListener(playerListener)
            exo.addListener(playerListener)
            pendingTrackAfterConnect?.let { track ->
                pendingTrackAfterConnect = null
                startTrackPlayback(track)
            }
        }
        connectService()
        startPositionTicker()
    }

    private fun connectService() {
        val token = SessionToken(appContext, ComponentName(appContext, VinylPlaybackService::class.java))
        val future = MediaController.Builder(appContext, token).buildAsync()
        future.addListener(
            {
                runCatching {
                    mediaController = future.get()
                }
            },
            ContextCompat.getMainExecutor(appContext)
        )
    }

    private fun activePlayer(): Player? = PlaybackServiceBridge.player ?: mediaController

    fun playTrack(track: Track, newQueue: List<Track>? = null) {
        val queue = when {
            !newQueue.isNullOrEmpty() -> newQueue
            _state.value.queue.any { it.id == track.id } -> _state.value.queue
            else -> listOf(track)
        }
        val idx = queue.indexOfFirst { it.id == track.id }.coerceAtLeast(0)
        _state.update {
            it.copy(
                currentTrack = track,
                queue = queue,
                currentIndex = idx,
                streamInfo = null,
                positionMs = 0L,
                durationMs = track.durationSec * 1000L,
                isLoading = true,
                statusMessage = "Menyiapkan audio..."
            )
        }
        store.addToHistory(track)
        startTrackPlayback(track)
        fetchLyrics(track)

        if (_state.value.radioEnabled && queue.size - idx <= 2) {
            refillRadio(track.id)
        }
    }

    fun playFromQueue(index: Int) {
        val q = _state.value.queue
        if (index !in q.indices) return
        playTrack(q[index], q)
    }

    fun enqueue(track: Track) {
        val current = _state.value.queue.toMutableList()
        if (current.none { it.id == track.id }) {
            current.add(track)
            _state.update { it.copy(queue = current, statusMessage = "Ditambahkan ke antrean") }
        }
    }

    fun togglePlayPause() {
        val p = activePlayer() ?: return
        if (p.isPlaying) p.pause() else p.play()
    }

    fun seekBy(deltaMs: Long) {
        val p = activePlayer() ?: return
        val dur = p.duration.takeIf { it > 0 } ?: _state.value.durationMs
        val target = (p.currentPosition + deltaMs).coerceIn(0L, dur.coerceAtLeast(0L))
        p.seekTo(target)
        _state.update { it.copy(positionMs = target) }
    }

    fun seekTo(positionMs: Long) {
        val p = activePlayer() ?: return
        val dur = p.duration.takeIf { it > 0 } ?: _state.value.durationMs
        val target = positionMs.coerceIn(0L, dur.coerceAtLeast(0L))
        p.seekTo(target)
        _state.update { it.copy(positionMs = target) }
    }

    fun next(autoAdvance: Boolean = false) {
        val st = _state.value
        val nextIdx = st.currentIndex + 1
        if (nextIdx in st.queue.indices) {
            playTrack(st.queue[nextIdx], st.queue)
        } else if (autoAdvance && st.radioEnabled && st.currentTrack != null) {
            refillRadio(st.currentTrack.id, playNextWhenReady = true)
        }
    }

    fun previous() {
        val p = activePlayer()
        if (p != null && p.currentPosition > 4000L) {
            p.seekTo(0L)
            return
        }
        val st = _state.value
        val prevIdx = st.currentIndex - 1
        if (prevIdx in st.queue.indices) {
            playTrack(st.queue[prevIdx], st.queue)
        }
    }

    fun toggleRadio(): Boolean {
        val next = !_state.value.radioEnabled
        store.setRadioEnabled(next)
        _state.update { it.copy(radioEnabled = next) }
        val cur = _state.value.currentTrack
        if (next && cur != null && _state.value.queue.size - _state.value.currentIndex <= 2) {
            refillRadio(cur.id)
        }
        return next
    }

    fun cycleQuality(): AudioQuality {
        val all = AudioQuality.entries
        val next = all[(all.indexOf(_state.value.quality) + 1) % all.size]
        store.setQuality(next)
        _state.update { it.copy(quality = next, statusMessage = "Kualitas: ${next.label}") }
        return next
    }

    fun startRadioNow() {
        val cur = _state.value.currentTrack ?: return
        _state.update { it.copy(statusMessage = "Memuat radio otomatis...") }
        refillRadio(cur.id)
    }

    private fun startTrackPlayback(track: Track) {
        val player = activePlayer()
        if (player == null) {
            pendingTrackAfterConnect = track
            connectService()
            return
        }

        loadTrackJob?.cancel()
        loadTrackJob = scope.launch {
            val quality = _state.value.quality
            var stream: StreamInfo? = null

            if (quality == AudioQuality.FLAC) {
                _state.update { it.copy(statusMessage = "Mencari FLAC lossless...") }
                stream = LosslessClient.findFlacStream(track)
            }
            if (stream == null) {
                _state.update { it.copy(statusMessage = "Menghubungkan audio YouTube...") }
                stream = InnerTubeClient.resolveAudio(track.id, quality)
            }

            if (stream == null) {
                _state.update {
                    it.copy(
                        isLoading = false,
                        isPlaying = false,
                        statusMessage = "Audio tidak tersedia saat ini."
                    )
                }
                return@launch
            }

            _state.update { it.copy(streamInfo = stream, statusMessage = null) }

            val metadata = MediaMetadata.Builder()
                .setTitle(track.title)
                .setArtist(track.artist)
                .setArtworkUri(Uri.parse(track.thumbnailUrl))
                .build()

            val mediaItem = MediaItem.Builder()
                .setMediaId(track.id)
                .setUri(stream.url)
                .setMediaMetadata(metadata)
                .build()

            player.setMediaItem(mediaItem)
            player.prepare()
            player.play()
        }
    }

    private fun fetchLyrics(track: Track) {
        lyricsJob?.cancel()
        _state.update { it.copy(lyrics = null, lyricsLoading = true) }
        lyricsJob = scope.launch {
            val result = LyricsClient.lookup(track)
            if (_state.value.currentTrack?.id == track.id) {
                _state.update { it.copy(lyrics = result, lyricsLoading = false) }
            }
        }
    }

    private fun refillRadio(seedVideoId: String, playNextWhenReady: Boolean = false) {
        if (radioJob?.isActive == true) return
        radioJob = scope.launch {
            val radioTracks = InnerTubeClient.getRadioTracks(seedVideoId, limit = 20)
            if (radioTracks.isEmpty()) return@launch
            val existingIds = _state.value.queue.mapTo(HashSet()) { it.id }
            val additions = radioTracks.filter { existingIds.add(it.id) }
            if (additions.isEmpty()) return@launch

            val updatedQueue = _state.value.queue + additions
            _state.update { it.copy(queue = updatedQueue, statusMessage = null) }
            if (playNextWhenReady) {
                next(autoAdvance = false)
            }
        }
    }

    private fun startPositionTicker() {
        tickerJob?.cancel()
        tickerJob = scope.launch {
            while (isActive) {
                val p = activePlayer()
                if (p != null && (p.isPlaying || p.playbackState == Player.STATE_READY)) {
                    val pos = p.currentPosition.coerceAtLeast(0L)
                    val dur = p.duration.takeIf { it > 0 } ?: _state.value.durationMs
                    if (pos != _state.value.positionMs || dur != _state.value.durationMs) {
                        _state.update { it.copy(positionMs = pos, durationMs = dur) }
                    }
                }
                delay(350L) // hemat CPU TV: update ~3x/detik, cukup mulus untuk lirik sinkron & seekbar
            }
        }
    }
}
