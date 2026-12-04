# Vinyl: Rencana Produk dan Pengembangan

Versi 0.2 | 4 Desember 2026 | Status: draft untuk umpan balik

Disusun ulang dari draft teknis v0.1 (3 Desember 2026).

## 1. Ringkasan

Vinyl adalah aplikasi musik dengan pengalaman yang sama di web dan desktop (Windows, macOS, Linux). Langkah berikutnya: memisahkan core player dari layanan eksternal, lalu menambah fitur lewat modul. Desktop tetap memakai Electron.

Dokumen ini menjelaskan apa yang mau dibangun, urutan pengerjaannya, apa yang sudah diputuskan, dan apa yang masih terbuka.

**Status dokumen.** Ini rancangan, bukan audit source code dan bukan spesifikasi final. Keterangan tentang kondisi saat ini berasal dari tim dan belum diverifikasi lewat audit repository. Dependency, API internal, dan build output dicek di Phase 0 sebelum ada perubahan.

## 2. Siapa membaca bagian mana

| Pembaca | Bagian yang relevan | Yang kami harapkan |
| --- | --- | --- |
| Responden | 1, 3, 4, 11, 15 | Tanggapan atas prioritas dan pertanyaan di bagian 15 |
| Teman / pengulas | 5 sampai 10, 13 | Koreksi teknis dan risiko yang terlewat |
| Kontributor | 6, 7, 10, 12, 14, 16 | Review kontrak, bantuan audit dan pengujian |

## 3. Kondisi saat ini

Semua poin di bawah berasal dari keterangan tim dan belum diverifikasi.

- Website: https://vinyl.my.id/home
- Repository: https://github.com/ZakiMisuchaAndefi/Vinyl
- Konten web dan desktop pada dasarnya sama.
- Fitur inti sebagian besar sudah ada.
- Most Played dan Recently Played masih perlu disempurnakan.
- Equalizer memakai API khusus.
- Installer Windows sekitar 200 MB.

## 4. Tujuan dan batasan

### Tujuan

1. Mempertahankan pengalaman inti yang sudah berjalan.
2. Memisahkan core player dari integrasi layanan eksternal.
3. Menyediakan modul resmi dan modul komunitas, dipasang lewat Module Store atau GitHub/ZIP manual.
4. Memakai satu model data musik agar lagu dari beberapa sumber tercatat konsisten.
5. Membuat build desktop yang terukur, aman, dan bisa dirilis berulang.
6. Memperbaiki data Recently Played dan Most Played.

### Bukan tujuan

- Mengganti Electron pada fase ini.
- Mengambil atau mengekstrak stream dari layanan yang tidak mengizinkannya.
- Menjanjikan bahwa semua layanan musik bisa diputar penuh lewat API.
- Memberi kode modul komunitas akses langsung ke Node.js atau filesystem.
- Menjadikan installer di bawah 50 MB sebagai syarat mutlak sebelum audit.
- Menulis ulang audio engine sebelum pengujian membuktikan yang sekarang tidak memadai.

### Prinsip

- Core kecil dan stabil. Integrasi yang tidak wajib menjadi modul opsional.
- Satu lagu, banyak referensi sumber.
- Permission eksplisit: modul hanya mendapat akses yang diminta, disetujui, dan benar-benar perlu.
- Provider bukan player. Mencari katalog, mengimpor playlist, menampilkan lirik, dan memutar audio adalah kemampuan yang berbeda.
- Web dan desktop berbagi domain logic. Perbedaan platform ada di adapter.
- Pengguna tidak dikunci. Library dan playlist bisa diekspor dalam format terdokumentasi.

### Pengguna dan kebutuhannya

| Kelompok | Kebutuhan utama |
| --- | --- |
| Pendengar | Pemutaran stabil, library rapi, pencarian, playlist, riwayat |
| Pengguna desktop | Media key, tray, notifikasi bila OS mendukung |
| Pengguna multi-platform | Data dan pengalaman yang konsisten |
| Pembuat modul | API stabil, dokumentasi, SDK, contoh, validasi |
| Pengelola Vinyl | Registry, moderasi, versi, distribusi, respons insiden |

## 5. Keputusan yang sudah diambil

| ID | Keputusan | Status |
| --- | --- | --- |
| DEC-001 | Desktop tetap Electron | Disepakati |
| DEC-002 | Platform sasaran: Windows, macOS, Linux | Disepakati |
| DEC-003 | Ada modul Official dan Community | Disepakati |
| DEC-004 | Instalasi lewat Module Store dan GitHub/ZIP manual | Disepakati |
| DEC-005 | EQ tetap memakai API khusus yang ada sampai audit selesai | Disepakati |
| DEC-006 | Modul opsional tidak dibundel ke installer utama | Arah rancangan |
| DEC-007 | Modul komunitas tidak mendapat akses Node.js langsung | Persyaratan keamanan |
| DEC-008 | Core memakai provider abstraction dan Track Model terpadu | Arah rancangan |

## 6. Arsitektur

Core aplikasi memegang domain logic. Adapter platform menangani kemampuan OS. Modul provider menangani integrasi yang sering berubah. Mulai dari modular monolith; backend tidak dipecah menjadi microservices sebelum ada kebutuhan operasional yang terukur.

### Lapisan

