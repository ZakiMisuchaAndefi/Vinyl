# Phase 3 — Detail diagnosis modul

Tanggal: 12 Desember 2026
Status: selesai (kesehatan, penyimpanan, log, dan pembersihan data)

## 1. Masalah

Halaman `/modules` sudah bisa memasang, mengaktifkan, mengubah izin, dan
mencopot modul. Namun saat modul gagal atau berperilaku aneh, pengguna tidak
punya jalan untuk melihat penyebabnya:

- log host dan loader dibuat terpisah dan tidak bisa dijangkau halaman;
- tidak ada indikator kesehatan selain badge lifecycle;
- pemakaian namespace `AM.ModuleStorage` tidak terlihat;
- satu-satunya cara menghapus data modul adalah mencopot modulnya.

Langkah ini menambahkan panel detail inline per kartu, tanpa dependency baru
dan tanpa perubahan skema registry.

## 2. Perubahan

| Berkas | Perubahan |
|---|---|
| `js/module-log.js` | `loggerFor()` (satu buffer per modul, maksimum 50 modul), `peekLogger()` yang tidak membuat buffer baru, dan `resetLoggers()` untuk test. |
| `js/module-host.js` | `loggerOf()` memakai `AM.ModuleLog.loggerFor()` bila tersedia, dengan fallback `createLogger()`. |
| `js/module-loader.js` | Sama seperti host; log loader dan host sekarang berbagi buffer. |
| `js/module-page.js` | `healthOf()`, `storageInfo()`, `logsOf()`, `detailHTML()`; tombol **Detail/Tutup**, **Bersihkan data**, dan **Bersihkan log**; aksi `detail`, `clear-log`, `clear-storage`. |
| `css/content.css` | Gaya panel detail, grid diagnosis, dan daftar log yang bisa digulir. |
| `test/module-log.test.js` | Test buffer bersama, `peekLogger()` tanpa efek samping, dan reset registry. |
| `test/module-page.test.js` | Test `healthOf()`, escaping detail, tombol Tutup, serta pembersihan penyimpanan/log yang terisolasi per modul. |
| `test/e2e/module-page.spec.js` | E2E membuka detail setelah modul aktif dan memastikan status **Sehat**, log **Modul siap.**, serta penyimpanan **0 kunci** tampil. |
| `sw.js` | Versi cache naik ke `vinyl-v35` karena berkas precache berubah. |

## 3. Perilaku

1. Tombol **Detail** memperluas panel di bawah kartu. Panel membaca ulang data
   setiap render, jadi status selalu segar setelah start/stop/izin.
2. **Kesehatan** diambil dari record dan runtime yang sebenarnya:
   - runtime aktif `phase === "ready"` → **Sehat** (ping sandbox sudah dijawab);
   - `starting` → **Memulai**;
   - record `failed` → **Bermasalah** beserta pesan error terakhir;
   - tidak ada runtime → **Tidak berjalan** atau **Menunggu izin**.
3. **Penyimpanan** menampilkan jumlah kunci, byte terpakai, dan kuota namespace
   (`AM.ModuleStorage`). Tombol **Bersihkan data** hanya menghapus kunci milik
   modul itu, dengan konfirmasi, dan tidak menyentuh modul lain.
4. **Log sesi** menampilkan maksimum 20 entri terakhir dari ring buffer 200
   entri. Pesan sudah disanitasi oleh `AM.ModuleLog` (token/password/cookie
   diredaksi). **Bersihkan log** hanya mengosongkan buffer di memori.
5. Log dan data tidak diunggah ke mana pun. Buffer log hilang saat halaman
   dimuat ulang; data modul tetap di `localStorage` sampai dibersihkan.

## 4. Keamanan dan batasan

- `peekLogger()` tidak membuat logger, sehingga membuka detail modul yang belum
  pernah berjalan tidak memunculkan log palsu.
- Registry logger dibatasi 50 modul; entri tertua dikeluarkan lebih dulu agar
  modul yang terus berganti tidak menahan memori tanpa batas.
- Detail hanya memakai data yang sudah ada di perangkat. Tidak ada endpoint
  baru, tidak ada jaringan, dan tidak ada akses DOM modul.
- Tombol **Bersihkan data** tidak menghentikan modul aktif; modul bisa menulis
  data baru setelah pembersihan (disebutkan di dialog konfirmasi).
- Panel belum menampilkan riwayat transisi lifecycle atau ukuran source; itu
  ditambahkan di `56-module-history.md`.

## 5. Verifikasi

```powershell
node --check js/module-log.js js/module-host.js js/module-loader.js js/module-page.js
node --test test/module-log.test.js test/module-page.test.js
npm test
npx playwright test test/e2e/module-page.spec.js
npm run test:e2e
npm run smoke:playback
npm run smoke:desktop
npm run check:size
```

Hasil (12 Desember 2026):

- Unit test fokus: **30 lulus** (log + halaman modul), 0 gagal.
- `npm test` **438 lulus**, 0 gagal.
- E2E halaman modul **2 lulus**, termasuk panel detail setelah modul aktif.
- `npm run test:e2e` **10 lulus**.
- `npm run smoke:playback` ok (proxy, audio berjalan).
- `npm run smoke:desktop` ok (CSP ada, XFO DENY).
- `npm run check:size` lulus (installer 109,26 MiB / 130 MiB; win-unpacked
  313,23 MiB / 380 MiB).

## 6. Langkah berikutnya

1. Watchdog untuk modul yang berulang gagal setelah aktif.
   **Selesai** di `52-module-watchdog.md`.
2. Riwayat transisi lifecycle dan ukuran source di panel detail.
   **Selesai** di `56-module-history.md`.
3. Penandatanganan paket komunitas dan kebijakan kurasi.
