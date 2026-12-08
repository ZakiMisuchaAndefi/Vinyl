# Audit P0 — Vinyl

- **Tanggal audit:** 4 Desember 2026
- **Commit kode yang diaudit:** `3222774` (`chore: segarkan indeks kontributor`); `PLAN.md` ditambahkan di commit `da09764`
- **Branch:** `main`
- **Lingkup:** P0 — audit read-only repository, tanpa perubahan kode aplikasi
- **Dokumen produk:** `PLAN.md` v0.2 (4 Desember 2026) di root repo, commit `da09764`
- **Keluaran:** dokumen ini (`docs/audit/00-audit.md`)
- **Metode:** pembacaan statis kode, konfigurasi, workflow, dan artefak build; pemeriksaan sintaks; pengukuran ukuran berkas. Aplikasi Electron dan pemutaran audio **tidak dijalankan** pada audit ini.

> Klaim yang bergantung pada perilaku runtime (mis. pemutaran benar-benar berbunyi, EQ benar-benar terdengar) ditandai sebagai **inferensi dari kode**, bukan hasil uji runtime.

---

## Ringkasan eksekutif

Audit menemukan bahwa fondasi desktop sudah cukup aman untuk ukuran aplikasi ini: `nodeIntegration` mati, `contextIsolation` dan `sandbox` aktif, navigasi dibatasi ke origin server lokal, dan tautan luar hanya dibuka untuk `http`/`https`. Namun ada beberapa celah yang perlu ditutup sebelum fitur P1+ ditambah:

1. **Tidak ada CSP yang ditegakkan** di halaman aplikasi; `vercel.json` hanya memasang CSP `Report-Only` yang justru tidak kompatibel dengan YouTube IFrame API bila diaktifkan.
2. **Server statis lokal ikut menyajikan seluruh root repo saat `npm start`**, termasuk `.git/` dan `node_modules/`, karena root diambil dari `path.join(__dirname, "..")`.
3. **EQ/kompresor/mono tidak berlaku untuk mesin YouTube IFrame** karena Web Audio hanya bisa menempel ke elemen `<audio>`.
4. **`api/health.js` tidak pernah memilih engine `proxy`**, sehingga desktop/local server default ke Invidious atau iframe; `proxy` hanya aktif lewat `?engine=proxy` atau `server.ps1`.
5. **Statistik putar tidak lengkap**: `playCount` hanya naik untuk trek lokal, dan `type: "top"` ada di kode tetapi tidak punya UI.
6. **Tidak ada test suite**: CI hanya menjalankan `node --check`.
7. **Tidak ada export/backup data** perpustakaan; tombol hapus data bersifat permanen.
8. **Precache service worker tidak lengkap**: `js/i18n.js` dan `js/vendor/pinyin-pro.js` tidak ada di `SHELL`.

Keputusan pemilik produk atas pertanyaan audit dicatat di bagian 10. Rekomendasi teknis (engine `proxy`, test framework, kepatuhan, server dev, size budget, code signing) ada di 10.2, dan sinkronisasi dengan `PLAN.md` ada di Lampiran C.

| Severity | Temuan bagian 1–8 | Risiko bagian 9 |
|---|---:|---:|
| Tinggi | 3 | 2 |
| Sedang | 13 | 4 |
| Rendah | 18 | 3 |
| Info / positif | 33 | 1 |

> Angka di atas menghitung baris tabel, bukan akar masalah yang unik. Beberapa baris risiko merujuk temuan yang sama dengan bagian sebelumnya dan tidak dihitung ganda di kolom "Temuan".

---

## 1. Desktop (Electron)

### Temuan

| ID | Severity | Temuan | Bukti |
|---|---|---|---|
| D1 | Info | Stack desktop: Electron `45.4.1`, electron-builder `26.18.0`, electron-updater `6.8.11`. | `package.json`; `package-lock.json` (`node_modules/electron`, `node_modules/electron-builder`, `node_modules/electron-updater`) |
| D2 | Info | Aplikasi memakai single-instance lock; instance kedua tidak membuka jendela baru. | `electron/main.js:41-45` |
| D3 | Info | Server lokal memakai port tetap `41730` dan origin `http://127.0.0.1:41730`, sehingga localStorage/IndexedDB stabil antar-jalankan. | `electron/main.js:20-22`; komentar `electron/main.js:9-10` |
| D4 | Info | Jendela memakai `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`. | `electron/main.js:134-141` |
| D5 | Info | Preload hanya membuka API pembaruan (`checkForUpdates`, `downloadUpdate`, `installUpdate`, `onUpdateEvent`), bukan akses Node bebas. | `electron/preload.js:23-49` |
| D6 | Info | Auto-update bertahap: `autoDownload = false`, `autoInstallOnAppQuit = false`; pengguna memicu unduh/pasang. | `electron/main.js:257-259`, `302-328` |
| D7 | Rendah | Build Windows tidak dikonfigurasi dengan sertifikat code-signing; workflow bahkan mematikan auto-discovery sertifikat untuk Windows. macOS hanya ad-hoc signing bila tidak ada sertifikat, dan notarisasi bersifat opsional. Akibatnya SmartScreen/Gatekeeper bisa memperingatkan pengguna, dan auto-update macOS yang ditandatangani memerlukan sertifikat asli. Pemilik produk menduga sertifikat sudah tersedia; ini perlu diverifikasi di GitHub Secrets, bukan di repo. **Tindak lanjut (8 Des 2026):** pemilik mengonfirmasi sertifikat tersedia; signing/notarisasi kini wajib dan rilis gagal tanpa tanda tangan valid (`docs/audit/40-signing.md`). | `package.json` (`build.win`); `.github/workflows/release.yml` (langkah sertifikat & verifikasi); `scripts/after-pack-mac.js`; `docs/audit/40-signing.md` |
| D8 | Rendah | Tidak ada crash reporter atau logging terpusat; diagnosa hanya mengandalkan DevTools/pengguna. **Tindak lanjut:** `electron/diagnostics.js` menulis log lokal berotasi ke `userData/logs/vinyl.log` untuk mulai aplikasi, `unhandledRejection`, `render-process-gone`, `child-process-gone`, dan kegagalan server. Tidak ada upload/telemetry dan tidak mengubah perilaku aplikasi (`docs/audit/22-diagnostics.md`). | `electron/diagnostics.js`; `electron/main.js`; `test/diagnostics.test.js` |

### Catatan

- Menu aplikasi dipasang lewat `installMenu()` (`electron/main.js:144`), tetapi isi menu tidak diaudit baris per baris pada P0.
- `will-download` hanya memberi notifikasi `flashFrame` saat unduhan selesai; tidak membatasi jenis/ukuran berkas (`electron/main.js:169-177`).

---

## 2. Keamanan Electron & web

### Temuan