| Lapisan | Tugas |
| --- | --- |
| Presentation | UI, player controls, Module Store, permission prompt, pengaturan. Tidak memanggil Node.js atau API provider langsung. |
| Application/Core | Use case: play, queue, import playlist, pencarian, sinkronisasi, pencatatan riwayat. Memegang kontrak provider, bukan detail tiap layanan. |
| Domain | Track, Artist, Album, Playlist, PlaybackSession, PlayEvent, ProviderAccount, InstalledModule. Sebisa mungkin bebas dari Electron. |
| Module Runtime | Memuat dan memvalidasi manifest, memeriksa permission, mengatur lifecycle, mengisolasi eksekusi. |
| Platform Adapter | Filesystem terpilih, secure storage, URL eksternal, window, notifikasi, media key, tray, deep link, updater. |
| Infrastructure | HTTP client, database, cache, logging, telemetry opt-in, registry client, update service. |

### Batas tanggung jawab

| Komponen | Boleh | Tidak boleh |
| --- | --- | --- |
| UI | Memanggil use case, menampilkan status | Menyimpan token provider |
| Core | Mengatur workflow domain | Mengandung detail Electron |
| Provider module | Menyediakan kemampuan sesuai kontrak | Mengakses filesystem/OS tanpa permission |
| Permission Broker | Memeriksa dan memberi akses | Menyetujui permission otomatis |
| Electron main | Menjalankan operasi desktop yang diizinkan | Menjadi tempat business logic musik |
| Preload | Mengekspos API sempit dan tervalidasi | Mengekspos ipcRenderer atau require mentah |
| Store/Registry | Menyediakan metadata dan paket | Menjamin keamanan hanya dari label publisher |

### Platform adapter

Satu kontrak platform dipakai core: `openExternal`, `getAppVersion`, `getPlatformInfo`, `readUserSelectedFile`, `writeAppData`, `requestNotification`, `registerMediaControls`, `onDeepLink`, `getSecureCredential`, `setSecureCredential`.

Daftar ini akan disesuaikan dengan kemampuan web dan OS. Fitur yang tidak ada di browser tidak dipalsukan: adapter mengembalikan status unsupported secara eksplisit.

### Alur playback

1. UI meminta `play(trackId)`.
2. Core mengambil Track dan daftar `sourceRefs`.
3. Resolver memilih sumber berdasarkan ketersediaan, hak akses, preferensi, dan kebijakan provider.
4. Provider mengembalikan descriptor yang sah untuk diputar, atau status bahwa playback tidak didukung.
5. Playback Engine memulai media.
6. Player mengirim event state ke Core.
7. Activity Service mencatat event sesuai aturan play threshold.
8. UI memperbarui player dan riwayat.

Resolver tidak boleh mengakali batasan provider atau mengambil URL stream yang tidak disediakan secara sah.

### Kepemilikan data

- Vinyl memegang Track ID internal, playlist lokal, urutan queue, play event, dan preferensi.
- Provider memegang identitas akun, katalog, dan hak akses layanannya.
- `sourceRefs` hanya menyimpan identifier dan metadata rujukan, bukan salinan stream.
- Cache artwork dan metadata punya batas ukuran, TTL, dan mekanisme pembersihan.
- Token disimpan di secure storage sesuai platform, bukan di database library biasa.

## 7. Sistem modul

Fitur tambahan bisa dikembangkan tanpa mengubah core setiap kali ada provider atau visualizer baru. Instalasi lewat Module Store atau GitHub/ZIP manual.

### Jenis modul

| Jenis | Tugas |
| --- | --- |
| `source` | Menghubungkan katalog atau sumber yang sah |
| `importer` | Mengimpor playlist atau koleksi |
| `lyrics` | Mencari dan menampilkan lirik |
| `metadata` | Melengkapi metadata track, album, artist |
| `artwork` | Menyediakan artwork |
| `visualizer` | Visualisasi audio dari data yang diizinkan |
| `integration` | Integrasi non-provider, misalnya scrobbling atau fitur desktop |

Jenis modul tidak otomatis memberi permission. Kemampuan (capability) dan izin (permission) adalah dua hal yang berbeda.

### Manifest

Setiap paket modul membawa manifest dengan isi berikut. Skema final ditetapkan di Phase 2.

| Field | Isi |
| --- | --- |
| `schemaVersion`, `id`, `name`, `version` | Identitas dan versi paket |
| `apiVersion` | Rentang kompatibilitas Module API (semver) |
| `publisher` | id, nama, trust level |
| `type` | Satu atau lebih jenis modul |
| `entry` | Entry point di dalam root paket |
| `capabilities` | Kemampuan yang dinyatakan, misalnya lyrics.search |
| `permissions` | Nama, cakupan (misalnya domain), dan alasan |
| `platforms` | web, desktop |
| `license`, `repository` | Lisensi dan sumber kode |
| `checksum` | Algoritma dan nilai, dihitung dari artefak rilis dan diverifikasi saat instalasi |

### Lifecycle

Discovered, Validating, PermissionPending, Installed, Starting, Ready, Failed, Disabled, Updating, Uninstalled. Paket tidak valid atau ditolak pengguna berakhir di Rejected. Setiap transisi dicatat dan bisa didiagnosis.

### Isolasi runtime

