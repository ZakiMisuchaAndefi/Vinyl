# P1-3a — Statistik putar lagu online yang persisten

Tanggal: 5 Desember 2026
Status: selesai dan terverifikasi di server lokal + browser

## 1. Masalah

| # | Masalah | Bukti sebelum perubahan |
|---|---|---|
| 1 | Lagu online tidak pernah menambah `playCount`. | `js/player.js` event `play` hanya memanggil `AM.Library.markPlayed()` untuk lagu non-online; lagu YouTube dilewati. |
| 2 | Jumlah putar lagu lokal disimpan di IndexedDB, tetapi lagu online tidak punya tempat penyimpanan. | `js/library.js` `markPlayed()` hanya mencari track di `state.trackById` (koleksi lokal). |
| 3 | Most Played hanya membaca lagu lokal. | `js/app.js` `idsFromQueue("top")` memakai `L.tracksByAdded()` saja. |
| 4 | Setelah halaman dimuat ulang, metadata lagu online hilang dari memori sehingga statistik tidak bisa ditampilkan atau diputar kembali. | `js/online.js` sebelumnya hanya menyimpan lagu suka di localStorage. |

## 2. Perubahan

| Berkas | Perubahan |
|---|---|
| `js/online.js` | Tambah `PLAYS_KEY` (`musik.online.plays.v1`), `playMap`, `loadPlays()`, `persistPlays()`, `markPlayed()`, `getPlayCount()`, `topTracks()`, dan `topTrackIds()`. Data lagu ikut disimpan supaya bisa diputar kembali. Batas 1000 lagu; entri terlama dibuang lebih dulu. |
| `js/player.js` | Event `play` sekarang menaikkan statistik yang sesuai: `AM.Online.markPlayed()` untuk lagu online, `AM.Library.markPlayed()` untuk lagu lokal. `markedId` tetap mencegah hitungan ganda dalam satu pemutaran. |
| `js/app.js` | Queue `top` menggabungkan lagu lokal dan online, mengurutkan berdasarkan jumlah putar lalu waktu putar terakhir, dan membuang ID ganda. |
| `test/online-plays.test.js` | Enam test untuk penambahan hitungan, penolakan ID lokal/kosong, urutan Most Played, persistensi setelah modul dimuat ulang, data rusak, dan entri tidak valid. |

Format penyimpanan:

```json
{
  "version": 1,
  "tracks": [
    {
      "id": "youtube:4D7u5KF7SP8",
      "title": "Get Lucky (feat. Pharrell Williams and Nile Rodgers)",
      "artist": "Daft Punk",
      "album": "YouTube",
      "duration": 370,
      "playCount": 1,
      "lastPlayedAt": 1796433815778
    }
  ]
}
```

## 3. Perilaku setelah perubahan

- Setiap lagu online yang benar-benar mulai berbunyi menambah `playCount` satu kali.
- Hitungan bertahan setelah halaman dimuat ulang, baik untuk pemutar audio langsung maupun iframe YouTube.
- Lagu yang pernah diputar tetap tersedia di `AM.Online.getTrack()` setelah refresh, sehingga Most Played bisa memutarnya lagi.
- Most Played menggabungkan lagu lokal dan online; lagu dengan jumlah putar sama diurutkan berdasarkan yang terakhir diputar.
- Lagu lokal tetap memakai IndexedDB seperti sebelumnya; tidak ada migrasi data yang dibutuhkan.

## 4. Verifikasi

### Otomatis

```text
npm test
# 26 tests, 26 pass, 0 fail

node --check js/online.js js/player.js js/app.js test/online-plays.test.js
# semua lulus
```

### Browser (server lokal, port 41731)

1. Hapus `musik.online.plays.v1`, lalu putar "Daft Punk — Get Lucky" dari hasil pencarian.
   - `AM.Player.getState().isPlaying === true`.
   - `AM.Online.getPlayCount("youtube:4D7u5KF7SP8") === 1`.
   - `localStorage["musik.online.plays.v1"]` berisi satu track dengan `playCount: 1`.
2. Muat ulang halaman.
   - `AM.Online.getPlayCount(...)` masih `1`.
   - `AM.Online.getTrack(...)` mengembalikan judul dan metadata yang sama.
   - `AM.Online.topTracks(1)` mengembalikan lagu tersebut.
3. Konsol browser tidak menampilkan error setelah pemutaran dan refresh.

## 5. Risiko residual

- Belum ada halaman Most Played yang menampilkan data ini; queue `top` sudah siap tetapi belum punya tombol atau rute.
- Statistik online disimpan di localStorage, bukan IndexedDB, sehingga dibatasi kuota localStorage dan tidak ikut backup perpustakaan (akan masuk P1-3c).
- Belum ada tombol untuk menghapus statistik putar.

## 6. Langkah berikutnya

1. P1-3b: halaman Most Played yang memakai queue `top`, lengkap dengan navigasi dan keadaan kosong.
2. P1-3c: export/backup JSON untuk perpustakaan dan statistik, beserta alur impor.
3. Tambahkan `npm test` ke CI sebagai gate sebelum build/release.