| ID | Severity | Temuan | Bukti |
|---|---|---|---|
| S1 | **Tinggi** | Tidak ada CSP yang ditegakkan pada halaman. `index.html` tidak memuat meta CSP; `electron/server.js` hanya memasang `X-Content-Type-Options` dan `Referrer-Policy`. `vercel.json` memasang `Content-Security-Policy-Report-Only` dengan `script-src 'self'`, yang bila diubah menjadi enforced akan memblokir `https://www.youtube.com/iframe_api`. **Tindak lanjut:** desktop/local kini memakai CSP enforced yang mengizinkan YouTube IFrame; kebijakan `vercel.json` diselaraskan sebagai Report-Only (`docs/audit/11-server-hardening.md`). | `electron/server.js`; `vercel.json`; `index.html`; `js/media.js:20`; `test/server.test.js` |
| S2 | Sedang | Server lokal tidak memvalidasi header `Host` dan tidak punya autentikasi. Server hanya listen di `127.0.0.1`, dan seluruh API dibatasi GET/HEAD. **Tindak lanjut:** `Host` non-loopback kini ditolak `421` untuk mencegah DNS rebinding (`electron/server.js` `isLoopbackHost`); autentikasi tetap tidak ada, sehingga proses lokal tepercaya masih bisa memanggil API — dampaknya terbatas pada data publik. | `electron/server.js` (`isLoopbackHost`); `test/server.test.js`; `scripts/smoke-desktop.js` |
| S3 | Sedang | Saat dijalankan dengan `npm start`, server statis memakai root repo (`path.join(__dirname, "..")`), sehingga `.git/`, `node_modules/`, `server.ps1`, dan `docs/` dapat diakses lewat HTTP lokal selama path berada di dalam root. Build paket tidak terkena karena `build.files` hanya memasukkan berkas whitelist ke `app.asar`. **Tindak lanjut:** server dev kini memakai whitelist static root (`index.html`, `manifest.webmanifest`, `sw.js`, `css/`, `js/`, `assets/`) (`docs/audit/11-server-hardening.md`). | `electron/server.js`; `package.json` (`build.files`); `test/server.test.js` |
| S4 | Sedang | Banyak sink `innerHTML` di UI. Fungsi `esc` tersedia (`utils.js`, `views.js`, `onboarding.js`), tetapi tidak diverifikasi bahwa semua interpolasi data impor/online sudah di-escape. Data judul/artis dari YouTube dan metadata file lokal adalah input tidak tepercaya. **Tindak lanjut:** sudah diverifikasi dan ditambah test regresi di `docs/audit/13-xss-escape.md`; tidak ditemukan jalur XSS aktif. | `js/utils.js:20-22`; `js/views.js:16`; daftar `innerHTML` di `js/app.js` (mis. `373`, `1057`, `1778`, `3859`, `4048`, `4181`), `js/views.js`; `test/views-xss.test.js` |
| S5 | Info / positif | Tidak ada `eval` atau `new Function`; tidak ada inline `<script>` maupun atribut `on*=` di HTML. | `Select-String` untuk `eval\(|new Function\(` → kosong; `index.html` hanya memuat script eksternal `src`; grep `on[a-z]+=` → kosong |
| S6 | Info / positif | Navigasi jendela dibatasi ke origin lokal; tautan luar dibuka di browser default hanya untuk `http`/`https`. | `electron/main.js:156-166`, `219-224` |
| S7 | Info / positif | Permission request dibatasi hanya `fullscreen` dan `clipboard-sanitized-write`. | `electron/main.js:352-353` |
| S8 | Info / positif | Tidak ada secret hardcoded di repo; referensi secret hanya di workflow GitHub Actions. | `git grep -n -I -E '(api[_-]?key|secret|token|password|BEGIN ... PRIVATE KEY)'` (hanya `.github/workflows/release.yml` dan komentar/token kontinuasi YouTube) |
| S9 | Rendah | Tidak ada rate limiting di `api/*` (Vercel). Endpoint publik dapat dipanggil berulang selama kuota Vercel tersedia. **Tindak lanjut:** rate limiter per instance ditambahkan di `api/_ratelimit.js` dan dipakai `search`/`radio`/`resolve`/`lossless`/`download`; `/api/stream` sengaja tidak dibatasi agar byte-range playback tidak terputus (`docs/audit/15-rate-limiting.md`). | `api/_ratelimit.js`; `api/search.js`, `api/radio.js`, `api/resolve.js`, `api/lossless.js`, `api/download.js`; `test/ratelimit.test.js` |
| S10 | Info / positif | Proxy audio membatasi URL keluar ke `https://*.googlevideo.com`; redirect dibatasi 5 dan divalidasi ulang. | `api/_lib.js:445-455`; `api/stream.js:10-30`; `api/download.js:30-56` |
| S11 | Rendah | Server lokal tidak memasang `X-Frame-Options`/`frame-ancestors`; `vercel.json` memasang `X-Frame-Options: DENY`. Untuk desktop, halaman tidak seharusnya di-frame, tetapi ini pertahanan berlapis yang hilang. **Tindak lanjut:** server lokal kini memasang `X-Frame-Options: DENY` dan CSP enforced (`docs/audit/11-server-hardening.md`). | `electron/server.js:56-57`; `vercel.json:26`; `test/server.test.js` |

### Catatan

- `Content-Security-Policy-Report-Only` di `vercel.json` bukan proteksi aktif. Saat ini ia hanya melaporkan pelanggaran (jika ada endpoint laporan), tidak memblokir.
- Untuk mengaktifkan CSP tanpa merusak YouTube IFrame API, `frame-src`/`child-src` dan `script-src` perlu mengizinkan `https://www.youtube.com` dan `https://www.youtube-nocookie.com` (jika dipakai), serta `connect-src`/`media-src` untuk Invidious/Tracks.
- Audit ini tidak menguji apakah semua `innerHTML` aman; ini perlu review terpisah atau test XSS. **Tindak lanjut:** review dan test XSS sudah dilakukan di `docs/audit/13-xss-escape.md`.

---

## 3. Audio

### Temuan

| ID | Severity | Temuan | Bukti |
|---|---|---|---|
| A1 | Info | Ada dua mesin pemutaran: elemen `<audio>` untuk file lokal/FLAC/URL http, dan YouTube IFrame API untuk trek YouTube. | `js/media.js:5-15`, `20-24`, `449-467`; `index.html:403` |
| A2 | **Tinggi** | Efek Audio Lab (EQ, kompresor, mono) hanya menempel ke elemen `<audio>` lewat `createMediaElementSource`. Audio dari YouTube IFrame tidak melewati graf Web Audio. **Tindak lanjut:** desktop/local (`proxy`) selalu diproses; sumber lintas-origin kini dicoba lewat rute CORS dengan `crossOrigin="anonymous"` dan otomatis kembali ke elemen langsung bila CORS ditolak, sehingga audio tidak pernah dibisukan (`docs/audit/20-eq-cross-origin.md`). **Batasan tersisa:** pemutar iframe resmi YouTube tidak mengekspos audio ke Web Audio, jadi EQ tidak bisa berlaku pada engine `iframe`; ini batasan browser/provider, bukan bug. | `js/audiolab.js` (`routeFor`, `markCors`); `js/media.js` (`useRouted`); `js/player.js` (`tryCorsFallback`); `test/audiolab-cors.test.js`; `test/media-guard.test.js` |
| A3 | **Sedang** | `api/health.js` hanya mengembalikan `engine: "invidious"` atau `"iframe"`, tidak pernah `"proxy"`. Di desktop/local server, `proxy` hanya aktif jika URL memakai `?engine=proxy` atau memakai `server.ps1`. **Tindak lanjut:** `api/health.js` kini memakai `process.env.VERCEL`; desktop/local → `proxy`, sehingga EQ same-origin aktif (`docs/audit/12-playback-smoke.md`). | `api/health.js:13-15`; `js/youtube.js:21-24`, `387-398`; `server.ps1` |
| A4 | **Sedang** | Hanya ada satu instance Invidious hardcoded: `yt.chocolatemoo53.com`. Jika instance mati, aplikasi jatuh ke iframe (bisa beriklan) atau gagal. **Tindak lanjut:** daftar dapat diganti operator lewat env `INVIDIOUS_HOSTS` (`api/_invidious.js`); instance publik tambahan **tidak** ditambahkan default karena risiko kepercayaan/legal. | `api/_invidious.js`; `test/invidious.test.js`; `js/youtube.js:56-57` |
| A5 | Rendah | Streaming proxy memotong respons 1 MB per request karena Google Video menolak byte-range > ~1 MB. Trek panjang akan memicu banyak request range. **Tindak lanjut:** batas 1 MB sengaja dipertahankan (menaikkannya memicu 403 upstream). Logika range dipindah ke `api/_range.js` dan diuji 8 kasus (potongan 1 MB, suffix, `416`, total kecil); handler menangani `416`/`502` dengan benar. Ini batasan upstream, bukan bug. | `api/_range.js`; `api/stream.js`; `test/stream-range.test.js` |
| A6 | Rendah | Unduhan merangkai Blob per potongan 4 MB dengan batas 500 iterasi (~2 GB). Berkas besar ditahan di memori sebelum disimpan. **Tindak lanjut:** potongan kini diulang otomatis pada kegagalan sementara (408/425/429/5xx dan gangguan jaringan/body) dengan backoff eksponensial, maksimal 3 retry; status final seperti 400/404/416 langsung dilaporkan (`docs/audit/19-download-retry.md`). Batas memori tetap karena penyimpanan streaming belum didukung. | `js/downloads.js` (`fetchChunkWithRetry`); `test/downloads.test.js`; `docs/audit/19-download-retry.md` |
| A7 | Info / positif | Rute ganda Audio Lab sengaja menghindari senyap untuk FLAC lintas-origin tanpa CORS; bila ragu, audio tetap diputar langsung tanpa pemrosesan. | `js/audiolab.js:5-19`, `236-281` |
| A8 | Info / positif | Kegagalan FLAC dicoba sekali lagi, lalu fallback ke audio YouTube; kegagalan `play()` karena autoplay dilaporkan sebagai event `blocked`. | `js/player.js:2062-2065`, `1376-1385` |
| A9 | Rendah | Regex pemisah judul di `js/youtube.js:264` mengandung karakter rusak `U+F9` dan `U+FFFD`, sehingga pemisahan `"Artist - Title"` untuk sebagian judul bisa salah. **Tindak lanjut:** regex sudah diperbaiki (kurung lebar `【】`, pemisah `|｜`, kelas tanda `[-–—]`) di `js/youtube.js:210-219`, `229-230`. | `js/youtube.js:210-219`, `229-230`; `test/youtube-parse.test.js` |
| A10 | Info | Ada transisi fade-out/fade-in antar-trek ("crossfade" berbasis volume) dengan pilihan 2/4/8 detik dan default 0 (nonaktif). Ini bukan gapless/overlap sejati: trek berikutnya mulai setelah fade-out selesai. | `js/player.js:896-899`, `942-1006` |