Kode modul komunitas tidak boleh dijalankan dengan `import()` langsung di proses utama atau renderer tepercaya. Rancangan awal:

- Modul jalan di sandbox terpisah, idealnya iframe dengan batas origin dan permission yang jelas.
- Komunikasi lewat RPC berbasis pesan dengan validasi skema.
- Tidak ada akses ke `process`, `require`, `ipcRenderer`, filesystem, database, atau token.
- Host menyediakan API terbatas lewat broker.
- Ukuran pesan, frekuensi panggilan, waktu eksekusi, dan jumlah resource dibatasi.
- Semua input dan output divalidasi seperti data dari jaringan yang tidak tepercaya.

Di Electron, iframe saja tidak cukup untuk mengisolasi kode berbahaya dari sistem. Renderer harus dikonfigurasi aman, konten remote dipisah, dan operasi berprivilege tetap di main process dengan allowlist.

### Permission

`network` (domain yang boleh diakses), `library.read`, `playlist.read`, `playlist.write`, `player.read`, `queue.write`, `lyrics.read`, `lyrics.provide`, `metadata.provide`, `artwork.provide`, `storage.module` (penyimpanan terbatas per modul), `file.userSelected` (file yang dipilih pengguna sendiri).

Prompt permission menjelaskan alasan dan cakupan. Tidak ada izin generik seperti full access.

### Kontrak API provider

- Source: `search`, `getTrack`, `getAvailability`, `resolvePlayback` (hanya jika provider resmi mendukungnya).
- Importer: `canImport`, `preview`, `import`, `cancel`.
- Lyrics: `search`, `getLyrics`.
- Metadata: `lookup`, `enrich`.

Semua API asynchronous, bisa dibatalkan, punya timeout, dan mengembalikan error terstruktur. Tipe TypeScript dibakukan sebelum SDK dirilis.

### Module Store dan instalasi manual

Alur Module Store: ambil registry index, tampilkan info modul (publisher, versi, permission, lisensi, kompatibilitas), unduh paket, verifikasi checksum atau signature, validasi isi arsip, tampilkan prompt permission, pasang ke direktori terisolasi, jalankan health check.

Instalasi manual GitHub/ZIP:

- Hanya menerima format paket yang didukung dan punya manifest.
- Menolak path traversal, path absolut, symlink berbahaya, file berukuran ekstrem, dan archive bomb.
- Tidak menjalankan script instalasi dari ZIP.
- Menampilkan publisher dan status verifikasi dengan jelas.
- Paket tanpa signature tetap diperiksa checksum-nya dan diberi label unverified.

### Tingkat kepercayaan

- **Official:** diterbitkan dan ditandatangani tim Vinyl.
- **Verified Community:** publisher sudah melewati proses verifikasi.
- **Community / Unverified:** bisa dipasang setelah peringatan dan persetujuan pengguna.

Status verified bukan jaminan bebas bug atau bebas risiko. Tetap perlu mekanisme laporan, penarikan paket, dan revocation.

### Update dan kompatibilitas

- Semantic Versioning. Perubahan yang merusak kompatibilitas menaikkan major API version.
- Update bertahap: unduh, verifikasi, pasang berdampingan, health check, aktifkan. Jika gagal, kembali ke versi sebelumnya.
- Changelog dan minimum versi Vinyl disimpan.
- Modul yang tidak kompatibel tidak boleh diaktifkan paksa.

### SDK

Perintah yang direncanakan: `npm create vinyl-module`, `npm run dev`, `npm run validate`, `npm run test`, `npm run package`. Semuanya belum tersedia. SDK akan menyertakan types, test harness, mock host API, validator, dan contoh minimal tiap jenis modul.

## 8. Keamanan dan privasi

Vinyl menyentuh akun pihak ketiga, metadata library, riwayat mendengarkan, file lokal yang dipilih pengguna, dan kode dari komunitas. Karena itu keamanan modul dan token dirancang dari awal, bukan ditambahkan menjelang rilis.

### Ancaman dan kontrol

| Aset | Ancaman | Kontrol utama |
| --- | --- | --- |
| OAuth token | Dicuri lewat renderer atau log | Secure storage, token broker, redaksi di log |
| Library pengguna | Dibaca atau diekspor tanpa izin | Permission scope, data minimization |
| Sistem operasi | Modul menjalankan kode lokal | Sandbox, IPC allowlist, tanpa Node di renderer |
| Paket modul | Paket dimodifikasi | Checksum, signature, provenance |
| Registry | Publisher atau paket palsu | TLS, signing, revocation |
| Update | Supply-chain compromise | Verifikasi signature, staged rollout |
| Aktivitas pengguna | Pengumpulan data berlebihan | Transparansi, telemetry opt-in, retensi |

### Baseline Electron

- `nodeIntegration: false`, `contextIsolation: true`, `sandbox: true`, `webSecurity: true`.
- Content Security Policy yang ketat dan navigasi dibatasi ke origin yang perlu.
- Validasi `sender` pada setiap IPC handler.
- `ipcRenderer` tidak diekspos mentah. Preload hanya mengekspos fungsi spesifik.
- Konten remote tidak dibuka di renderer yang berprivilege.
- `shell.openExternal` hanya untuk URL tervalidasi dengan skema yang diizinkan.

