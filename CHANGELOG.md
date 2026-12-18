# Changelog

Semua perubahan penting pada proyek **Vinyl** dicatat di sini. Format mengikuti [Keep a Changelog](https://keepachangelog.com/id-ID/1.1.0/) dan penomoran versi memakai [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Diubah
- Daftar playlist sidebar kini disatukan ke dalam satu bagian **PLAYLIST** tunggal tanpa seksi `YOUTUBE` terpisah: setiap playlist impor menampilkan badge asal (`YT`, `Spotify`, `Apple`), langsung mengimpor lagunya saat dipilih di **Pilih playlist YouTube** sehingga terbuka instan tanpa jeda/duplikat, serta menyertakan aksi **Segarkan dari sumber** dan **Buka di sumber asli** di menu `•••`.

### Diperbaiki
- Mengurangi kegagalan intermiten *"Audio lagu YouTube tidak dapat diambil"* lewat deduplikasi request *in-flight* dan fallback antar-format audio di resolver `api/_lib.js`, refresh transparan URL `googlevideo` yang kedaluwarsa lebih awal di `api/stream.js`, pencarian kandidat audio alternatif otomatis untuk lagu playlist di `js/player.js`, serta fallback per-lagu ke pemutar YouTube resmi untuk mode `proxy` Desktop.

### Ditambahkan
- Pemilih playlist akun YouTube (**Pilih playlist YouTube**): pengguna kini dapat mencentang playlist mana saja yang ingin ditampilkan di sidebar (tidak otomatis memasukkan semua playlist non-musik), dan mengubah pilihan kapan saja dari tombol `+` di header **YOUTUBE** atau menu profil.
- Menu titik tiga (`•••`) seragam di semua playlist (sidebar **PLAYLIST**, sidebar **YOUTUBE**, kartu playlist, dan halaman detail) dengan aksi lengkap: Putar, Acak, Tambahkan ke antrean, Tambah/Segarkan, Buka di YouTube, Ganti nama, dan Hapus dari daftar.
- Impor playlist eksternal dari **YouTube / YouTube Music** (maks. 200 lagu), **Spotify** (publik, maks. 100 lagu), dan **Apple Music** (publik, maks. 100 lagu) lewat tautan atau ID playlist, dengan penyimpanan lagu online persisten di IndexedDB (`onlineTracks`).
- Integrasi **Akun YouTube opsional** (OAuth Device Flow baca-saja `youtube.readonly`) lewat tombol profil di pojok kanan atas topbar (mengikuti foto profil akun YouTube saat terhubung) dan **Pengaturan → Akun & Impor Playlist**, dengan dukungan environment variable server serta penerusan otomatis untuk aplikasi desktop.
- Status Discord Rich Presence di aplikasi desktop: lagu, artis, album, sampul (bila tersedia), dan progres putar tampil di profil Discord seperti Spotify, termasuk status jeda. Berjalan lewat IPC lokal tanpa dependency baru dan tanpa mengirim data ke internet. Application ID Vinyl sudah tertanam dan fitur aktif otomatis di aplikasi desktop, jadi pengguna tidak perlu membuat aplikasi atau mengisi ID; cukup pastikan **Activity Status** di Discord menyala. Bisa dimatikan di **Pengaturan → Discord**.
- Statistik aktivitas mendengarkan lokal per hari (diputar, selesai, dilewati, tingkat selesai) di halaman **Sering Diputar**, ikut tersimpan dalam cadangan JSON dan dihapus bersama data aplikasi.
- Kontrak inti lintas provider (`js/contracts.js`): daftar provider dan prefiks id, normalisasi Track/SourceRef/Playlist/PlayEvent, validasi antarmuka provider, model error pemutaran, dan delegasi aturan play count ke `PlaybackPolicy`.
- Skema dan validator manifest modul (`js/module-manifest.js`): whitelist field, permission dan cakupan domain, checksum, semver, serta pemeriksaan kompatibilitas Module API.
- Validator isi paket modul (`js/module-package.js`): path traversal, symlink, nama bentrok, batas ukuran/rasio kompresi, dan keberadaan entry point sebelum ekstraksi.
- Evaluator permission modul (`js/module-permissions.js`): pemisahan deklarasi manifest, grant pengguna, dan permintaan runtime; pencocokan domain dan ringkasan persetujuan.
- State machine lifecycle modul (`js/module-lifecycle.js`): tabel transisi resmi, keadaan terminal, riwayat transisi terbatas, dan pemulihan record tersimpan.
- Penyimpanan berkuota per modul (`js/module-storage.js`): namespace terpisah, serialisasi JSON, batas byte, dan isolasi data antar modul.
- Rencana pemasangan modul (`js/module-installer.js`): urutan manifest → isi paket → permission → lifecycle, plus helper start/ready/fail/disable/uninstall.
- Log per modul (`js/module-log.js`) dengan ring buffer dan redaksi token, serta health check berbatas waktu (`js/module-health.js`).
- Fondasi data rekap mendengarkan tahunan (`js/wrapped.js`): aktivitas per trek per hari, retensi 365 hari, batas 200 trek/hari dan 1,5 MiB, serta impor gabung yang idempoten.
- Integrasi Wrapped ke pemutar dan cadangan: jumlah putar/selesai/skip dan detik mendengarkan dicatat dari delta posisi audio (tahan seek, buffer, dan jeda), lalu ikut tersimpan di cadangan JSON dan dihapus bersama data aplikasi.
- Halaman **Wrapped** (`/wrapped`) berisi rekap tahunan: waktu mendengarkan, hari aktif, trek unik, tingkat selesai, grafik 12 bulan, serta peringkat trek, artis, dan album, dengan pemilih tahun.
- Peringkat trek di Wrapped bisa diklik (atau Enter/Spasi) untuk memutar daftar mulai dari trek itu; trek yang sudah tidak tersedia dilewati dan pengguna diberi tahu bila trek yang diklik hilang.
- Kartu berbagi Wrapped: tombol **Unduh kartu** membuat PNG 1080 × 1350 (dengan cadangan SVG) berisi tahun, menit mendengarkan, ringkasan, dan top 5 trek, sepenuhnya di perangkat tanpa unggahan.
- Tombol **Bagikan** pada kartu Wrapped memakai Web Share API (`navigator.share` dengan berkas PNG) bila didukung, dengan cadangan unduhan otomatis saat berbagi berkas tidak tersedia, dibatalkan, atau gagal dirender.
- Panel **Dibanding tahun lalu** di Wrapped: selisih menit, putaran, hari aktif, dan trek unik, plus pergerakan peringkat trek (naik, turun, tetap, atau baru). Panel hanya muncul bila tahun sebelumnya masih punya data; tidak ada perubahan skema penyimpanan.
- Kontrak RPC modul (`js/module-rpc.js`): pesan JSON berversi, batas 64 KiB, validasi request/response, id/metode/parameter, daftar metode, dan pemetaan metode ke permission.
- Host sandbox modul (`js/module-host.js`): verifikasi sumber dan token, origin opsional, validasi RPC sebelum permission, dispatch handler dengan timeout, batas 16 permintaan menunggu, penyaringan hasil JSON, logging, dan `destroy()`.
- Runtime sandbox modul (`js/module-sandbox.js`): handshake, pemasangan `window.vinyl.rpc()` tanpa token, impor entry point sebagai ES module dari Blob, pelaporan siap/gagal, dan penanganan error runtime.
- Loader sandbox modul (`js/module-loader.js`): iframe `sandbox="allow-scripts"` tanpa `allow-same-origin`, dokumen `srcdoc` ber-CSP ketat, boot satu kali, promise `ready` dengan timeout, `start()`, dan `destroy()` yang membersihkan iframe serta kanal RPC.
- E2E sandbox modul (`test/e2e/module-sandbox.spec.js`): membuktikan kode modul terisolasi dari DOM, `localStorage`, jaringan, dan token; RPC `ping`/`library.search` berhasil, metode tanpa permission ditolak, dan `destroy()` membersihkan iframe.
- Jembatan RPC modul (`js/module-bridge.js`): handler tepercaya untuk `library.search`, `library.getTrack`, `playlist.list`, `playlist.addTracks`, `player.getState`, `queue.add`, `lyrics.get`, `storage.*`, dan `network.fetch`, dengan validasi parameter, kuota penyimpanan, HTTPS tanpa kredensial, batas 256 KiB, dan timeout.
- `AM.Library.listPlaylists()`: daftar playlist salinan dangkal untuk konsumen luar tanpa membocorkan objek `state`.
- Runtime lifecycle modul (`js/module-runtime.js`): menghubungkan lifecycle `installed → starting → ready`, membuat jembatan dan sandbox, memverifikasi kanal dengan `ping`, menandai `failed` saat gagal, serta menghancurkan sumber daya dan berpindah ke `disabled` saat dihentikan.
- Registry modul terpasang (`js/module-registry.js`): simpan/baca manifest, grant, record lifecycle, dan entry point di object store IndexedDB `modules` yang terpisah dari perpustakaan; data divalidasi ulang saat dibaca, dengan batas 50 modul dan 5 MiB source. `AM.DB` naik ke versi 3 dan `clearAll()` tidak menghapus modul.
- Dialog permission modul (`js/module-prompt.js`): ringkasan izin dengan label, deskripsi, badge risiko, dan domain jaringan; pengguna bisa melepas izin sebelum menyetujui, dan hasilnya berupa grant siap disimpan lewat registry.
- Halaman pengelolaan modul (`/modules`, `js/module-page.js`): daftar modul terpasang, pasang dari folder lokal, aktif/nonaktif dengan sandbox, ubah izin, dan copot modul beserta data kecilnya; kartu menampilkan publisher, versi, entry point, dan status lifecycle.
- Manager runtime modul (`js/module-runtime-manager.js`): satu pemilik runtime per sesi dengan `start`/`stop`/`stopAll`, batas 3 modul aktif (maksimum keras 5), pemulihan record `ready`/`starting` yang tertinggal, dan persistensi record setiap transisi. Runtime tidak lagi mati saat pengguna pindah rute.
- Auto-start modul (`js/module-autostart.js`): modul yang ditandai pengguna lewat tombol **Mulai otomatis** dijalankan setelah boot, didahului pemulihan record, dengan toast ringkas dan tanpa menahan boot aplikasi. Modul tanpa `autoStart` tidak pernah dijalankan otomatis.
- Pemasangan modul dari ZIP (`js/module-archive.js`): pembaca ZIP tanpa dependency yang menolak ZIP64, multi-disk, symlink, enkripsi, rasio kompresi ekstrem, dan arsip terpotong; hanya manifest dan entry point yang di-inflate, dengan verifikasi CRC32.
- Pemasangan modul dari GitHub publik: URL repositori atau folder `/tree/<cabang>/<folder>` dibaca lewat REST API dan `raw.githubusercontent.com` tanpa token maupun kredensial, dengan batas 200 berkas/10 MiB dan pesan jelas saat kuota GitHub habis.
- Pratinjau isi paket di dialog izin: sumber (folder/ZIP/GitHub), jumlah dan ukuran berkas, serta maksimal delapan nama entry sebelum pengguna menyetujui.
- Detail diagnosis per modul di halaman `/modules`: kesehatan runtime (fase siap/ping), pemakaian penyimpanan per namespace, dan 20 entri log sesi terakhir, dengan tombol **Bersihkan data** dan **Bersihkan log**. Tidak ada data yang diunggah.
- Watchdog runtime modul (`js/module-watchdog.js`): kesalahan sandbox dihitung dalam jendela 60 detik; setelah 3 kesalahan modul dihentikan, iframe dibersihkan, dan record disimpan sebagai `failed` dengan pesan penyebab agar tidak terjadi restart loop diam-diam.
- Pemeriksaan kesehatan berkala (`js/module-runtime-manager.js`): host mengirim ping ke sandbox setiap 30 detik dengan timeout 5 detik; dua kegagalan berurutan menghentikan runtime dan menyimpan `failed`, sedangkan pemeriksaan dilewati saat tab tersembunyi agar iframe yang di-throttle tidak dianggap beku.
- Verifikasi checksum byte entry point saat pemasangan: manifest `sha256`/`sha512` dibandingkan dengan byte UTF-8 entry point sebelum modul disimpan; ketidakcocokan menolak pemasangan, dan ketiadaan WebCrypto menggagalkan verifikasi (fail-closed).

### Diubah
- Pemasangan modul memberlakukan aturan **satu berkas mandiri**: entry point yang memuat impor relatif atau paket ditolak lebih awal dengan pesan untuk membundel modul, karena registry dan sandbox hanya memuat satu entry point. Komentar tidak ikut diperiksa.
- Log host dan loader kini berbagi satu buffer per modul lewat `AM.ModuleLog.loggerFor()`, sehingga halaman diagnosis melihat seluruh kejadian sesi, bukan hanya milik salah satu lapisan.
- Loader meneruskan `vinyl-runtime-error` ke pengawas, dan runtime menyediakan `fail()` untuk berhenti dengan status `failed` (bukan `disabled`) saat watchdog aktif.
- Halaman `/modules` menerima folder, berkas ZIP, atau repositori GitHub publik; ketiganya memakai validasi manifest, isi paket, dan izin yang sama.
- Halaman `/modules` memakai manager runtime sesi yang sama dengan auto-start: pindah rute tidak menghentikan modul, dan status kartu dimuat ulang dari registry setiap kali runtime berubah.
- Registry modul menyimpan preferensi `autoStart` sebagai field aditif (schema tetap 1); entri lama tetap valid dan dianggap tidak auto-start.
- Host modul kini hanya merespons pesan `type: "request"`; handshake sandbox (`vinyl-sandbox-ready`, `vinyl-module-ready`, `vinyl-module-error`, `vinyl-runtime-error`) tidak lagi memicu respons error.
- CSP aplikasi desktop dan web menambahkan `blob:` pada `script-src` agar runtime sandbox bisa mengimpor entry point modul dari Blob; CSP ketat tambahan dipasang di dokumen `srcdoc`.
- Kebijakan sumber audio konservatif: web memakai pemutar resmi YouTube (iframe) secara default; proxy/Invidious hanya aktif bila operator menyalakan `VINYL_ALLOW_UNVERIFIED_STREAMING`, dan `/api/stream` serta `/api/download` menolak permintaan di web ketat. Desktop/lokal tetap memakai proxy audio sendiri untuk EQ.
- Unduhan audio di web resmi dinonaktifkan dengan pesan yang jelas; tombol unduh tidak lagi terlihat tersedia padahal endpoint-nya menolak.
- Rilis desktop mewajibkan code signing: workflow gagal bila sertifikat Windows atau sertifikat/notarisasi macOS tidak lengkap, dan installer Windows diverifikasi dengan Authenticode.

### Diperbaiki
- Sampul album lagu lokal kini diambil dari artwork yang tertanam di berkas audio itu sendiri (MP3 ID3v2 APIC/PIC, FLAC PICTURE dan METADATA_BLOCK_PICTURE, M4A covr, OGG/Opus Vorbis, WAV chunk id3), bukan gambar generatif. Urutan field blok gambar FLAC/Vorbis diperbaiki dan dukungan COVERART/COVERARTMIME ditambahkan.
- Lagu lama yang sudah terimpor otomatis dipindai ulang di latar belakang untuk mengambil sampul tertanam tanpa mengubah berkas audio; lagu dari cadangan yang belum punya berkas juga mengambil sampul saat file aslinya diimpor ulang.
- Saat sumber audio gagal di tengah lagu, percobaan format/engine/kandidat berikutnya melanjutkan dari posisi terakhir (mundur 1 detik) alih-alih memutar ulang dari awal.
- Pemasangan modul dari folder tidak lagi kehilangan daftar berkas: `FileList` disalin sebelum input dikosongkan, sehingga dialog izin dan penyimpanan modul berjalan.

## [1.2.0] - 2026-11-29

### Ditambahkan
- Antarmuka dua bahasa (English dan Indonesia) dengan pilihan bahasa di Pengaturan → Tampilan dan setup awal, default English, serta format tanggal, durasi, dan pengurutan yang mengikuti bahasa aktif.
- Info lisensi **GPL-3.0-or-later**, kode sumber, dan pemberitahuan pihak ketiga di Tentang serta berkas lisensi di bundel desktop.
- Dokumentasi lisensi dan kontribusi komunitas, template GitHub, Dependabot, dan konfigurasi repo.
- Header SPDX pada sumber proyek serta pemeriksaan CI ringan untuk sintaks JavaScript.

### Diperbaiki
- Label tombol putar pada baris lagu, sapaan larut malam, dan pesan toast (timer tidur, kualitas, album, serta antrean) kini ikut diterjemahkan dengan benar.

## [1.1.0] - 2026-11-23

### Diubah
- Nomor versi aplikasi dinaikkan ke 1.1.0; tidak ada perubahan aplikasi lain yang tercatat setelah v1.0.0.

## [1.0.0] - 2026-11-23

### Ditambahkan
- Pemutar musik web vanilla JavaScript dengan pencarian dan streaming YouTube, katalog FLAC lossless, lirik sinkron dan romanisasi.
- Unduhan audio langsung, perpustakaan lokal untuk MP3/FLAC/M4A/WAV/OGG, radio otomatis, antrean, timer tidur, tema, dan pintasan keyboard.
- Aplikasi desktop Electron untuk Windows dan macOS, pembaruan lewat GitHub Releases, dukungan PWA, onboarding, Audio Lab, dan clean URL.

### Diubah
- Pengaturan, tema, dan tampilan responsif dikembangkan untuk pengalaman web dan desktop.

### Diperbaiki
- Alur rilis Windows/macOS, tampilan mobile, dan fallback saat pemuatan media gagal.

[Unreleased]: https://github.com/ZakiMisuchaAndefi/Vinyl/compare/v1.2.0...HEAD
[1.2.0]: https://github.com/ZakiMisuchaAndefi/Vinyl/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/ZakiMisuchaAndefi/Vinyl/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/ZakiMisuchaAndefi/Vinyl/releases/tag/v1.0.0