### Catatan

- A2 bukan bug pada rute `<audio>`, melainkan keterbatasan arsitektur: Web Audio tidak bisa mengambil aliran dari iframe lintas-origin.
- A3 menimbulkan pertanyaan produk: apakah desktop memang dimaksudkan memakai `proxy` (resolver lokal) atau memang harus memakai Invidious. Lihat bagian 10.
- `api/stream.js` memvalidasi ID video (`lib.ID`) dan URL target (`lib.isAllowed`) sebelum meneruskan byte range (`api/stream.js:47`, `56`).

### Rekomendasi arsitektur audio (menjawab keputusan #2 dan #3)

Agar EQ berlaku untuk **semua** track, audio harus melewati origin yang sama dengan halaman, karena `createMediaElementSource` tidak bisa membaca aliran lintas-origin tanpa CORS (dan tidak bisa membaca iframe sama sekali). Urutan yang disarankan:

1. **Desktop/local**: jadikan `proxy` sebagai engine default saat resolver lokal tersedia. Audio dari `/api/stream` bersifat same-origin, sehingga masuk ke Web Audio dan EQ bekerja. Ini juga menghilangkan iklan dan ketergantungan pada Invidious.
2. **Web/Vercel**: pertahankan `invidious` sebagai sumber utama dan `iframe` sebagai fallback, tetapi proxy audio Invidious lewat endpoint same-origin (mis. `/api/stream` yang diperluas) agar EQ bisa bekerja. Tanpa proxy same-origin, EQ di web hanya bisa berlaku untuk file lokal/FLAC yang mengirim CORS.
3. **`api/health.js`**: jangan hanya mengembalikan satu string `engine`. Kembalikan juga kapabilitas (mis. `{ engine, canProcessAudio, instance }`) supaya UI bisa menjelaskan kapan EQ tidak tersedia.
4. **Fallback**: jika proxy gagal, turun ke Invidious/iframe dan tampilkan status "EQ tidak aktif untuk sumber ini" daripada diam-diam mengabaikan efek.

Catatan: memperluas `/api/stream` untuk mem-proxy Invidious berarti `api/_lib.js:445-455` (allowlist `googlevideo.com`) perlu diubah dengan allowlist host Invidious yang eksplisit. Ini pekerjaan P1+, bukan P0.

---

## 4. Data

### Temuan

| ID | Severity | Temuan | Bukti |
|---|---|---|---|
| T1 | Info | Penyimpanan utama memakai IndexedDB `musik-local-library` versi 2 dengan 6 object store: `tracks`, `files`, `covers`, `playlists`, `settings`, `history`. | `js/db.js:9-10`, `36-65` |
| T2 | Info | Preferensi kecil memakai localStorage: `vinyl.language`, `musik.online.likes.v1`, `musik.playback.v1`. | `js/i18n.js:19`; `js/online.js:15`; `js/player.js:62` |
| T3 | **Sedang** | Tidak ada export/backup data perpustakaan, playlist, pengaturan, atau riwayat. `settings-import` adalah impor **file audio**, bukan impor data. **Tindak lanjut:** sudah ada cadangkan/pulihkan JSON (`format: "vinyl-backup"`, versi 1) dengan mode `merge`/`replace`, termasuk statistik online; E2E backup/restore mencakup kedua mode (`docs/audit/06-backup-export.md`, `07-backup-import.md`, `08-e2e-backup.md`). Audio/sampul tetap tidak disertakan. | `js/app.js` (`exportBackup`, `importBackup`); `test/e2e/backup-restore.spec.js` |
| T4 | Info | Riwayat dibatasi 500 entri dan dideduplikasi per `id`; entri terbaru dipindah ke depan. Likes online dibatasi 500. | `js/library.js:26`, `459-464`; `js/online.js:16` |
| T5 | Info | `clearLibrary` mengosongkan semua store, tetapi mempertahankan `theme`, `volume`, dan `muted`. | `js/library.js:1173-1193` |
| T6 | Rendah | Jika IndexedDB tidak tersedia, aplikasi memakai mode sementara di memori; data hilang saat tab ditutup. UI memberi tahu lewat `storageInfo`. **Tindak lanjut:** saat mode memori terdeteksi, aplikasi menampilkan toast peringatan saat mulai (`js/app.js:435-440`) dan label "Mode sementara" tetap terlihat; tidak ada perubahan data diam-diam. | `js/library.js`; `js/app.js:435-440`, `1082-1094` |
| T7 | Rendah | Riwayat menyimpan snapshot metadata (termasuk `provider`, `sourceId`, `candidates`) agar trek online bisa diputar ulang; sampul lokal disimpan lewat `coverId`, sampul online hanya jika URL `http(s)`. | `js/library.js:260-275`; `js/player.js:540-556` |
| T8 | Info / positif | Impor file mendeteksi duplikat lewat `fingerprint` dan mengumpulkan error per file tanpa menghentikan seluruh proses. | `js/library.js:589-620` |
| T9 | Rendah | Tidak ada penanganan khusus saat kuota IndexedDB penuh; kegagalan tulis sebagian hanya di-`console.warn`. **Tindak lanjut:** `js/storage-health.js` mengenali `QuotaExceededError`/`NS_ERROR_DOM_QUOTA_REACHED`/kode 22/1014; `library.js` memancarkan `storagefull` saat penulisan lagu, playlist, riwayat, favorit, durasi, pengaturan, atau impor gagal karena penuh, dan UI menampilkan toast sekali agar pengguna mencadangkan data. | `js/storage-health.js`; `js/library.js` (`reportStorageFailure`); `js/app.js` (`bindLibraryEvents`); `js/i18n.js` (teks toast Inggris); `test/storage-health.test.js`; `test/i18n.test.js`; `docs/audit/23-storage-quota.md` |

