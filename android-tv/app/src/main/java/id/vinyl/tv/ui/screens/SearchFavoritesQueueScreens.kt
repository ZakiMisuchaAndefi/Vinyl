package id.vinyl.tv.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Mic
import androidx.compose.material.icons.rounded.Radio
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import id.vinyl.tv.model.Track
import id.vinyl.tv.ui.components.TvExpressiveIconButton
import id.vinyl.tv.ui.components.TvPillButton
import id.vinyl.tv.ui.components.TvTrackRow
import id.vinyl.tv.ui.theme.VinylColors

@Composable
fun SearchScreen(
    query: String,
    onQueryChange: (String) -> Unit,
    onSearchSubmit: () -> Unit,
    onVoiceSearch: () -> Unit,
    isLoading: Boolean,
    results: List<Track>,
    hasSearched: Boolean,
    activeTrackId: String?,
    isPlaying: Boolean,
    onTrackClick: (Track) -> Unit
) {
    val focusManager = LocalFocusManager.current

    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(start = 24.dp, end = 24.dp, top = 18.dp, bottom = 12.dp)
    ) {
        Text(
            text = "Cari",
            style = MaterialTheme.typography.headlineMedium,
            color = VinylColors.OnSurface
        )
        Spacer(Modifier.height(12.dp))

        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Box(
                modifier = Modifier
                    .weight(1f)
                    .height(46.dp)
                    .clip(CircleShape)
                    .background(VinylColors.SurfaceHigh)
                    .border(1.dp, VinylColors.DeniaRose.copy(alpha = 0.25f), CircleShape)
                    .padding(horizontal = 18.dp),
                contentAlignment = Alignment.CenterStart
            ) {
                if (query.isEmpty()) {
                    Text(
                        text = "Ketik judul lagu atau nama artis…",
                        color = VinylColors.TextMuted,
                        fontSize = 14.sp
                    )
                }
                BasicTextField(
                    value = query,
                    onValueChange = onQueryChange,
                    singleLine = true,
                    textStyle = TextStyle(color = VinylColors.OnSurface, fontSize = 14.sp),
                    cursorBrush = SolidColor(VinylColors.DeniaRose),
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                    keyboardActions = KeyboardActions(onSearch = { onSearchSubmit() }),
                    modifier = Modifier
                        .fillMaxWidth()
                        .onPreviewKeyEvent { ev ->
                            if (ev.type == KeyEventType.KeyDown) {
                                when (ev.key) {
                                    Key.DirectionDown -> {
                                        focusManager.moveFocus(FocusDirection.Down)
                                        true
                                    }
                                    Key.Enter, Key.NumPadEnter -> {
                                        onSearchSubmit()
                                        true
                                    }
                                    else -> false
                                }
                            } else false
                        }
                )
            }

            Spacer(Modifier.width(10.dp))
            TvPillButton(
                text = "Cari",
                icon = Icons.Rounded.Search,
                onClick = onSearchSubmit
            )
            Spacer(Modifier.width(8.dp))
            TvExpressiveIconButton(
                icon = Icons.Rounded.Mic,
                contentDescription = "Pencarian suara",
                onClick = onVoiceSearch,
                size = 46.dp
            )
        }

        Spacer(Modifier.height(12.dp))

        when {
            isLoading -> {
                Text("Mencari lagu…", color = VinylColors.DeniaRose, fontSize = 14.sp)
            }
            results.isEmpty() -> {
                Text(
                    text = if (hasSearched) "Tidak ada hasil untuk \"$query\"." else "Masukkan kata kunci atau tekan ikon Mikrofon untuk pencarian suara.",
                    color = VinylColors.TextMuted,
                    fontSize = 14.sp
                )
            }
            else -> {
                LazyColumn(
                    contentPadding = PaddingValues(vertical = 4.dp, horizontal = 2.dp),
                    verticalArrangement = Arrangement.spacedBy(7.dp)
                ) {
                    itemsIndexed(results, key = { _, t -> t.id }) { _, track ->
                        TvTrackRow(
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
}

@Composable
fun HistoryScreen(
    history: List<Track>,
    activeTrackId: String?,
    isPlaying: Boolean,
    onTrackClick: (Track) -> Unit
) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(start = 24.dp, end = 24.dp, top = 18.dp, bottom = 12.dp)
    ) {
        Text(
            text = "Riwayat Putar",
            style = MaterialTheme.typography.headlineMedium,
            color = VinylColors.OnSurface
        )
        Spacer(Modifier.height(12.dp))

        if (history.isEmpty()) {
            Text(
                text = "Belum ada lagu yang pernah diputar.",
                color = VinylColors.TextMuted,
                fontSize = 14.sp
            )
        } else {
            LazyColumn(
                contentPadding = PaddingValues(vertical = 4.dp, horizontal = 2.dp),
                verticalArrangement = Arrangement.spacedBy(7.dp)
            ) {
                itemsIndexed(history, key = { idx, t -> "${t.id}_$idx" }) { _, track ->
                    TvTrackRow(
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
fun FavoritesScreen(
    favorites: List<Track>,
    activeTrackId: String?,
    isPlaying: Boolean,
    onTrackClick: (Track) -> Unit
) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(start = 24.dp, end = 24.dp, top = 18.dp, bottom = 12.dp)
    ) {
        Text(
            text = "Favorit",
            style = MaterialTheme.typography.headlineMedium,
            color = VinylColors.OnSurface
        )
        Spacer(Modifier.height(12.dp))

        if (favorites.isEmpty()) {
            Text(
                text = "Belum ada lagu favorit. Tekan ikon hati di layar Diputar untuk menyimpan.",
                color = VinylColors.TextMuted,
                fontSize = 14.sp
            )
        } else {
            LazyColumn(
                contentPadding = PaddingValues(vertical = 4.dp, horizontal = 2.dp),
                verticalArrangement = Arrangement.spacedBy(7.dp)
            ) {
                itemsIndexed(favorites, key = { _, t -> t.id }) { _, track ->
                    TvTrackRow(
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
fun QueueScreen(
    queue: List<Track>,
    activeTrackId: String?,
    isPlaying: Boolean,
    onQueueItemClick: (Int) -> Unit,
    onStartRadio: () -> Unit
) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(start = 24.dp, end = 24.dp, top = 18.dp, bottom = 12.dp)
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                text = "Antrean & Radio",
                style = MaterialTheme.typography.headlineMedium,
                color = VinylColors.OnSurface,
                modifier = Modifier.weight(1f)
            )
            TvPillButton(
                text = "Isi Radio Otomatis",
                icon = Icons.Rounded.Radio,
                onClick = onStartRadio
            )
        }
        Spacer(Modifier.height(12.dp))

        if (queue.isEmpty()) {
            Text(
                text = "Antrean masih kosong. Putar lagu untuk memulai.",
                color = VinylColors.TextMuted,
                fontSize = 14.sp
            )
        } else {
            LazyColumn(
                contentPadding = PaddingValues(vertical = 4.dp, horizontal = 2.dp),
                verticalArrangement = Arrangement.spacedBy(7.dp)
            ) {
                itemsIndexed(queue, key = { idx, t -> "${t.id}_$idx" }) { index, track ->
                    TvTrackRow(
                        track = track,
                        isActive = track.id == activeTrackId,
                        isPlaying = isPlaying,
                        onClick = { onQueueItemClick(index) }
                    )
                }
            }
        }
    }
}
