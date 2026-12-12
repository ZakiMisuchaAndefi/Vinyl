# Phase 3 — Auto-start dan pemulihan runtime modul

Tanggal: 11 Desember 2026
Status: selesai (preferensi per modul, manager sesi, pemulihan record)

## 1. Masalah

Setelah halaman `/modules` selesai, runtime modul masih dimiliki controller
halaman. Dua akibatnya:

1. modul mati setiap kali pengguna pindah rute, sehingga status berubah tanpa
   tindakan pengguna;
2. tidak ada cara menjalankan modul saat Vinyl dibuka, dan record `ready` dari
   sesi sebelumnya tertinggal sebagai status palsu ("Siap diaktifkan") karena
   sandbox-nya sudah hilang saat halaman dimuat ulang.

Selain itu belum ada batas jumlah modul aktif, sehingga beberapa modul berat
bisa membuat beberapa sandbox sekaligus.

## 2. Perubahan

| Berkas | Perubahan |
|---|---|
| `js/module-runtime-manager.js` (baru) | `AM.ModuleRuntimeManager`: satu Map runtime per sesi, `start`, `stop`, `stopAll`, `recover`, `autoStart`, `setAutoStart`, `subscribe`, batas `maxActive` (bawaan 3, maksimum 5), dan persistensi record tiap transisi. |
| `js/module-autostart.js` (baru) | `AM.ModuleAutoStart.start()`: jalankan `recover()` lalu `autoStart()`, laporkan hasil lewat toast ringkas, dan hanya berjalan sekali per sesi. |
| `js/module-registry.js` | Field aditif `autoStart` pada entri (schema tetap 1; entri lama dianggap mati), API `setAutoStart(id, enabled)`, dan preferensi dipertahankan saat `save`, `setGrants`, serta `updateRecord`. |
| `js/module-page.js` | Memakai manager sesi bersama (bukan Map lokal), tombol **Mulai otomatis** per kartu, subscribe ke perubahan manager, dan tidak lagi menghentikan runtime saat pindah rute. |
| `js/app.js` | Setelah rute pertama dirender, boot memanggil `AM.ModuleAutoStart.start()` tanpa ditunggu sehingga boot aplikasi tidak tertahan sandbox. |
| `index.html` | Script `module-runtime-manager.js` dan `module-autostart.js` sebelum halaman modul. |
| `css/content.css` | Gaya tombol toggle **Mulai otomatis** (`aria-pressed`, titik status, fokus). |
| `js/i18n.js` | Terjemahan label auto-start, batas modul, dan toast. |
| `sw.js` | Precaching dua berkas baru; versi cache naik ke `vinyl-v33`. |

Tidak ada dependency baru dan tidak ada perubahan skema penyimpanan yang
memutus data lama.

## 3. Alur

1. Boot aplikasi merender rute lebih dulu, lalu memanggil
   `AM.ModuleAutoStart.start()`.
2. `recover()` membaca daftar modul dan mengubah record `ready` atau `starting`
   menjadi `disabled` dengan catatan "pemulihan setelah muat ulang".
3. `autoStart()` memilih modul dengan `autoStart === true`, melewati modul
   `permission-pending`, state yang tidak bisa dijalankan (`updating`), dan
   modul di atas batas aktif, lalu memanggil `manager.start()` berurutan.
4. `manager.start()` memakai registry sebagai sumber kebenaran, memulihkan
   `ready`/`starting` bila perlu, membuat `AM.ModuleRuntime`, menunggu
   `start()` sampai ping sandbox berhasil, lalu menyimpan runtime di Map sesi.
5. Halaman `/modules` memakai manager yang sama. Saat runtime aktif/berhenti,
   manager memberi sinyal dan halaman memuat ulang daftar dari registry.
6. Tombol **Mulai otomatis** hanya menyimpan preferensi; modul mulai berjalan
   pada pembukaan Vinyl berikutnya. Untuk menjalankan sekarang, pengguna tetap
   memakai tombol **Aktifkan**.

## 4. Batas dan keamanan

- Maksimum 3 modul aktif bersamaan (dapat diturunkan lewat opsi manager,
  maksimum keras 5). Permintaan di atas batas ditolak dengan kode `limit`.
- Modul tanpa `autoStart` tidak pernah dijalankan otomatis. Preferensi hanya
  bisa diubah lewat halaman modul, dan halaman tetap menampilkan izin.
- Semua eksekusi tetap melalui `AM.ModuleRuntime` dan iframe
  `sandbox="allow-scripts"` tanpa `allow-same-origin`; manager tidak
  mengeksekusi kode modul sendiri.
- `start()` mencegah dua runtime untuk modul yang sama (guard `pending`),
  menyimpan state `failed` secara eksplisit saat start gagal, dan tidak
  menelan kegagalan penyimpanan.
- `stop()` merapikan record `ready` yang tidak punya runtime, sehingga status
  tidak menggantung setelah pembaruan atau pemulihan.
- Pindah rute tidak menghentikan modul karena iframe berada di `document.body`.
  Modul berhenti saat aplikasi ditutup, dimuat ulang, dinonaktifkan, diubah
  izinnya, atau dicopot.

## 5. Verifikasi

```powershell
node --check js/module-runtime-manager.js js/module-autostart.js js/module-page.js
node --test test/module-runtime-manager.test.js test/module-autostart.test.js
node --test test/module-page.test.js test/module-registry.test.js
npm test
npm run test:e2e
npm run smoke:playback
npm run smoke:desktop
npm run check:size
```

Hasil (11 Desember 2026):

- Unit test baru: manager 10 test, auto-start 4 test, halaman modul 9 test,
  registry 12 test — semuanya lulus.
- `npm test` **420 lulus**, 0 gagal.
- `npm run test:e2e` **9 lulus**, termasuk E2E yang memuat ulang halaman dan
  membuktikan modul auto-start kembali menjadi **Aktif** dengan satu iframe.
- `npm run smoke:playback` ok (proxy, audio berjalan).
- `npm run smoke:desktop` ok (CSP ada, XFO DENY).
- `npm run check:size` lulus (installer 109,26 MiB / 130 MiB; win-unpacked
  313,23 MiB / 380 MiB).

## 6. Yang belum dikerjakan

1. Pemasangan ZIP dan GitHub. **Selesai** di `50-module-archive.md`.
2. Halaman detail modul: log, health, ukuran penyimpanan, dan pembersihan data.
   **Selesai** di `51-module-detail.md`.
3. Watchdog untuk modul yang berulang gagal setelah aktif.
   **Selesai** di `52-module-watchdog.md`.
4. Penandatanganan paket komunitas dan kebijakan kurasi.
