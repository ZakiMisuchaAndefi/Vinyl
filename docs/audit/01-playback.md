# P1-1 — Keandalan pemutaran (tidak ada lagu yang tiba-tiba ter-skip)

Tanggal: 4 Desember 2026
Status: implementasi pertama selesai, terverifikasi di server lokal + browser

## 1. Masalah yang diperbaiki

| # | Masalah | Bukti sebelum perubahan |
|---|---|---|
| 1 | Lagu YouTube yang gagal diputar otomatis dilewati setelah 700 ms | `js/app.js` handler `P.on("error")` memanggil `P.next(false, true)` lewat `youtubeSkipTimer` |
| 2 | Lagu yang tidak ditemukan dibuang diam-diam dari antrean lalu rekursi ke lagu berikutnya | `js/player.js` `loadCurrent`: `state.queue.splice(state.cursor, 1)` lalu `loadCurrent(...)` |
| 3 | Kandidat video cadangan tidak dicoba saat pemuatan awal | `loadCurrent` memakai `AM.Youtube.audioStreamUrl(sourceId)` langsung; `resolveYoutubeAudio` tidak dipakai |
| 4 | Desktop memakai Invidious publik, bukan resolver lokal | `api/health.js` selalu mengembalikan `engine: "invidious"` atau `"iframe"` |
| 5 | Regex pemisah judul berisi karakter rusak `U+00F9` dan `U+FFFD` | `js/youtube.js:264` |
| 6 | Precache service worker tidak lengkap | `sw.js` `SHELL` tanpa `js/i18n.js` dan `js/vendor/pinyin-pro.js` |

## 2. Perubahan

| Berkas | Perubahan |
|---|---|
| `js/player.js` | Tambah `state.playError`; `retryCurrent()`; reset penanda gagal per lagu; coba seluruh kandidat saat pemuatan awal; jangan `splice` lagu yang hilang; emit error yang bisa dicoba ulang; tombol putar otomatis memanggil retry setelah gagal total. |
| `js/app.js` | Hapus auto-skip `youtubeSkipTimer`/`youtubeFailedIds`. Error sekarang menampilkan toast dengan aksi **Coba lagi** dan **Lewati**; lagu tetap di posisinya sampai pengguna memilih. |
| `js/ui.js` | `toast()` mendukung beberapa aksi (`opts.actions`) tanpa memutus `opts.action` lama. |
| `api/health.js` | Di Vercel tetap `invidious`/`iframe`; di desktop/server lokal mengembalikan `engine: "proxy"` dan `canProcessAudio: true`. |
| `js/youtube.js` | Perbaiki regex pemisah judul menjadi `[-–—:]`. |
| `js/i18n.js` | Tambah terjemahan pesan lagu hilang dan pesan gagal putar dari internet. |
| `sw.js` | Tambah `js/i18n.js` dan `js/vendor/pinyin-pro.js` ke `SHELL`; naikkan versi cache ke `vinyl-v4`. |
| `package.json` | Tambah script `test` (`node --test`). |
| `test/*.test.js` | Test unit untuk `api/_lib.js`, `api/_lossless.js`, dan parsing judul `js/youtube.js`. |

## 3. Perilaku setelah perubahan

- **Gagal putar**: lagu tetap menjadi lagu aktif. Toast menampilkan **Coba lagi** dan **Lewati**. Tidak ada perpindahan otomatis.
- **Coba lagi**: semua penanda gagal dibersihkan, URL di-resolve ulang dengan `force`, lalu seluruh kandidat dicoba lagi.
- **Lewati**: hanya berjalan jika pengguna menekan tombol; antrean tidak berubah sendiri.
- **Lagu hilang dari perpustakaan**: pemutaran berhenti dengan pesan yang jelas; lagu tidak dihapus dari antrean tanpa persetujuan.
- **Desktop**: audio memakai `/api/stream` (same-origin), sehingga EQ/Web Audio bisa bekerja dan pemutaran tidak bergantung pada instance Invidious publik.
- **Web/Vercel**: tetap memakai Invidious lalu iframe; belum ada proxy audio same-origin untuk EQ.

## 4. Verifikasi

### Otomatis

```powershell
npm test
# 19 tests, 19 pass, 0 fail

node --check <semua js>
# 43 berkas, 0 gagal
```

### Browser (server lokal, mesin pengembangan)

1. Buka `http://127.0.0.1:41731/`, cari "Daft Punk Get Lucky".
2. Putar hasil pertama.
3. Hasil yang diamati:
   - `AM.Youtube.getStreamEngine()` → `proxy`
   - `audio.src` → `/api/stream?id=4D7u5KF7SP8&quality=high`
   - `AM.Player.getState().isPlaying` → `true`
   - `currentTime` berjalan, tidak ada error konsol
4. `retryCurrent()` saat lagu berjalan → lagu dimuat ulang dan tetap berbunyi.

### Proxy byte-range

```text
GET /api/stream?id=4D7u5KF7SP8&quality=high
Range: bytes=0-1023
→ 206, content-range: bytes 0-1023/6214234

Range: bytes=6213000-6214233
→ 206, content-length: 1234, content-range: bytes 6213000-6214233/6214234
```

Artinya potongan awal dan akhir berkas bisa diambil; tidak ada 403 di tengah stream.

### Simulasi lagu gagal

Lagu dengan ID video tidak valid dimasukkan ke antrean:

- `currentId` tetap lagu yang gagal (tidak pindah).
- `playError.code` → `audio-unavailable`.
- Toast berisi **Try again** dan **Skip**.
- **Try again** → tetap di lagu yang sama, mencoba ulang.
- **Skip** → pindah ke lagu berikutnya dan lagu berikutnya berbunyi.