Konfigurasi ini adalah titik awal dan perlu disesuaikan dengan versi Electron yang dipakai. Setiap handler tetap harus memvalidasi argumen, origin/frame, dan izin.

### Token dan OAuth

- Pakai flow OAuth yang sesuai jenis aplikasi dan ketentuan provider. Untuk aplikasi publik yang tidak bisa menyimpan client secret, pakai authorization code dengan PKCE bila didukung.
- Client secret tidak ditanam di frontend atau bundle desktop.
- Access dan refresh token tidak disimpan plaintext di localStorage. Simpan di secure storage OS atau backend token broker.
- Token disamarkan di log, crash report, analytics, dan pesan error.
- Pengguna bisa disconnect dan revoke. Credential lokal dihapus saat akun diputus.

### Data dan telemetry

Yang disimpan hanya yang diperlukan fungsi produk. Untuk tiap data harus jelas: apa yang disimpan, di mana, apakah disinkronkan, berapa lama, dan bagaimana pengguna mengekspor atau menghapusnya. Telemetry bertujuan jelas, minim, dan bisa dikendalikan pengguna. Daftar lagu dan riwayat putar tidak dikirim ke telemetry tanpa kebutuhan dan persetujuan yang tepat.

### Aturan untuk modul komunitas

- Permission default adalah deny.
- Akses jaringan lewat allowlist domain.
- Storage per modul dengan kuota.
- Host memvalidasi skema request dan response.
- Modul tidak membaca token provider dan tidak menyisipkan script ke halaman utama.
- Modul bisa dinonaktifkan tanpa menghapus data library pengguna.
- Modul berbahaya bisa dicabut (revoke).

### Validasi paket ZIP

Ukuran arsip dan jumlah file; path traversal, path absolut, symlink, hardlink; nama file ganda atau ambigu; skema dan versi manifest; entry point di dalam root paket; checksum dan signature; ukuran hasil ekstraksi (archive bomb); tidak ada script instalasi yang berjalan otomatis.

### Respons insiden modul

Hentikan distribusi versi bermasalah, tandai revoked, cegah instalasi baru, tampilkan peringatan ke pengguna terdampak, sediakan disable dan rollback, catat indikator kompromi dan dampaknya, lalu rilis perbaikan dengan catatan yang jelas.

## 9. Integrasi musik

Empat hal dipisahkan: autentikasi akun, akses katalog, impor koleksi, dan playback. Berhasil menghubungkan akun tidak berarti Vinyl berhak atau mampu memutar semua konten layanan itu.

### Kemampuan provider

| Capability | Arti | Catatan |
| --- | --- | --- |
| `account.connect` | Menghubungkan akun pengguna | OAuth atau mekanisme resmi |
| `catalog.search` | Mencari katalog | Tidak sama dengan playback |
| `track.metadata` | Membaca metadata track | Ada batas API |
| `playlist.read` | Membaca playlist | Mungkin perlu scope atau entitlement |
| `playlist.import` | Mengimpor daftar lagu ke Vinyl | Simpan hasil pencocokan dan sumbernya |
| `playback.control` | Mengontrol playback resmi | Tergantung provider dan entitlement |
| `playback.resolve` | Mendapat playback descriptor resmi | Tidak boleh mengekstrak stream terlarang |

Setiap modul hanya menyatakan kemampuan yang benar-benar didukung dan sudah diuji.

### Account Manager

Satu titik untuk memulai dan menyelesaikan OAuth, menangani callback/deep link, menyimpan credential, refresh token bila diizinkan, memeriksa status koneksi, disconnect dan revoke, serta memetakan akun ke provider ID. Modul tidak menyimpan credential sendiri. Host memberi handle atau sesi terbatas, bukan token mentah.

### Spotify

- Pakai dokumentasi dan API resmi. Untuk public client, evaluasi Authorization Code with PKCE.
- Minta scope seminimal mungkin.
- Pisahkan import playlist dari playback.
- Tangani rate limit, pagination, track tidak tersedia, pembatasan market, dan perubahan API.
- Web API tidak dianggap memberi akses bebas untuk memutar semua track.

### Apple Music

- Evaluasi MusicKit dan dokumentasi Apple yang berlaku.
- Pisahkan developer token dan user authorization.
- Tinjau kebutuhan entitlement, dukungan platform, dan ketentuan penggunaan.
- Private key Apple tidak disimpan di client.
- Playback hanya lewat jalur yang didukung Apple dan sesuai hak pengguna.

### Track Model terpadu

Track internal tidak memakai ID satu provider sebagai primary key. ISRC membantu pencocokan, tetapi tidak selalu ada dan tidak selalu unik untuk tiap edisi atau versi.

```ts
interface SourceRef {
  providerId: string;
  providerTrackId: string;
  availability: 'available' | 'unavailable' | 'unknown';
  capabilities: string[];
  matchedAt?: string;
  confidence?: number;
}

interface Track {
  id: string;                 // ID internal Vinyl
  title: string;
  artists: Array<{ id?: string; name: string }>;
  album?: { id?: string; title: string };
  durationMs?: number;
  isrc?: string;
  sourceRefs: SourceRef[];
  createdAt: string;
  updatedAt: string;
}
```

### Alur impor playlist