### Catatan

- Tidak ada migrasi data antar-versi selain `DB_VERSION = 2` dan `onupgradeneeded`; belum ada skema ekspor/impor.
- `clearLibraryInteractive` memanggil `P.clearQueue()` lalu `L.clearLibrary()`; snapshot pemutaran juga dibersihkan (`js/player.js` `clearQueue` → `clearSnapshot`).

---

## 5. Integrasi

### Temuan

| ID | Severity | Temuan | Bukti |
|---|---|---|---|
| I1 | Info | Integrasi eksternal: YouTube InnerTube (cari/stream), Invidious (audio web), Tracks/Monochrome (FLAC), LRCLIB (lirik), Vercel Analytics, GitHub Releases (update). | `api/_innertube.js`, `api/_invidious.js`, `api/_lossless.js`, `js/lyrics.js:9`, `js/analytics.js`, `electron/main.js:17` |
| I2 | Sedang | `@vercel/analytics@^2.0.1` tercatat di `package.json` dan `package-lock.json`, tetapi tidak terpasang di `node_modules` lokal; `npm ls` gagal `ELSPROBLEMS`. `js/analytics.js` hanya stub, dan `index.html` memuat `/_vercel/insights/script.js` yang di server lokal dijawab kosong. Pemilik produk masih memakai Vercel, jadi dependensi **dipertahankan**. **Tindak lanjut:** dependensi kini terpasang dan `npm ls --depth=0` bersih; server lokal menjawab `/_vercel/insights/script.js` dengan `200` kosong agar konsol tidak 404; `js/analytics.js` tetap stub yang mendefinisikan `window.va` sebelum skrip Vercel dimuat. | `package.json`; `package-lock.json`; `npm ls --depth=0`; `js/analytics.js`; `index.html:472-473`; `electron/server.js` (`_vercel/insights/script.js`) |
| I3 | Sedang | Ketersediaan Invidious bergantung pada satu host; tidak ada daftar cadangan. **Tindak lanjut:** host dapat dikonfigurasi via env `INVIDIOUS_HOSTS` dan diprobe berurutan (`api/_invidious.js`); default tetap satu instance. | `api/_invidious.js`; `test/invidious.test.js`; `js/youtube.js:56-57` |
| I4 | Info | Daftar host eksternal yang muncul di sumber: `youtube.com`, `youtubei.googleapis.com`, `i.ytimg.com`, `music.youtube.com`, `lrclib.net`, `tracks.monochrome.st`, `github.com`, `instagram.com`. | `Select-String 'https?://...'` pada `js/*.js`, `api/*.js`, `electron/*.js` |
| I5 | Sedang | Ada risiko legal/ToS pada ekstraksi audio YouTube, penggunaan instance Invidious publik, dan katalog Tracks. Audit ini tidak memverifikasi izin layanan; ini dicatat sebagai risiko, bukan kesimpulan hukum. **Tindak lanjut (8 Des 2026):** web kini memakai iframe resmi YouTube secara default; proxy/Invidious hanya aktif lewat env `VINYL_ALLOW_UNVERIFIED_STREAMING`; desktop/lokal tetap proxy dengan dokumentasi tanggung jawab pengguna (`docs/audit/39-source-policy.md`). Risiko ToS katalog Tracks tetap terbuka. | `api/_lib.js` (InnerTube/VISIONOS), `api/_invidious.js`, `api/_lossless.js`; `api/_source-policy.js`; lihat bagian 9 |
| I6 | Rendah | Tidak ada kontrak API formal atau test kontrak; bentuk respons hanya didokumentasikan lewat komentar. **Tindak lanjut:** test kontrak validasi input untuk semua endpoint ada di `test/api-contract.test.js` (tanpa jaringan). | `api/*.js`; `test/api-contract.test.js`; `docs/audit/18-api-contract.md` |
| I7 | Rendah | `server.ps1` (1084 baris) menduplikasi logika resolver/API yang juga ada di `api/*`; berpotensi drift perilaku antara server PowerShell dan Vercel/Electron. **Tindak lanjut:** `server.ps1` kini launcher tipis ke `scripts/dev-server.js`, yang menyalakan `electron/server.js` dan meneruskan `/api/*` ke `api/*` yang sama. Drift hilang; endpoint job MP3/ffmpeg lama dihapus karena unduhan sudah berjalan di browser (`js/downloads.js`). Diverifikasi: `/api/health` 200 (`proxy`), `/home` 200, `/server.ps1` dan `/package.json` 404. | `server.ps1`; `scripts/dev-server.js`; `electron/server.js`; `api/*` |
| I8 | Info | `/api/health` selalu melaporkan `innertube: true` dan `downloads: true`, meski engine yang dipilih bisa `iframe`. **Tindak lanjut (diverifikasi):** `innertube` memang menandakan endpoint pencarian/radio (InnerTube) tersedia di server, sedangkan `engine` adalah jalur audio; di Vercel pencarian tetap lewat InnerTube walau audio memakai Invidious/iframe. Kini `downloads` mengikuti kebijakan sumber (`false` di web ketat) dan `engines` membatasi override mesin. Komentar diperjelas dan kontrak `health` diuji untuk mode lokal, Vercel ketat, dan gate endpoint. | `api/health.js`; `api/_source-policy.js`; `test/api-contract.test.js` |

### Catatan

- `@vercel/analytics` kemungkinan hanya dibutuhkan sebagai paket npm jika ada import eksplisit; saat ini `js/analytics.js` tidak mengimpornya. Perlu keputusan apakah dependensi ini dipertahankan.
- `server.ps1` tidak dipakai oleh aplikasi desktop (desktop memakai `electron/server.js`). Untuk pengembangan lokal, `server.ps1` sekarang hanya launcher ke `scripts/dev-server.js` sehingga memakai server dan `api/*` yang sama dengan desktop.

---

## 6. Statistik putar

### Temuan

| ID | Severity | Temuan | Bukti |
|---|---|---|---|
| P1 | **Sedang** | `playCount` hanya naik untuk trek lokal. Event `play` memanggil `Library.markPlayed` hanya jika trek bukan ID online. **Tindak lanjut:** trek online kini juga dihitung lewat `AM.Online.markPlayed` + `Library.markPlayed` saat lagu benar-benar diputar (`js/player.js:2549-2551`), dengan test `test/online-plays.test.js` dan halaman `/top`. | `js/player.js`; `js/library.js` (`markPlayed`); `test/online-plays.test.js`; `docs/audit/03-most-played.md` |
| P2 | **Sedang** | `type: "top"` sudah ada di `queueIds` (memfilter `playCount > 0` dan mengurutkan menurun), tetapi tidak ada route/tombol/UI yang memakainya. **Tindak lanjut:** halaman `/top` ("Sering Diputar") sudah tersedia dan memakai `type: "top"` (`js/app.js`, `js/views.js`; `docs/audit/04-top-page.md`). | `js/app.js`; `js/views.js`; `docs/audit/04-top-page.md` |
| P3 | Info | Riwayat dicatat setelah 30 detik pemutaran, atau saat lagu selesai jika durasinya < 30 detik. Dedupe per `id`, maksimum 500 entri. | `js/player.js:526-532`, `1976-1979`, `2289`; `js/library.js:459-464` |
| P4 | Rendah | Tidak ada metrik skip, completion rate, jumlah putar per hari/minggu, atau statistik global lintas trek online. **Tindak lanjut:** `js/activity.js` mencatat `plays`/`completions`/`skips` per hari (maksimum 90 hari, lokal saja); `player.js` memanggilnya pada ambang putar, akhir alami, dan perpindahan lagu; halaman Sering Diputar menampilkan ringkasan 7 hari; data ikut cadangan JSON dan dibersihkan bersama "Hapus semua data". | `js/activity.js`; `js/player.js` (`maybeMarkPlayed`, `maybeRecordCompletion`, `maybeRecordSkip`); `js/views.js` (`activitySectionHtml`); `js/app.js` (ekspor/impor/hapus); `test/activity.test.js`; `test/e2e/listening-activity.spec.js`; `docs/audit/24-listening-activity.md` |
| P5 | Rendah | `markPlayed` dipanggil pada event `play` dan dijaga `markedId` per pemuatan; namun tidak ada pembedaan antara "mulai memutar" dan "benar-benar selesai", sehingga angka bisa terasa tidak akurat untuk sesi berulang. **Tindak lanjut:** jumlah putar kini dihitung lewat `AM.PlaybackPolicy` setelah 30 detik diputar atau saat lagu selesai (untuk lagu < 30 detik), sama seperti riwayat. Skip singkat tidak lagi menambah statistik; `markedId` tetap mencegah hitung ganda per pemuatan. | `js/playback-policy.js`; `js/player.js` (`maybeMarkPlayed`); `test/playback-policy.test.js`; `docs/audit/21-play-count-threshold.md` |
| P6 | Info | Entri riwayat online menyimpan `sourceId` dan `candidates`, sehingga bisa diputar ulang dari halaman Riwayat. | `js/library.js:260-275`; `js/player.js:540-556`; `js/views.js:1372-1433` |

