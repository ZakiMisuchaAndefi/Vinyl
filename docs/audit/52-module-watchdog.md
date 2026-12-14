# Phase 3 — Watchdog runtime modul

Tanggal: 12 Desember 2026
Status: selesai (kesalahan berulang setelah aktif)

## 1. Masalah

Sebelumnya `vinyl-runtime-error` dari sandbox hanya dicatat loader. Modul yang
sudah `ready` lalu melempar error berulang (mis. `setInterval` yang selalu
gagal) akan terus berjalan, membanjiri log, dan tetap tampak **Aktif** di
halaman modul. Tidak ada mekanisme yang menghentikannya, dan record tetap
`ready` setelah halaman dimuat ulang.

## 2. Perubahan

| Berkas | Perubahan |
|---|---|
| `js/module-watchdog.js` (baru) | Penghitung kesalahan per modul dengan ambang dan jendela waktu, callback `onTrip` sekali per trip, batas 50 modul, validasi ID, dan tanpa DOM/timer global. |
| `js/module-loader.js` | `vinyl-runtime-error` tetap dicatat, lalu diteruskan ke `onRuntimeError` bila disediakan. |
| `js/module-runtime.js` | Meneruskan `onRuntimeError` ke loader dan menyediakan `fail(code, message)` yang menghentikan sandbox serta menyimpan state `failed`. |
| `js/module-runtime-manager.js` | Membuat watchdog per sesi, meneruskan error runtime ke `reportError()`, dan pada trip menghentikan runtime, menyimpan record `failed`, serta memberi toast. |
| `index.html`, `sw.js` | Memuat dan mem-precache `module-watchdog.js`; versi cache naik ke `vinyl-v36`. |
| `test/module-watchdog.test.js` (baru) | 5 test: ambang, jendela waktu, ID tidak aman, callback gagal, dan batas jumlah modul. |
| `test/module-runtime.test.js` | Test `fail()` dan penerusan error loader. |
| `test/module-runtime-manager.test.js` | Test trip watchdog menyimpan `failed` dan menghapus runtime aktif. |
| `test/module-loader.test.js` | Test `onRuntimeError` menerima detail yang sudah dipotong. |
| `test/e2e/module-sandbox.spec.js` | E2E nyata: modul melempar tiga error di sandbox, watchdog menghentikan iframe dan record menjadi `failed`. |

Tidak ada dependency baru dan tidak ada perubahan skema registry. Ambang dan
jendela bisa diubah lewat opsi manager (`watchdogThreshold`,
`watchdogWindowMs`, `watchdogMaxModules`), dengan batas keras di modul watchdog.

## 3. Perilaku

1. Setiap `vinyl-runtime-error` yang lolos verifikasi token loader diteruskan
   ke manager. Manager hanya menerima laporan untuk modul yang sedang aktif.
2. Watchdog menyimpan waktu kesalahan, membuang entri di luar jendela (bawaan
   60 detik), dan menghitung ulang. Ambang bawaan **3** kesalahan.
3. Saat ambang tercapai:
   - watchdog menghapus hitungan lebih dulu agar callback tidak memicu trip
     berulang pada kesalahan berikutnya;
   - manager menghapus runtime dari daftar aktif;
   - `runtime.fail()` bertransisi `ready`/`starting` → `failed`, membersihkan
     iframe dan jembatan, serta memanggil `onChange`;
   - manager menyimpan record `failed` secara eksplisit dan memberi toast
     error;
   - halaman `/modules` menampilkan status **Gagal** beserta pesan penyebab.
4. Menonaktifkan modul secara manual, memulai ulang, atau `destroy()` manager
   mereset hitungan. Kesalahan satu modul tidak memengaruhi modul lain.
5. Modul yang gagal start sebelum `ready` tetap ditangani jalur lama
   (`start-failed`), bukan watchdog.

## 4. Keamanan dan batasan

- Watchdog tidak menjalankan ulang modul; ia hanya menghentikan. Ini mencegah
  restart loop dan konsumsi CPU yang terus-menerus.
- Pesan error dipotong (kode 80 karakter, pesan 300 karakter) dan sudah melalui
  penyaringan log; tidak ada data yang diunggah.
- Hitungan disimpan di memori sesi. Muat ulang halaman mereset hitungan, tetapi
  record `failed` tetap tersimpan.
- Watchdog tidak mendeteksi iframe yang dibekukan peramban tanpa error; itu
  memerlukan health check berkala dan belum termasuk di langkah ini.
- Modul yang error saat boot tetap dilaporkan sebagai kegagalan start biasa.

## 5. Verifikasi

```powershell
node --check js/module-watchdog.js js/module-runtime.js js/module-runtime-manager.js js/module-loader.js
node --test test/module-watchdog.test.js test/module-runtime.test.js test/module-runtime-manager.test.js test/module-loader.test.js
npm test
npx playwright test test/e2e/module-sandbox.spec.js
npm run test:e2e
npm run smoke:playback
npm run smoke:desktop
npm run check:size
```

Hasil (12 Desember 2026):

- Unit test fokus: **43 lulus** (watchdog, runtime, manager, loader), 0 gagal.
- `npm test` **445 lulus**, 0 gagal.
- E2E sandbox **3 lulus**, termasuk watchdog dengan error nyata di iframe.
- `npm run test:e2e` **11 lulus**.
- `npm run smoke:playback` ok (proxy, audio berjalan).
- `npm run smoke:desktop` ok (CSP ada, XFO DENY).
- `npm run check:size` lulus (installer 109,26 MiB / 130 MiB; win-unpacked
  313,23 MiB / 380 MiB).

## 6. Langkah berikutnya

1. Health check berkala untuk mendeteksi iframe yang membeku tanpa error.
   **Selesai** di `55-module-health.md`.
2. Penandatanganan paket komunitas dan kebijakan kurasi.
3. Riwayat transisi lifecycle dan ukuran source di panel detail.