1. Pengguna memilih provider dan playlist.
2. Account Manager memeriksa koneksi dan scope.
3. Importer mengambil metadata dengan pagination.
4. Preview menampilkan jumlah track, duplikat, dan item yang tidak tersedia.
5. Matching service mencocokkan lewat ISRC bila ada, lalu metadata yang sudah dinormalisasi.
6. Hasil dengan confidence rendah ditandai untuk di-review pengguna.
7. Pengguna menyetujui impor.
8. Vinyl menyimpan playlist beserta source reference.
9. Laporan impor menunjukkan matched, unmatched, skipped, dan failed.

Track tidak diganti diam-diam dengan versi yang berbeda. Alasan pencocokan disimpan, dan hasil ambigu bisa di-review.

### Lirik, metadata, artwork

- Setiap provider mengembalikan atribusi, URL sumber, lisensi atau ketentuan bila relevan, timestamp, dan confidence.
- Lirik punya batasan wilayah, hak cipta, dan aturan tampilan. Tidak semua lirik boleh disimpan permanen.
- Artwork menyimpan sumber dan kebijakan cache.
- Penggabungan metadata mempertahankan provenance supaya konflik bisa dijelaskan.
- Metadata pilihan pengguna tidak ditimpa tanpa konfirmasi atau aturan prioritas yang eksplisit.

### EQ dan audio pipeline

Integrasi baru mempertahankan kontrak EQ yang ada sampai audit membuktikan perlu diubah. Sebelum menambah efek audio: petakan jalur audio web dan desktop; uji sample rate, jumlah channel, latency, clipping, dan pergantian device; tentukan apakah efek berjalan sebelum atau sesudah volume normalization; dokumentasikan fallback bila API atau codec tidak tersedia.

### Activity tracking

Recently Played mengurutkan berdasarkan waktu event yang sah. Most Played dihitung dari agregasi event yang sudah dideduplikasi, bukan jumlah klik. Aturan berikut harus diputuskan dan berlaku sama di web dan desktop:

- kapan sebuah play dihitung (ambang durasi atau persentase lagu);
- cara memperlakukan skip di awal lagu;
- apakah replay dalam sesi yang sama dihitung terpisah;
- cara mencegah event ganda;
- cara sinkronisasi event offline;
- cara pengguna menghapus riwayat.

## 10. Desktop: ukuran, packaging, rilis

### Ukuran installer

Installer Windows saat ini sekitar 200 MB. Target ideal sebelumnya di bawah 50 MB. Keputusan saat ini: optimasi Electron dulu, dengan target awal 150 sampai 180 MB sebagai hipotesis, bukan janji. Angka final ditetapkan setelah audit dan pengukuran.

Yang diukur terpisah: installer yang diunduh, ukuran setelah terpasang, ukuran update/delta, ukuran cache dan data pengguna, serta ukuran paket tiap OS dan arsitektur. Ukuran dipengaruhi runtime Electron, dependency produksi, native module, FFmpeg dan binary media, locale, aset, dan target installer.

### Audit sebelum optimasi

Catat ukuran `node_modules` dan dependency produksi, dependency yang hanya untuk development, folder build/unpacked, `app.asar` dan `app.asar.unpacked`, binary native (`.node`, FFmpeg, codec, helper, DLL), locale Chromium, font, gambar, video, demo, source map, arsitektur dalam satu installer, dan ukuran output tiap target.

FFmpeg, codec, locale, dan native module tidak dihapus sebelum semua format audio dan fitur yang memakainya diuji.

### Urutan optimasi

1. Pisahkan dependency development dan production dengan benar.
2. Hapus dependency mati setelah pemeriksaan statis dan runtime.
3. Satu arsitektur per installer bila universal tidak diperlukan.
4. Jangan bundel modul komunitas atau integrasi opsional. Unduh lewat Module Store saat pengguna memilih.
5. Audit binary multimedia dan locale, hapus hanya yang terbukti tidak dipakai.
6. Optimalkan gambar dan font, buang aset tak terpakai.
7. Pakai ASAR untuk pengemasan, bukan sebagai klaim proteksi keamanan.
8. Uji level kompresi di pipeline build. Level maximum belum tentu menghemat banyak.
9. Pisahkan full installer dari incremental update.

Installer utama hanya berisi core Vinyl, runtime Electron, dependency produksi wajib, aset UI esensial, dan komponen audio yang diperlukan untuk playback dasar. Fungsi inti tidak dipindah ke unduhan opsional tanpa fallback yang jelas.

### Format per platform

| OS | Format awal | Perlu diperhatikan |
| --- | --- | --- |
| Windows | NSIS `.exe` | x64/arm64 sesuai dukungan, code signing |
| macOS | `.dmg` + `.zip` untuk update | Intel dan Apple Silicon, signing, notarization |
| Linux | AppImage dan/atau `.deb` | Library sistem, baseline distro, arsitektur |

Ukuran antar format tidak dibandingkan langsung kecuali sudah jelas dependensi sistem mana yang dibundel dan mana yang disediakan OS.

### Auto update

- Channel stable dan beta yang jelas.
- Validasi signature dan metadata rilis.
- Staged rollout dan jalur rollback atau recovery.
- Data pengguna tidak dihapus saat uninstall atau update secara default.
- Perubahan skema database dan migrasinya didokumentasikan.
- Versi aplikasi, OS, arsitektur, dan hasil update dicatat untuk diagnosis, sesuai kebijakan privasi.