### Catatan

- P1 dan P2 saling terkait: bahkan jika UI "Most Played" dibuat, datanya saat ini hanya mencakup trek lokal.
- Definisi "play" belum ditetapkan (30 detik? selesai? skip?). Ini perlu keputusan produk sebelum P1+.

---

## 7. Ukuran

### Temuan

| ID | Severity | Temuan | Bukti |
|---|---|---|---|
| Z1 | Info | Baseline ukuran build Windows 1.2.0: installer `117,50 MiB` (123.209.588 byte), `dist/win-unpacked` `360,80 MiB`, `app.asar` `3,82 MiB`, `Vinyl.exe` `249.978.368 byte` (`238,40 MiB`), 55 locale `48,82 MiB`. | Pengukuran PowerShell pada `dist/` |
| Z2 | **Sedang** | Tidak ada size budget atau pemeriksaan ukuran di CI. **Tindak lanjut:** `scripts/check-size.js` menetapkan budget installer 130 MiB dan `win-unpacked` 380 MiB; `release.yml` menjalankan `npm run check:size` setelah build. Saat ini installer 109,26 MiB dan unpacked 313,23 MiB (lulus). Pemeriksaan tidak dijalankan di `check.yml` karena memerlukan build Windows. | `scripts/check-size.js`; `.github/workflows/release.yml` |
| Z3 | Rendah | Semua 55 locale Chromium ikut dikirim. **Tindak lanjut:** `package.json` memakai `electronLanguages: ["en-US", "id"]`; build `dist/win-unpacked/locales` terverifikasi hanya berisi `en-US.pak` dan `id.pak`. | `package.json` (`build.electronLanguages`); `dist/win-unpacked/locales` |
| Z4 | Info | Ukuran sumber aplikasi (shell) sekitar `2,06 MB` untuk 44 berkas inti; repo tracked `3,76 MB`; objek `.git` `40,00 MB`. | Pengukuran PowerShell; `git ls-files` |
| Z5 | Rendah | Aset referensi desain `assets/figma-ref/figma-miniplayer.png` ikut masuk build karena `assets/**/*`. **Tindak lanjut:** `package.json` mengecualikan `!assets/figma-ref/**/*`. `assets/dev-avatar.jpg` sengaja dipertahankan karena dipakai sebagai avatar profil di Pengaturan. | `package.json` (`build.files`); `js/app.js` (`dev-avatar.jpg`) |
| Z6 | Info | `node_modules` lokal `439,52 MiB`, didominasi `electron` `358,10 MiB` (dev). `app.asar` hanya memuat dependency produksi (`electron-updater` dan turunannya). | Pengukuran PowerShell; daftar isi `app.asar` via `@electron/asar` |
| Z7 | Info | Tidak ada bundling/minifikasi; berkas terbesar: `js/app.js` 224.510 byte (6.000 baris), `js/views.js` 90.961 byte, `js/i18n.js` 80.586 byte. Ini membebani parse time dan maintainability, bukan ukuran installer. | Ukuran `js/`; line count |

### Catatan

- Installer dan `win-unpacked` hampir seluruhnya berasal dari runtime Electron/Chromium, bukan kode aplikasi.
- `docs/preview-home.png` (564.225 byte) tidak ikut build karena `docs/` tidak ada di `build.files`.

---

## 8. Fitur dan tes

### Temuan

| ID | Severity | Temuan | Bukti |
|---|---|---|---|
| F1 | **Tinggi** | Tidak ada test suite. Tidak ada script `test`, tidak ada berkas `*.test.js`/`*.spec.js`, dan CI hanya menjalankan `node --check`. Tidak ada lint, typecheck, E2E, atau test kontrak API. **Tindak lanjut:** sudah ada `npm test` (unit `node:test`), `npm run test:e2e` (Playwright backup/restore), `smoke:playback`, dan `smoke:desktop`; CI menjalankan unit + E2E. | `package.json`; `test/*.test.js`; `.github/workflows/check.yml` |
| F2 | Info | 52 berkas JavaScript di `js/`, `api/`, `electron/` lulus `node --check` (0 gagal). | Perintah: `Get-ChildItem js,api,electron -Recurse -File -Filter *.js | ForEach-Object { node --check $_.FullName }` → `checked=52 failed=0` |
| F3 | Info | Workflow rilis membangun Windows dan macOS saat tag `v*`. **Tindak lanjut:** `npm test` dijalankan sebelum build di kedua job (`release.yml`), dan `npm run check:size` memeriksa ukuran. | `.github/workflows/release.yml`; job `windows`/`macos` |
| F4 | Info | Inventaris fitur yang terverifikasi statis: impor musik lokal, playlist, favorit, riwayat, pencarian/streaming online, FLAC, lirik, radio, unduhan, Audio Lab (EQ/kompresor/mono), i18n, onboarding, PWA/service worker, dan updater desktop. | `index.html:464-486`; `js/*.js`; `electron/main.js` |
| F5 | **Sedang** | Precache service worker tidak memuat `js/i18n.js` dan `js/vendor/pinyin-pro.js`, padahal keduanya dimuat oleh `index.html`. Pada kunjungan offline pertama, terjemahan/romanisasi bisa gagal sampai runtime cache terisi. **Tindak lanjut:** `sw.js` `SHELL` kini memuat keduanya (`sw.js:28-29`). | `sw.js:28-29`; `index.html:474-476` |
| F6 | Rendah | Karakter rusak di `js/youtube.js:264` (lihat A9) juga berdampak pada kualitas parsing judul hasil pencarian. **Tindak lanjut:** regex sudah diperbaiki bersama A9 (`js/youtube.js:210-219`, `229-230`) dan diuji `test/youtube-parse.test.js`. | `js/youtube.js`; `test/youtube-parse.test.js` |
| F7 | Info | Dokumentasi yang ada: `README.md`, `CHANGELOG.md`, `LICENSE`, `THIRD_PARTY_NOTICES.md`, `CODE_OF_CONDUCT.md`, `PLAN.md` (root), template GitHub, Dependabot. `docs/testing/` dan `docs/decisions/` belum ada; `docs/` hanya berisi `preview-home.png` dan audit ini. | `git ls-files`; `docs/` |
| F8 | Rendah | Tidak ada test kelengkapan terjemahan i18n; `js/i18n.js` 1.366 baris dan menjadi salah satu berkas terbesar. **Tindak lanjut:** `test/i18n.test.js` memeriksa kunci duplikat, nilai kosong, dan pemetaan inti. Test menemukan **15 entri duplikat** (nilai identik) yang sudah dihapus. | `js/i18n.js`; `test/i18n.test.js`; `docs/audit/17-i18n-dedupe.md` |

