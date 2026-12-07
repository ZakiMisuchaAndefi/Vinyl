# Phase 1 — Kontrak inti lintas provider

Tanggal: 8 Desember 2026
Status: selesai (langkah pertama Phase 1)

## 1. Masalah

Sebelum langkah ini, bentuk data musik tersebar di beberapa modul:

- `js/library.js` menormalkan lagu lokal dan entri riwayat dengan caranya sendiri
  (`hydrateTrack`, `hydrateHistory`, `historySnapshot`).
- `js/online.js` menormalkan lagu online dengan `plainTrack` dan mendeteksi id
  online lewat regex yang ditulis ulang.
- `js/player.js` memakai kode error pemutaran sebagai string bebas
  (`track-missing`, `file-missing`, `audio-unavailable`, `stalled`, dst).
- Tidak ada satu daftar resmi provider dan prefiks id-nya. Saat menambah
  provider baru, tiap modul harus diubah sendiri dan rawan berbeda perilaku.

Phase 1 di `PLAN.md` meminta kontrak `Track`, `SourceRef`, `Playlist`,
`PlayEvent`, antarmuka provider, model error, dan aturan play count sebelum
modul/provider baru ditambahkan.

## 2. Perubahan

| Berkas | Perubahan |
|---|---|
| `js/contracts.js` | Modul baru `AM.Contracts` tanpa DOM dan tanpa API Electron. |
| `js/online.js` | `isOnlineId` memakai `AM.Contracts.isOnlineId` bila tersedia; regex lama dipertahankan sebagai fallback agar modul tetap bisa diuji sendiri. |
| `index.html` | Memuat `js/contracts.js` setelah `playback-policy.js`. |
| `sw.js` | Menambahkan berkas ke precache; versi cache dinaikkan ke `vinyl-v11`. |
| `test/contracts.test.js` | 13 unit test untuk seluruh kontrak. |

## 3. Isi kontrak

### Provider

`AM.Contracts.PROVIDERS` adalah daftar beku berisi `local`, `youtube`,
`itunes`, dan `audius`. Setiap entri menyimpan `id`, `label`, `online`, dan
`prefix` id. `providerInfo(name)` selalu mengembalikan entri yang valid
(fallback ke `local`), dan `providerOf(trackOrId)` menentukan provider dari
field `provider`, prefiks id, atau status `online` — dalam urutan itu.

`isOnlineId(id)` kini menjadi satu-satunya definisi prefiks online. Id lokal
(`trk_...`) dan id kosong selalu dianggap bukan online.

### Track dan SourceRef

`sourceRef(track)` mengembalikan:

```js
{
  provider, online, id, sourceId, audioId, externalUrl, candidates
}
```

- `sourceId` diambil dari `sourceId`, lalu `audioVideoId`, lalu prefiks id.
- `candidates` dibatasi 6 id unik; kandidat tidak mengganti identitas lagu.
- `externalUrl` hanya diterima bila memakai `http`/`https`.

`normalizeTrack(track)` mempertahankan field lain (mis. `liked`, `genre`,
`coverId`) tetapi menormalkan:

| Field | Aturan |
|---|---|
| `id` | Wajib; track tanpa id mengembalikan `null`. |
| `online` | Boolean eksplisit, atau mengikuti provider. |
| `provider`, `providerLabel` | Dari registry; label fallback ke nama provider. |
| `title`, `artist` | Default lagu online memakai label provider; lagu lokal memakai `"Lagu tanpa judul"` / `"Artis tidak dikenal"`. |
| `duration` | Bulat, tidak negatif. |
| `playCount` | Bulat ke bawah, tidak negatif. |
| `lastPlayedAt` | Milidetik, tidak negatif. |

### Playlist

`normalizePlaylist(playlist)` mewajibkan `id`, membuang id lagu kosong dan
ganda, memberi nama default, serta mengisi `createdAt`/`updatedAt` bila tidak
valid. Urutan lagu dipertahankan.

### PlayEvent

`normalizePlayEvent(entry, now)` menghasilkan snapshot riwayat yang
self-contained: `trackId`, `playedAt`, provider, judul, artis, album, durasi,
artwork, URL sumber, dan kandidat. Snapshot ini tetap terbaca walau lagu sudah
dihapus dari perpustakaan. `playedAt` memakai `now` bila entri tidak punya
waktu valid.

### Antarmuka provider

`validateProvider(provider)` memeriksa metode wajib `search`, `getTrack`, dan
`getAvailability`, serta memvalidasi `resolvePlayback` (opsional) dan tipe
`id`/`label`. Hasilnya `{ valid, missing, invalid }`. Kontrak ini belum
menjalankan provider apa pun; ia menjadi syarat minimum saat modul sumber
dibangun di Phase 2.

### Model error

`AM.Contracts.ERROR_CODES` mendaftar kode yang sudah dipakai pemutar:

`track-missing`, `file-missing`, `audio-unavailable`, `load-failed`,
`media-error`, `stalled`, `network`, `provider-unavailable`, `invalid-track`.

`createError(code, message, options)` membuat `Error` dengan `code` dan
`retryable`. `track-missing`, `file-missing`, dan `invalid-track` tidak
retryable; kode lain retryable kecuali ditimpa lewat `options.retryable`.

### Aturan play count

`shouldCountPlay(position, ended)` hanya mendelegasikan ke
`AM.PlaybackPolicy.shouldCountPlay`. Tidak ada ambang kedua di modul ini,
sehingga P5 tetap menjadi satu-satunya sumber aturan 30 detik / lagu pendek.

## 4. Batasan

- Kontrak ini belum menggantikan `hydrateTrack`/`plainTrack`/`hydrateHistory`
  yang sudah berjalan. Penggantian dilakukan bertahap agar tidak mengubah
  bentuk data tersimpan tanpa migrasi.
- `normalizeTrack`, `normalizePlaylist`, `normalizePlayEvent`, dan
  `validateProvider` saat ini dipakai oleh test dan menjadi acuan modul
  berikutnya; baru `isOnlineId` yang sudah dipakai jalur aplikasi.
- Tidak ada dependency baru, tidak ada permintaan jaringan, dan tidak ada
  perubahan audio/storage/runtime/packaging.

## 5. Verifikasi

```powershell
node --check js/contracts.js
node --test test/contracts.test.js
node --test test/contracts.test.js test/online-plays.test.js test/playback-policy.test.js test/sw-shell.test.js
npm test
Get-ChildItem js,api,electron -Recurse -File -Filter *.js | ForEach-Object { node --check $_.FullName }
```

Hasil:

- 13 test kontrak lulus; 29 test gabungan (kontrak, statistik online, aturan
  putar, precache) lulus.
- `node --check` 43 berkas JavaScript: 0 gagal.
- `npm test` **121 lulus**, 0 gagal.
- `npm run test:e2e` **3 lulus** (backup/restore dua mode dan aktivitas
  mendengarkan).

## 6. Langkah berikutnya

1. Pakai `normalizeTrack` di jalur impor/online setelah ada test migrasi data
   tersimpan (jangan mengganti bentuk data tanpa rencana rollback).
2. Bangun validator manifest dan lifecycle modul (Phase 2) di atas
   `validateProvider`.
3. Tambah test provider baru terhadap kontrak ini sebelum provider diaktifkan.