### CI/CD

Runner native per OS: Windows untuk installer Windows, macOS untuk DMG/ZIP dan notarization, Linux untuk AppImage/DEB. Tiap pipeline: checkout commit yang sama, install dari lockfile, lint, typecheck, unit dan integration test, build, sign/notarize bila perlu, smoke test, hitung SHA-256 dan ukuran artefak, upload artefak dan release notes.

### Syarat rilis

Rilis tidak dipromosikan jika regresi playback belum lolos, signature atau metadata paket tidak valid, update dari versi sebelumnya gagal, migrasi data merusak library atau playlist, baseline keamanan renderer menurun, atau ukuran artefak melewati batas tanpa review.

## 11. Roadmap

Pekerjaan dilakukan bertahap. Module Store tidak dibangun sebelum format manifest, permission, batas runtime, dan lifecycle disepakati. SDK publik tidak dirilis sebelum API stabil dan test harness tersedia. Jadwal belum ditetapkan; dibuat setelah Phase 0 selesai dan ukuran pekerjaannya diketahui.

| Phase | Hasil | Exit criteria |
| --- | --- | --- |
| 0. Audit repository dan produk | Baseline teknis yang bisa diverifikasi: audit package.json, lockfile, main/preload, renderer, IPC, audio pipeline, EQ, storage, ukuran build | Inventori dependency, ukuran baseline, diagram runtime aktual, risiko kritis playback dan keamanan terdokumentasi |
| 1. Kontrak inti | Track, SourceRef, Playlist, PlayEvent, provider interface, platform adapter, error model, aturan play count | Kontrak direview, unit test ada, core tidak mengimpor API Electron |
| 2. Fondasi modul | Skema manifest, validator paket, permission broker, storage modul, state machine lifecycle, logging, health check | Modul invalid ditolak, prompt permission berfungsi, enable/disable berjalan, crash modul tidak menjatuhkan core |
| 3. Isolasi runtime dan SDK | Sandbox host, RPC schema, API bridge, mock host, SDK types, CLI, modul contoh | Tidak ada akses Node langsung, request tanpa permission ditolak, tes pesan rusak lolos, dokumentasi cukup untuk membuat modul contoh |
| 4. Modul resmi | Urutan: Local Source, Spotify Playlist Importer, Lyrics, Metadata/Artwork, Visualizer, integrasi lain setelah review legal dan API | Per modul: capability terdokumentasi, permission minimum, terms ditinjau, rate limit dan error handling, integration test, privacy review |
| 5. Module Store | Registry index, profil publisher, unduhan paket, checksum/signature, install/update/uninstall, label trust, moderasi dan revoke, instalasi manual | Paket yang dimodifikasi ditolak, ZIP traversal ditolak, rollback berfungsi, status trust terlihat sebelum instalasi |
| 6. Hardening rilis desktop | Optimasi paket, signing/notarization, auto update, integrasi OS, smoke test tiga OS, crash reporting dengan kontrol privasi | Rilis bisa direproduksi, update dan rollback lolos, matriks playback lintas OS lolos, ukuran installer sesuai budget yang disetujui |

### Prioritas

| Prioritas | Item | Alasan |
| --- | --- | --- |
| P0 | Audit repository dan regresi playback | Mengurangi risiko sebelum perubahan besar |
| P0 | Baseline keamanan Electron | Melindungi akun dan sistem pengguna |
| P1 | Kontrak Track dan source | Fondasi multi-provider |
| P1 | Activity tracking | Menyelesaikan Recently dan Most Played |
| P1 | Manifest dan lifecycle modul | Fondasi ekosistem |
| P1 | Sandbox dan permission broker | Syarat modul komunitas |
| P2 | Modul resmi | Membuktikan arsitektur |
| P2 | Module Store | Distribusi modul |
| P2 | Instalasi manual ZIP/GitHub | Jalur developer dan power user |
| P3 | SDK/CLI publik dan portal publisher | Ekosistem jangka panjang |

### Manajemen perubahan

Setiap phase menghasilkan pull request terpisah, test plan, catatan migrasi, changelog, dokumentasi API, dan rollback plan untuk perubahan data atau runtime. Perubahan audio, storage, runtime modul, dan packaging tidak digabung dalam satu pull request besar.

## 12. Pengujian dan kualitas

Pengujian menilai pengalaman nyata pengguna, bukan hanya apakah build berhasil. Playback dan data library adalah jalur kritis.

### Jenis pengujian

- Unit: resolver, matching, permission evaluator, lifecycle, statistik.
- Component: kontrol player, preview impor, prompt permission.
- Integration: API provider, storage, RPC modul, updater.
- End-to-end: instalasi, login, playback, impor, update, uninstall.
- Security: paket rusak, bypass permission, validasi IPC, percobaan keluar dari sandbox.
- Compatibility: OS, arsitektur, codec, perangkat audio, ketersediaan provider.

### Matriks regresi playback

- Format MP3, WAV, FLAC, M4A/AAC (sesuai dukungan aktual).
- Playback lokal dan remote/provider yang sah.
- Play, pause, resume, seek, next, previous.
- Reorder queue, repeat, shuffle.
- Background playback.
- Ganti device dan output terputus.
- Volume, normalization, EQ.
- Perubahan sample rate dan channel.
- Pemulihan saat jaringan putus.
- App suspend dan resume.
- Media key dan kontrol notifikasi bila OS mendukung.