### Catatan

- `node --check` hanya memeriksa sintaks, bukan perilaku. Regresi logika audio, data, dan UI tidak akan tertangkap.
- Workflow `check.yml` memakai Node 24 dan `npm ci`; ini akan memasang `@vercel/analytics` dari lockfile, berbeda dengan `node_modules` lokal yang saat ini tidak lengkap.

---

## 9. Risiko

| ID | Severity | Risiko | Dampak | Mitigasi yang disarankan |
|---|---|---|---|---|
| R1 | **Tinggi** | Ketergantungan pada ekstraksi audio YouTube/Invidious dan katalog Tracks; ToS/izin layanan tidak diverifikasi. **Tindak lanjut:** web default iframe resmi; proxy/Invidious hanya opt-in lewat env eksplisit; endpoint audio menolak 403 di web ketat; desktop/lokal memakai proxy dengan dokumentasi tanggung jawab pengguna (`docs/audit/39-source-policy.md`). | Layanan bisa memblokir, berubah, atau menimbulkan masalah hukum. | Dokumentasikan sumber & kepatuhan; siapkan fallback resmi; jangan menyimpan/mendistribusikan stream yang dilarang. |
| R2 | **Tinggi** | Tidak ada automated test untuk audio, data, dan UI. **Tindak lanjut (sebagian):** unit test (`node:test`) untuk parsing/resolver/rate limit/escaping, E2E backup/restore, dan smoke playback/desktop sudah ada; pemutaran audio nyata lintas provider tetap diverifikasi manual. | Regresi mudah lolos ke rilis. | `test/*.test.js`; `npm run test:e2e`, `smoke:playback`, `smoke:desktop` |
| R3 | Sedang | CSP tidak ditegakkan; banyak `innerHTML`; server dev menyajikan root repo. **Tindak lanjut:** CSP enforced di desktop, escaping diverifikasi + test XSS, dan static root dibatasi (`docs/audit/11-server-hardening.md`, `13-xss-escape.md`). | Risiko XSS/defense-in-depth dan kebocoran berkas lokal saat pengembangan. | `electron/server.js`; `test/server.test.js`; `test/views-xss.test.js` |
| R4 | Sedang | Ketergantungan pada satu instance Invidious dan API pihak ketiga. **Tindak lanjut:** host dapat dikonfigurasi operator via `INVIDIOUS_HOSTS` (diprobe berurutan); default tetap satu instance agar tidak menambah risiko legal. | Pemutaran gagal saat instance/API down. | `api/_invidious.js`; `test/invidious.test.js` |
| R5 | Sedang | Tidak ada export/backup data; hapus data permanen. **Tindak lanjut:** cadangkan/pulihkan JSON dengan mode gabungkan/ganti, termasuk statistik online; E2E mencakup kedua mode (`docs/audit/06-backup-export.md`, `07-backup-import.md`, `08-e2e-backup.md`). | Kehilangan perpustakaan/playlist/riwayat. | `js/app.js`; `test/e2e/backup-restore.spec.js` |
| R6 | Sedang | Build Windows tidak ditandatangani; macOS ad-hoc; updater macOS butuh sertifikat. **Tindak lanjut (8 Des 2026):** signing wajib; workflow gagal bila secret sertifikat/notarisasi kosong dan memverifikasi Authenticode Windows serta `codesign`/`stapler` macOS (`docs/audit/40-signing.md`). | Peringatan SmartScreen/Gatekeeper, update gagal. | Sediakan sertifikat code-signing/notarisasi atau dokumentasikan batasannya. |
| R7 | Rendah | Precache service worker tidak lengkap. **Tindak lanjut:** `js/i18n.js` dan `js/vendor/pinyin-pro.js` sudah ada di `SHELL` (`sw.js:28-29`). | Pengalaman offline pertama rusak sebagian. | `sw.js:28-29` |
| R8 | Rendah | Monolit `app.js`/`views.js`. Duplikasi `server.ps1` vs `api/*` sudah dihapus (I7) dan kontrak API sudah diuji (`test/api-contract.test.js`). | Sulit dirawat dan rawan drift. | Pecah `app.js`/`views.js` menjadi modul lebih kecil secara bertahap. |
| R9 | Info | Supply chain: Dependabot sudah ada, lockfile ada, tetapi `node_modules` lokal tidak konsisten. | Build lokal bisa berbeda dari CI. | Jalankan `npm ci` bersih; jangan mengandalkan `node_modules` lama. |
| R10 | Rendah | Tidak ada rate limiting API. **Tindak lanjut:** sudah ditambahkan per instance; `/api/stream` dikecualikan dengan sengaja. | Penyalahgunaan kuota Vercel (sebagian dimitigasi). | `docs/audit/15-rate-limiting.md` |

---

## 10. Keputusan pemilik produk dan pertanyaan lanjutan

Pemilik produk menjawab pertanyaan audit pada 4 Desember 2026. Jawaban itu dicatat di bawah sebagai keputusan, bukan lagi sebagai pertanyaan terbuka. `PLAN.md` yang dirujuk prompt ternyata berada di **root repo** (`PLAN.md`), bukan `docs/PLAN.md`.

### 10.1 Keputusan pemilik produk

| # | Topik | Keputusan | Dampak / implikasi |
|---|---|---|---|
| 1 | Lokasi `PLAN.md` | Ada di root repo: `PLAN.md` v0.2, commit `da09764`. | Audit merujuk `PLAN.md`; referensi lama ke `docs/PLAN.md` perlu diperbarui di prompt/dokumen lain. |
| 2 | Engine `proxy` | Ikuti rekomendasi audit: desktop/local memakai `proxy` bila resolver tersedia; web memakai Invidious + fallback iframe. | `api/health.js` perlu sadar platform/kapabilitas; lihat 10.2. |
| 3 | EQ semua track | EQ/kompresor/mono **wajib** berlaku untuk semua track secara default. | A2 naik menjadi **Tinggi**; perlu pipeline audio same-origin; lihat 10.2. |
| 4 | `playCount` online | Track YouTube/online **juga** dihitung. | P1 menjadi requirement; definisi "play" harus sama di web dan desktop. |
| 5 | Most Played | `type: "top"` adalah fitur yang **direncanakan**, bukan kode sisa. | P2 dijadwalkan; UI dan data online harus diselesaikan bersama. |
| 6 | `@vercel/analytics` | **Tetap dipakai** karena proyek masih memakai Vercel. | I2 diperbaiki dengan memastikan dependency konsisten dan script analytics dimuat dengan benar; jangan dihapus. |
| 7 | Export/backup | **Masuk lingkup** P1+. | T3 menjadi requirement; perlu format JSON terdokumentasi dan alur impor. |
| 8 | Size budget | Bebas, utamakan optimasi yang masuk akal. | Tetapkan budget setelah baseline; lihat 10.2. |
| 9 | Test framework | Diserahkan ke audit. | Rekomendasi: `node:test` + Playwright; lihat 10.2. |
| 10 | Code signing | **8 Des 2026:** sertifikat sudah tersedia; signing **wajib**. | Workflow gagal bila installer tidak bertanda tangan valid; lihat `docs/audit/40-signing.md`. |
| 11 | Kepatuhan sumber | **8 Des 2026:** konservatif bertahap — web default iframe resmi; proxy/Invidious hanya lewat env eksplisit; desktop/lokal tetap proxy dengan dokumentasi tanggung jawab pengguna. | `api/_source-policy.js`; `docs/audit/39-source-policy.md`. |
| 12 | Server dev | Boleh menyajikan root repo, atau disesuaikan. | Rekomendasi tetap whitelist; lihat 10.2. |

