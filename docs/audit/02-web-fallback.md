# P1-2a — Fallback web cepat dan status EQ yang jujur

Tanggal: 5 Desember 2026
Status: selesai dan terverifikasi di server lokal + browser

## 1. Masalah

| # | Masalah | Bukti sebelum perubahan |
|---|---|---|
| 1 | Saat Invidious gagal, klien mencoba empat format audio per lagu sebelum jatuh ke iframe. Setiap lagu berikutnya mengulang proses yang sama. | `js/player.js` `handleAudioError`: `const maxRetries = invidiousEngine ? 4 : 2` |
| 2 | Tidak ada penanda bahwa Invidious sudah gagal, sehingga antrean panjang bisa tertahan beberapa detik per lagu. | Tidak ada flag sesi di `js/youtube.js` |
| 3 | Status Audio Lab menyebut semua sumber lintas-origin sebagai FLAC katalog. | `js/audiolab.js` `statusText()` memakai satu pesan FLAC untuk semua URL non-same-origin |
| 4 | Deskripsi Equalizer hanya menyebut FLAC, bukan sumber lintas-origin dan iframe. | `js/app.js` baris pengaturan Audio Lab |

Pada pengujian 5 Desember 2026, instance `yt.chocolatemoo53.com` mengembalikan HTTP 500 untuk `/latest_version`, sehingga fallback memang sering dipakai.

## 2. Perubahan

| Berkas | Perubahan |
|---|---|
| `js/youtube.js` | Tambah `fallbackToIframe()`: mengubah mesin ke `iframe` untuk sisa sesi dan mengirim event `vinyl:engine-fallback`. Kembali ke Invidious saat halaman dimuat ulang. |
| `js/player.js` | Batas retry Invidious diturunkan dari 4 menjadi 2. Saat keduanya gagal, panggil `fallbackToIframe()`, set `streamSource: "iframe"`, siapkan rute Audio Lab untuk `yt:`, lalu putar lewat pemutar resmi. |
| `js/audiolab.js` | `statusText()` membedakan sumber iframe (`yt:`), sumber lintas-origin, dan sumber same-origin. |
| `js/app.js` | Toast sekali saat fallback: "Beralih ke pemutar YouTube resmi untuk sesi ini. EQ tidak aktif untuk sumber ini." Deskripsi Equalizer diperbarui. |
| `js/i18n.js` | Terjemahan Inggris untuk pesan fallback dan tiga status Audio Lab baru. |
| `test/youtube-parse.test.js` | Test `fallbackToIframe` memastikan mesin berubah ke iframe dan URL berikutnya menjadi `yt:<id>`. |

## 3. Perilaku setelah perubahan

- **Invidious normal**: lagu diputar seperti biasa; EQ aktif karena audio same-origin hanya pada desktop/proxy. Di web, audio Invidious tetap lintas-origin sehingga status EQ jujur menyebut tidak diproses.
- **Invidious gagal**: dua format dicoba (±1,7 detik), lalu lagu yang sama diputar lewat iframe resmi. Pengguna melihat toast penjelasan, bukan lagu ter-skip.
- **Lagu berikutnya**: langsung memakai iframe; tidak mengulang retry Invidious.
- **Muat ulang halaman**: health check baru menentukan mesin lagi (Invidious bila tersedia).
- **EQ**: status di Pengaturan menyebut dengan jelas apakah lagu saat ini diproses, lintas-origin, atau iframe.

## 4. Verifikasi

### Otomatis

```text
npm test
# 20 tests, 20 pass, 0 fail

node --check js/youtube.js js/player.js js/audiolab.js js/app.js js/i18n.js
# semua lulus
```

### Browser (server lokal, port 41731)

1. Putar "Daft Punk — Get Lucky" lewat proxy lokal.
   - `engine: "proxy"`, `isPlaying: true`, `currentTime` berjalan, tidak ada error konsol.
2. Kirim event `vinyl:engine-fallback` dari konsol.
   - Toast muncul: "Beralih ke pemutar YouTube resmi untuk sesi ini. EQ tidak aktif untuk sumber ini."
3. Simulasi Invidious gagal dengan memaksa `audioStreamUrl` ke domain tidak valid dan `getStreamEngine()` ke `invidious`.
   - Setelah dua retry, `engine` berubah menjadi `iframe`.
   - `streamSource` menjadi `iframe`.
   - Lagu tetap di posisi yang sama; tidak ada auto-skip.
   - Error akhir menampilkan tombol **Try again** dan **Skip**.
4. Buka `/settings/audiolab`.
   - Deskripsi EQ yang tampil: "Ten-band frequency correction (31 Hz - 16 kHz) ... cross-origin sources and the YouTube iframe player play straight through without processing."
   - Dengan EQ aktif dan graf siap, `AM.AudioLab.statusText()` untuk `yt:` mengembalikan pesan iframe yang baru.

## 5. Risiko residual

- Web/Vercel masih bergantung pada Invidious publik. Jika instance bermasalah, lagu tetap bisa diputar lewat iframe, tetapi ada iklan dan EQ tidak aktif.
- Proxy audio same-origin untuk web (agar EQ aktif tanpa iframe) belum dikerjakan; ini membutuhkan instance Invidious yang stabil dan keputusan soal bandwidth Vercel.
- Belum ada E2E otomatis di CI; verifikasi di atas masih manual.

## 6. Langkah berikutnya

1. P1-3: `playCount` untuk trek online, halaman Most Played, export/backup data.
2. Evaluasi ulang proxy Invidious same-origin saat ada instance yang stabil.
3. Tambahkan `npm test` ke CI sebagai gate sebelum build/release.