Catat OS, versi Electron, format, codec, output audio, dan hasilnya.

### Pengujian lain

- **Modul:** manifest valid/invalid, versi API tidak cocok, permission hilang atau dicabut, host di luar allowlist, payload RPC rusak, request flood, timeout, cancel, crash modul, update gagal dan rollback, ZIP traversal, archive bomb, checksum tidak cocok, entry point hilang.
- **Impor playlist:** playlist kosong dan besar (pagination), duplikat, track dihapus atau tidak tersedia, judul sama tapi versi beda, ISRC ada atau tidak, timeout dan rate limit, cancel saat impor, retry tanpa duplikasi, preview konsisten dengan hasil akhir.
- **Activity tracking:** event hanya tercatat sesuai ambang play, pause/resume dan seek tidak membuat play baru, retry tidak menggandakan event, event offline tersinkron, urutan Recently Played benar, Most Played sesuai periode dan aturan deduplikasi, timezone dan clock skew tertangani.
- **Rilis desktop (tiap OS):** instalasi baru, upgrade dari versi sebelumnya, downgrade/recovery bila didukung, uninstall tanpa menghapus data, file association bila ada, deep link/OAuth callback, update terputus, cek signature/notarization, kondisi disk penuh dan permission.

### Kriteria siap rilis

Sebuah fitur siap rilis jika kriteria produknya terpenuhi, tidak ada bug P0/P1 terbuka, log dan telemetry tidak membocorkan credential, dokumentasi pengguna dan developer diperbarui, upgrade dan rollback sudah diuji, serta aksesibilitas dan navigasi keyboard diuji pada UI yang relevan.

### Checklist rilis

- [ ] Versi dan changelog benar
- [ ] Lockfile ter-commit
- [ ] Lint, typecheck, test lulus
- [ ] Regresi playback lulus
- [ ] Pemeriksaan keamanan lulus
- [ ] Paket tiap OS berhasil dibuat
- [ ] Signature dan checksum valid
- [ ] Ukuran installer dicatat
- [ ] Jalur upgrade diuji
- [ ] Release notes dan known issues tersedia
- [ ] Rencana rollback dan revoke siap

### Metrik keberhasilan

Baseline tiap metrik diukur sebelum rilis. Angka target final tidak ditetapkan sebelum baseline dan uji pengguna.

crash-free sessions; keberhasilan memulai dan melanjutkan playback; waktu startup dan waktu membuka library; jumlah error provider per integrasi; keberhasilan impor playlist dan jumlah item yang cocok; persentase modul yang lolos validasi; ukuran installer, ukuran instalasi, dan ukuran update; tingkat kegagalan update dan rollback; kelengkapan event Recently Played dan akurasi Most Played.

## 13. Risiko utama

| Risiko | Dampak | Mitigasi |
| --- | --- | --- |
| Playback rusak saat refactor | Pengalaman inti turun | Audit Phase 0, matriks regresi, tidak menulis ulang audio engine tanpa bukti |
| Modul komunitas berbahaya | Akun atau sistem pengguna terancam | Sandbox, permission default deny, signing, revoke |
| Token bocor | Akun provider diambil alih | Secure storage, PKCE, redaksi log, tanpa client secret di bundle |
| Ketentuan atau API provider berubah | Integrasi berhenti atau melanggar terms | Review legal dan API per modul, capability yang jujur, cek ulang dokumentasi sebelum implementasi |
| Target ukuran installer terlalu ambisius | Menghapus komponen yang dibutuhkan playback | Ukur dulu, target sebagai hipotesis, uji semua format sebelum menghapus binary |
| Definisi play count berbeda antara web dan desktop | Most Played tidak akurat | Satu aturan di domain layer, dites di kedua platform |
| Satu pull request raksasa | Sulit direview dan di-rollback | Pull request per phase |

## 14. Pertanyaan terbuka

Jawabannya diambil dari audit repository (Phase 0) atau dari keputusan tim.

**Desktop**

- Versi Electron dan electron-builder yang dipakai?
- Installer saat ini NSIS, portable, atau format lain?
- Apakah x64 dan arm64 digabung?
- Apakah ada binary FFmpeg atau codec tambahan? Seberapa besar `app.asar.unpacked`?
- Bagaimana konfigurasi BrowserWindow, preload, sandbox, dan IPC sekarang?

**Audio**

- Engine apa yang menangani playback: HTMLMediaElement, Web Audio API, native module, atau kombinasi?
- Bagaimana API EQ terhubung ke output?
- Format apa yang benar-benar didukung per OS?
- Apakah media key dan background playback sudah ada?

**Data**

- Di mana library dan playlist disimpan? Apakah ada database dan versi skema?
- Apakah ada cloud sync?
- Bagaimana backup, ekspor, dan migrasi data?

**Integrasi**

- Provider mana yang sudah terhubung, dan bagaimana OAuth flow serta callback-nya?
- Di mana token disimpan? Apakah ada backend yang memegang client secret?
- Apa batas legal dan API tiap provider?

**Produk dan operasional**