### 10.2 Rekomendasi teknis

#### Engine `proxy` (keputusan #2, diperbarui 8 Des 2026)

Rekomendasi: **desktop/local memakai `proxy` sebagai default**. Web kini
memakai **iframe resmi YouTube** sebagai default; `invidious` hanya dipakai
bila operator menyalakan `VINYL_ALLOW_UNVERIFIED_STREAMING=true` dan instance
tersedia.

- `proxy` membuat audio same-origin (`/api/stream`), sehingga EQ/Web Audio bisa
  bekerja dan tidak ada iklan.
- `iframe` adalah default web yang konservatif; jujur bahwa EQ tidak aktif.
- `api/health.js` mengembalikan `{ engine, instance, downloads, engines,
  sourcePolicy, canProcessAudio }`.
- Override `?engine=` tetap ada untuk diagnosis, tetapi hanya dihormati bila
  `engines[engine] === true`.

#### Test framework (keputusan #9)

Rekomendasi: mulai dari yang paling murah dan sesuai Node 24 yang sudah dipakai CI.

1. **Unit/contract test:** `node:test` + `node:assert` (tanpa dependency runtime). Uji `api/_lib.js` (ID, quality, `isAllowed`), `api/_lossless.js` (scoring), `js/utils.js`, `js/library.js` (reducer/dedupe), dan `js/youtube.js` (parsing judul, termasuk bug `U+F9`).
2. **E2E web:** Playwright. Skenario: buka app, navigasi rute, impor demo, play/pause/seek, buka Settings, cek Riwayat.
3. **E2E desktop:** Playwright `_electron.launch()` untuk smoke test: app start, jendela muncul, halaman termuat, updater bridge ada.
4. **CI:** `npm ci` → `npm run lint` (opsional ESLint) → `npm test` → `npm run test:e2e` → build. Jadikan test sebagai gate sebelum release.
5. **API contract:** panggil handler `api/*.js` langsung dengan mock `req`/`res`; tidak perlu server sungguhan.

#### Kepatuhan sumber (keputusan #11, selesai 8 Des 2026)

`PLAN.md` sudah menetapkan "Bukan tujuan: mengambil atau mengekstrak stream
dari layanan yang tidak mengizinkannya". Keputusan pemilik: **konservatif
bertahap**.

- Web memakai YouTube IFrame API (resmi) sebagai default; `proxy`/Invidious
  hanya opt-in lewat `VINYL_ALLOW_UNVERIFIED_STREAMING=true`.
- `/api/stream` dan `/api/download` menolak `403` di Vercel ketat.
- Desktop mempertahankan `proxy` ke resolver sendiri sebagai fitur lokal,
  dengan dokumentasi bahwa pengguna bertanggung jawab atas sumber yang diputar.
- Jangan menambah provider baru tanpa review ToS/API.
- Katalog Tracks/Monochrome belum diverifikasi; ini sisa R1 (`docs/audit/39-source-policy.md`).

#### Server dev (keputusan #12)

Boleh tetap menyajikan root repo untuk kenyamanan, tetapi rekomendasi keamanannya:

- Batasi static root ke whitelist: `index.html`, `manifest.webmanifest`, `sw.js`, `css/`, `js/`, `assets/`.
- Jangan sajikan `.git/`, `node_modules/`, `.env`, `docs/`, `server.ps1`.
- Tambah `X-Frame-Options: DENY` dan CSP yang kompatibel dengan YouTube IFrame.
- Pertahankan `withinRoot` untuk mencegah path traversal.

#### Size budget (keputusan #8)

Baseline installer `117,50 MiB` sudah berada di bawah hipotesis `PLAN.md` (150–180 MB). Rekomendasi budget awal:

- Installer Windows: **≤ 130 MiB**.
- `win-unpacked`: **≤ 380 MiB** (baseline 360,80 MiB).
- Update/delta: ukur terpisah; jangan bandingkan langsung dengan installer.
- Optimasi aman: locale 55 → `en-US` + `id` (potensi ~48 MiB unpacked), hapus `assets/figma-ref/figma-miniplayer.png` yang tidak dipakai, dan audit aset lain.
- Jangan hapus FFmpeg/codec/locale yang belum diuji dengan matriks playback.

#### Code signing (keputusan #10, selesai 8 Des 2026)

- Secret yang dipakai: `WIN_CSC_LINK`, `WIN_CSC_KEY_PASSWORD`,
  `MAC_CERTIFICATE_P12`, `MAC_CERTIFICATE_PASSWORD`, `APPLE_ID`,
  `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`.
- Workflow gagal bila secret kosong; tidak ada jalur build unsigned.
- Windows diverifikasi dengan `Get-AuthenticodeSignature`; macOS dengan
  `codesign --verify --deep --strict` dan `xcrun stapler validate`.
- Build lokal tanpa sertifikat tetap unsigned dan hanya untuk pengujian.
- Detail: `docs/audit/40-signing.md`.

### 10.3 Pertanyaan yang masih perlu verifikasi

Pertanyaan berikut belum bisa dijawab dari repo dan tidak ditebak:

1. ~~Apakah secret code-signing benar-benar sudah diisi di GitHub Actions?~~
   Dijawab pemilik 8 Des 2026: sudah ada dan signing kini wajib.
2. Format export/backup seperti apa yang diinginkan: JSON library saja, atau termasuk file audio dan cover?
3. Untuk "play" online: ambang 30 detik yang sekarang dipakai untuk riwayat, atau persentase durasi/complete play?
4. ~~Apakah `proxy`/Invidious akan dipertahankan setelah review legal, atau diganti jalur resmi?~~
   Dijawab pemilik 8 Des 2026: konservatif bertahap (web resmi, opt-in eksplisit).
5. Apakah target `win-unpacked` 380 MiB dapat diterima, atau ada target lain?
6. Apakah `PLAN.md` akan dipindah ke `docs/PLAN.md` agar sesuai referensi prompt lama?

---

## Lampiran A — Perintah audit (read-only)

Perintah utama yang dipakai untuk menghasilkan temuan:

```powershell
# Identitas repo
git rev-parse HEAD
git status --short
git ls-files docs

# Sintaks
Get-ChildItem js,api,electron -Recurse -File -Filter *.js |
  ForEach-Object { node --check $_.FullName }

# Dependency
npm ls --depth=0

# Ukuran build
Get-ChildItem dist -File | Select-Object Name, Length
Get-ChildItem 'dist/win-unpacked' -Recurse -File |
  Measure-Object Length -Sum

# Service worker vs index.html
Select-String -Path sw.js -Pattern 'i18n|pinyin'
Select-String -Path index.html -Pattern '<script'

# Karakter rusak
node -e "const fs=require('fs');const s=fs.readFileSync('js/youtube.js','utf8').split(/\n/)[263];console.log([...s].filter(c=>c.codePointAt(0)>127).map(c=>'U+'+c.codePointAt(0).toString(16).toUpperCase()).join(' '))"

# Secret hardcoded
git grep -n -I -E '(api[_-]?key|secret|token|password|BEGIN (RSA|OPENSSH|EC) PRIVATE KEY)'
```

Catatan: `npm ls` pada mesin audit mengembalikan `ELSPROBLEMS` karena `@vercel/analytics` tidak ada di `node_modules` lokal. Ini bukan kegagalan kode, melainkan ketidaksesuaian environment.

---

## Lampiran B — Berkas berubah, alasan, verifikasi, risiko residual

### Berkas berubah

- **`docs/audit/00-audit.md`** — baru. Satu-satunya perubahan yang ditulis oleh audit P0.
- **`PLAN.md`** dan **`CODE_OF_CONDUCT.md`** — berasal dari commit `da09764` di `origin/main` yang di-pull untuk membaca `PLAN.md`; bukan perubahan yang ditulis audit ini.

