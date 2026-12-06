# P5 — Ambang hitungan putar yang konsisten

Tanggal: 6 Desember 2026
Status: selesai

## 1. Masalah

Sebelumnya `markPlayed` dipanggil begitu elemen audio memicu event `play`.
Akibatnya lagu yang hanya diputar beberapa detik lalu di-skip tetap menambah
`playCount` dan menggelembungkan halaman **Sering Diputar**. Riwayat sudah
memakai ambang 30 detik, jadi statistik putar dan riwayat tidak konsisten.

## 2. Perubahan

| Berkas | Perubahan |
|---|---|
| `js/playback-policy.js` | Modul murni `AM.PlaybackPolicy.shouldCountPlay(position, ended)` dan konstanta `COUNT_AFTER_SECONDS = 30`. Tanpa DOM agar bisa diuji. |
| `js/player.js` | `maybeMarkPlayed()` menyimpan `playCount` setelah ambang tercapai, bukan pada event `play`. Dipanggil dari `timeupdate` (≥ 30 detik) dan dari `ended` untuk lagu < 30 detik. `markedId` tetap mencegah hitung ganda per pemuatan. |
| `index.html` | Memuat `playback-policy.js` setelah `utils.js`. |
| `sw.js` | Menambahkan berkas ke precache dan menaikkan versi cache ke `vinyl-v8`. |
| `test/playback-policy.test.js` | 4 test: skip < 30 detik, ambang 30 detik, lagu pendek saat selesai, posisi tidak valid. |

## 3. Perilaku baru

```text
shouldCountPlay(position, ended):
  ended                 -> true   (lagu selesai, termasuk lagu pendek)
  position >= 30 detik  -> true
  selain itu            -> false
```

- Lagu 3 menit yang diputar penuh dihitung **satu kali**.
- Lagu yang di-skip setelah 5 detik **tidak** dihitung.
- Lagu 15 detik yang selesai dihitung saat `ended`.
- Memutar ulang lagu yang sama di sesi berikutnya tetap dihitung karena
  `markedId` direset saat lagu dimuat.

## 4. Verifikasi

```powershell
node --test test/playback-policy.test.js
npm test
```

Hasil: 4 test kebijakan lulus; total `npm test` **75 lulus**.