- Module Store memakai registry milik Vinyl atau GitHub Releases?
- Siapa yang boleh menerbitkan Official Modules? Bagaimana review Community Modules?
- Apakah modul berbayar atau donasi masuk scope?
- Apakah telemetry dipakai, dan bagaimana opt-in/opt-out-nya?

### Belum boleh dikunci

Bahasa runtime modul (JavaScript saja atau lebih luas); sandbox final dan tingkat isolasinya; bentuk registry dan hosting paket; sistem signature publisher; batas ukuran paket dan resource modul; strategi token broker per provider; skema sinkronisasi riwayat; target ukuran installer final per OS; format Linux yang wajib didukung; macOS universal atau paket terpisah Intel/Apple Silicon.

### Format catatan keputusan baru

ID dan tanggal, konteks masalah, opsi yang dipertimbangkan, keputusan, alasan, konsekuensi dan risiko, owner, status (proposed, accepted, superseded).

## 15. Umpan balik yang kami cari

Untuk responden dan teman yang membaca dokumen ini, tanggapan atas pertanyaan berikut paling membantu menentukan prioritas:

1. Dari fitur yang direncanakan (modul, impor playlist, lirik, visualizer, statistik pemutaran), mana yang paling kamu butuhkan?
2. Layanan musik apa yang kamu pakai sehari-hari, dan apa yang ingin kamu bawa ke Vinyl?
3. Kalau kamu memakai Recently Played atau Most Played: apa yang terasa salah atau kurang?
4. Platform apa yang kamu pakai (Windows, macOS, Linux, web)? Apakah ukuran installer 150 sampai 200 MB mengganggu?
5. Apakah kamu mau memasang modul komunitas? Informasi apa yang kamu butuhkan di prompt permission sebelum menyetujui?
6. Apakah kamu nyaman dengan telemetry opt-in? Data apa yang tidak boleh dikirim?
7. Ada bagian dokumen ini yang tidak jelas, keliru, atau terlewat?

## 16. Cara berkontribusi

Proses kontribusi resmi belum ditulis. Usulan jalurnya:

**Sekarang (Phase 0 dan 1)**

- Review dokumen ini dan kontrak yang diusulkan (Track, SourceRef, provider interface, platform adapter).
- Uji playback di OS dan perangkat berbeda, lalu laporkan hasilnya dengan format: OS, versi Electron, format file, codec, output audio, hasil.
- Laporkan bug di playback, Recently Played, dan Most Played.
- Bantu audit: ukuran dependency, binary, dan konfigurasi keamanan Electron.

**Nanti (setelah Phase 3)**

- Membuat modul memakai SDK dan modul contoh.
- Mengirim modul ke Module Store setelah proses verifikasi publisher tersedia.

**Aturan kerja**

- Satu perubahan, satu pull request. Perubahan audio, storage, runtime modul, dan packaging tidak digabung.
- Setiap pull request menyertakan test plan dan catatan migrasi bila menyentuh data.
- Struktur folder yang diusulkan di lampiran hanya target konseptual. Folder tidak dipindah sebelum struktur aktual diperiksa.

## Lampiran

### A. Model error

Kode: `AUTH_REQUIRED`, `PERMISSION_DENIED`, `NOT_SUPPORTED`, `NOT_FOUND`, `RATE_LIMITED`, `NETWORK_ERROR`, `TIMEOUT`, `INVALID_RESPONSE`, `INCOMPATIBLE_VERSION`, `MODULE_FAILED`.

Field: `code`, `message`, `retryable`, dan opsional `providerId`, `moduleId`, `correlationId`. Pesan untuk pengguna tidak boleh berisi token, header sensitif, atau stack trace internal.

### B. Event bus awal

`player:state-changed`, `player:track-changed`, `player:playback-error`, `activity:play-qualified`, `library:track-updated`, `playlist:import-progress`, `module:state-changed`, `module:permission-requested`, `account:connection-changed`.

Setiap event punya skema, versi, timestamp, dan correlation ID bila relevan. Tidak ada event global tanpa owner atau kontrak.

### C. Struktur repository (usulan)

```
vinyl/
  src/
    app/
    core/        playback, library, playlists, activity, providers
    domain/      track, artist, album, events
    modules/     manifest, runtime, permissions, lifecycle, registry, storage
    platform/    web, desktop
    shared/
  electron/      main, preload
  modules/official/
  tests/
  docs/
```

### D. Mengukur ukuran installer (PowerShell)

```
Get-ChildItem ./dist -File -Recurse |
  Sort-Object Length -Descending |
  Select-Object -First 30 FullName,
    @{Name='MB';Expression={[math]::Round($_.Length / 1MB, 2)}}
```

Path disesuaikan dengan output build aktual.

### E. Referensi

- Electron Security: https://www.electronjs.org/docs/latest/tutorial/security/
- electron-builder: https://www.electron.build/docs/
- electron-builder targets: https://www.electron.build/docs/targets/
- electron-builder NSIS: https://www.electron.build/v26/docs/nsis/
- electron-builder contents/ASAR: https://www.electron.build/docs/contents/
- Spotify Authorization Code with PKCE: https://developer.spotify.com/documentation/web-api/tutorials/code-pkce-flow
- Apple MusicKit: https://developer.apple.com/musickit/

Kebijakan, endpoint, scope, dan entitlement provider bisa berubah. Periksa dokumentasi terbaru sebelum implementasi.