Tidak ada perubahan pada kode aplikasi, konfigurasi build, dependency, audio engine, atau perilaku playback.

### Alasan

P0 meminta audit read-only dengan keluaran berupa dokumen audit. Dokumen ini mencatat temuan, bukti file/perintah, risiko, dan pertanyaan terbuka agar pekerjaan P1+ dimulai dari fakta yang sama.

### Cara memverifikasi

```powershell
git status --short
# Harus hanya menampilkan direktori audit sebagai untracked:
# ?? docs/audit/

git status --short --untracked-files=all
# Harus menampilkan tepat satu berkas:
# ?? docs/audit/00-audit.md

git diff --stat
# Harus kosong (tidak ada perubahan file tracked)
```

Verifikasi tambahan yang tidak mengubah state:

```powershell
node --check js/app.js
node --check js/player.js
node --check electron/main.js
```

### Risiko residual

- Audit ini **statis**; tidak membuktikan perilaku runtime (pemutaran, EQ, updater, service worker) benar.
- Temuan keamanan `innerHTML` sudah diverifikasi satu per satu dan ditambah test XSS (`docs/audit/13-xss-escape.md`); tidak ditemukan jalur aktif.
- Ukuran build dapat berubah setelah `npm ci` bersih dan build ulang.
- Status legal/ToS sumber audio belum diverifikasi.
- `PLAN.md` sudah ada di root repo, tetapi `PLAN.md` masih berstatus draft dan beberapa angka/kondisinya perlu diperbarui dengan hasil audit ini (lihat Lampiran C).

---

## Lampiran C — Sinkronisasi dengan `PLAN.md`

`PLAN.md` v0.2 (4 Desember 2026, commit `da09764`) menyebut dirinya sebagai rancangan, bukan audit source code. Lampiran ini memetakan Phase 0 di `PLAN.md` ke temuan audit, mencatat koreksi faktual, dan menunjukkan konflik yang perlu diputuskan.

### C.1 Phase 0 — exit criteria vs audit

| Exit criteria `PLAN.md` | Status di audit ini | Bukti |
|---|---|---|
| Inventori dependency | Terisi: Electron 45.4.1, electron-builder 26.18.0, electron-updater 6.8.11, `@vercel/analytics` 2.0.1 (tidak terpasang lokal). | Bagian 1, 5; `package.json`, `package-lock.json` |
| Ukuran baseline | Terisi: installer 117,50 MiB, unpacked 360,80 MiB, `app.asar` 3,82 MiB, 55 locale 48,82 MiB. | Bagian 7 |
| Diagram runtime aktual | Terisi sebagai diagram teks di C.2. | Bagian 1, 3, 5 |
| Risiko kritis playback dan keamanan | Terisi: A2 (EQ tidak berlaku di iframe), S1 (CSP), S3 (root dev), R1–R10. | Bagian 2, 3, 9 |

### C.2 Diagram runtime (teks)

**Web (Vercel):**

```text
Browser
  index.html + js/*.js + css/*.css
  ├─ /api/search, /api/radio, /api/lossless, /api/health  → Vercel Functions
  │     ├─ InnerTube (youtubei.googleapis.com)
  │     ├─ Invidious (yt.chocolatemoo53.com)
  │     └─ Tracks (tracks.monochrome.st)
  ├─ <audio>  → file lokal/blob/FLAC/URL http (bisa masuk Web Audio/EQ)
  └─ YouTube IFrame API → audio YouTube (tidak masuk Web Audio/EQ)
```

**Desktop (Electron):**

```text
Electron main
  ├─ electron/server.js → 127.0.0.1:41730
  │     ├─ static: index.html, js, css, assets
  │     └─ /api/* → api/*.js (InnerTube, Invidious, Tracks)
  ├─ BrowserWindow (sandbox, contextIsolation, nodeIntegration=false)
  │     └─ preload.js → window.vinylDesktop (update API)
  └─ electron-updater → GitHub Releases
```

Perbedaan utama web vs desktop: desktop memakai server lokal dan bisa memakai resolver `proxy`; web memakai Vercel dan Invidious. UI-nya sama, runtime-nya berbeda.

### C.3 Koreksi faktual untuk `PLAN.md`

| Klaim di `PLAN.md` | Fakta audit | Rekomendasi |
|---|---|---|
| "Installer Windows sekitar 200 MB" | Installer 1.2.0 = **117,50 MiB** (123.209.588 byte); `win-unpacked` = 360,80 MiB. | Bedakan "installer" vs "setelah terpasang"; perbarui angka. |
| "Equalizer memakai API khusus" | EQ memakai **Web Audio API** native: `BiquadFilterNode` 10 pita, `DynamicsCompressorNode`, `ChannelSplitter/Merger` untuk mono. Tidak ada API EQ eksternal. | Perjelas DEC-005: yang dimaksud adalah graf Web Audio yang ada, bukan layanan pihak ketiga. |
| "Most Played dan Recently Played masih perlu disempurnakan" | Benar: `playCount` hanya lokal, `type: "top"` tanpa UI, riwayat 30 detik/500 entri. | Jadikan P1 dengan definisi play yang sama untuk web/desktop. |
| "Konten web dan desktop pada dasarnya sama" | UI sama; runtime berbeda (server lokal vs Vercel/Invidious). | Dokumentasikan perbedaan adapter. |
| "Fitur inti sebagian besar sudah ada" | Benar secara statis: impor, playlist, favorit, riwayat, online, FLAC, lirik, radio, unduhan, EQ, i18n, PWA, updater. | Tidak ada perubahan. |
| "Bukan tujuan: mengambil stream dari layanan yang tidak mengizinkan" | Jalur `proxy`/Invidious saat ini mengekstrak audio YouTube. | Konflik kebijakan; lihat C.4. |
| "Phase 0 audit ..." | Audit ini memenuhi sebagian besar exit criteria. | Tambahkan tautan ke `docs/audit/00-audit.md` di `PLAN.md`. |

### C.4 Konflik yang perlu diputuskan

`PLAN.md` menyatakan sebagai **bukan tujuan**: "Mengambil atau mengekstrak stream dari layanan yang tidak mengizinkannya." Namun kode saat ini memakai InnerTube/VISIONOS dan Invidious untuk mengambil audio YouTube. Ini bukan sekadar risiko teknis, tetapi risiko kepatuhan.

Pilihan yang tersedia:

1. **Konservatif**: jadikan YouTube IFrame API (resmi) sebagai default web; `proxy`/Invidious hanya untuk eksperimen/opt-in, dengan dokumentasi jelas. EQ untuk YouTube di web tidak aktif sampai ada jalur resmi yang same-origin.
2. **Pragmatis**: pertahankan `proxy`/Invidious sebagai fitur yang ada, tetapi tambahkan review legal, pembatasan, dan dokumentasi bahwa pengguna bertanggung jawab. Ini tidak menyelesaikan konflik dengan `PLAN.md`.
3. **Hapus**: hapus jalur ekstraksi dan andalkan IFrame API + file lokal/FLAC yang sah. Fitur paling bersih secara hukum, tetapi mengurangi kemampuan offline/unduhan YouTube.

Audit tidak memilih salah satu; keputusan ini perlu dibuat pemilik produk bersama review legal.

### C.5 Saran perubahan `PLAN.md` (dokumentasi, bukan kode)

- Perbarui angka installer/unpacked dengan baseline audit.
- Perjelas DEC-005 (Web Audio API, bukan API eksternal).
- Tambahkan tautan ke `docs/audit/00-audit.md` di bagian Phase 0.
- Tambahkan catatan konflik `proxy`/Invidious vs non-goal.
- Tambahkan keputusan pemilik produk 4 Desember 2026 (bagian 10.1) ke daftar keputusan.
- Pindahkan `PLAN.md` ke `docs/PLAN.md` atau perbarui referensi prompt agar konsisten.