## 5. Risiko residual

- Web/Vercel masih bergantung pada instance Invidious publik; jika instance mati, lagu web bisa gagal dan sekarang berhenti dengan tombol coba lagi, bukan ter-skip.
- EQ untuk iframe dan Invidious lintas-origin belum aktif; ini pekerjaan P1-2.
- Belum ada E2E otomatis di CI; verifikasi browser di atas masih manual.
- Kepatuhan ToS/legal sumber audio belum diselesaikan (lihat `00-audit.md` Lampiran C).

## 6. Langkah berikutnya

1. P1-2: pipeline audio same-origin untuk web (proxy Invidious) + UI status EQ.
2. P1-3: `playCount` untuk trek online, halaman Most Played, export/backup data.
3. CI: jalankan `npm test` sebagai gate sebelum build/release.

## 7. Pembaruan 5 Desember 2026 — status error media lokal/online

`handleAudioError()` sebelumnya hanya mengisi `state.playError` untuk lagu non-YouTube, tanpa mematikan `isPlaying`, membersihkan `src`, atau menandai `track.audioFailed`. Akibatnya UI bisa tetap terlihat "sedang diputar" dan event error yang berulang bisa menumpuk.

Sekarang jalur tersebut:

- mengosongkan `state.pendingPlay` dan `state.isPlaying`;
- membersihkan `audio.src` lalu memanggil `audio.load()`;
- menandai `track.audioFailed = true` agar event error berikutnya diabaikan sampai `retryCurrent()`/`loadCurrent()` mereset penanda;
- tetap mengirim `error` dan `statechange` supaya toast **Coba lagi** muncul.

Verifikasi: `node --check js/player.js` dan `npm test` (40 lulus). Perilaku ini belum ditambah test otomatis karena `js/player.js` membutuhkan elemen audio dan Web Audio; verifikasi manual tetap disarankan saat menguji file lokal yang rusak.

## 8. Pembaruan 5 Desember 2026 — event `ended`/`error` dari sumber lama

Saat berganti lagu, event `ended` atau `error` dari elemen/pemutar lama bisa datang terlambat. Tanpa penjaga, event itu bisa memajukan antrean sekali lagi (lagu baru ter-skip) atau menandai lagu baru sebagai gagal.

Perubahan:

| Berkas | Perubahan |
|---|---|
| `js/player.js` | `handleEnded()` mengabaikan event bila tidak ada lagu aktif, bila `loadedTrackId` belum sama dengan `currentId`, atau bila elemen audio aktif belum benar-benar `ended`. `handleAudioError()` mengabaikan error dari elemen audio lama yang tidak memiliki `error` aktif. |
| `js/media.js` | Tambah `videoStarted`. Event `ENDED` hanya diteruskan setelah video saat ini pernah `PLAYING`; event ganda diabaikan. `handlePlayerError()` hanya berlaku di mode YouTube dan mengabaikan error untuk `video_id` yang berbeda. |
| `test/media-guard.test.js` | Tiga test: ENDED lama/ganda diabaikan, error pemutar di mode audio diabaikan, error untuk video lain diabaikan. |

Verifikasi: `npm test` → **43 test lulus**. `npm run smoke:playback` dan `npm run smoke:desktop` tetap menjadi verifikasi runtime manual.

## 9. Pembaruan 5 Desember 2026 — watchdog kebuntuan (stall)

Bila koneksi terputus di tengah lagu, elemen audio bisa berhenti di posisi yang sama tanpa memicu `error`. Sebelumnya tidak ada yang mendeteksi kondisi ini, sehingga lagu tampak "diputar" tetapi diam selamanya.

Perubahan:

| Berkas | Perubahan |
|---|---|
| `js/player.js` | Watchdog interval 5 detik: bila posisi tidak maju > 0,25 detik selama 4 kali berturut-turut (~20 detik) saat `isPlaying` dan elemen tidak paused, sumber yang sama dimuat ulang di posisi terakhir. Tidak pernah memanggil `next()`, jadi lagu tidak ter-skip. Setelah 2 percobaan reload gagal, watchdog berhenti dan memunculkan toast **Coba lagi/Lewati** (tidak skip otomatis). |
| `js/media.js` | Getter `paused` untuk mode audio (membaca `element.paused`) dan mode YouTube (membandingkan status pemutar). |
| `test/media-guard.test.js` | Test getter `paused` untuk kedua mode. |

Catatan perilaku:

- Watchdog dilewati saat lagu masih dimuat (`loadedTrackId !== currentId`), saat seek, dan saat mode YouTube iframe (pemutar resmi punya buffer sendiri).
- `stallRetries` direset setiap lagu baru dimuat dan setiap `retryCurrent()`, sehingga tidak ada loop reload lintas lagu.
- Posisi disimpan di `state.pendingSeek` sebelum reload, lalu diterapkan pada `loadedmetadata`; pengguna kembali ke titik yang sama, bukan ke awal lagu.
- `js/app.js` menampilkan pesan khusus untuk `error.code === "stalled"` agar pengguna tahu penyebabnya, tetap dengan tombol **Coba lagi/Lewati**.

Verifikasi: `node --check js/player.js`, `node --check js/media.js`, `npm test` → **50 test lulus**, dan `npm run smoke:playback` tetap memutar audio normal (`playError: null`). Watchdog itu sendiri baru aktif setelah ~20 detik tanpa kemajuan, jadi tidak tersentuh oleh smoke test berdurasi singkat; verifikasi kebuntuan nyata masih manual (putuskan jaringan saat lagu berjalan).
