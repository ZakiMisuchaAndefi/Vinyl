# Phase 3 — Halaman pengelolaan modul

Tanggal: 11 Desember 2026
Status: selesai (pasang dari folder, aktif/nonaktif, izin, hapus)

> Diperbarui: runtime kini dimiliki `AM.ModuleRuntimeManager` dan halaman
> memakai manager sesi yang sama dengan auto-start. Lihat
> `49-module-autostart.md` untuk perilaku terbaru (pindah rute tidak lagi
> menghentikan modul).

## 1. Masalah

Registry, dialog izin, dan runtime sudah tersedia, tetapi semuanya belum bisa
dijangkau pengguna. Belum ada halaman yang menampilkan modul terpasang,
memasang folder baru, menjalankan sandbox, mencabut izin, atau mencopot modul.
Akibatnya Phase 3 hanya bisa diuji lewat konsol.

Langkah ini menambahkan satu controller halaman dan menghubungkannya ke rute,
navigasi, serta service worker:

- `js/module-page.js` — `AM.ModulePage`;
- view `/modules` di `js/views.js`;
- rute `modules` di `js/app.js`;
- item sidebar **Modul** di `index.html`;
- gaya kartu dan panel di `css/content.css`;
- entri kamus i18n untuk teks halaman.

## 2. Perubahan

| Berkas | Perubahan |
|---|---|
| `js/module-page.js` (baru) | `statusOf()`, `cardHTML()`, `listHTML()`, `create()`, `mount()`, dan `unmount()`; pemasangan folder, aktif/nonaktif, ubah izin, hapus, serta pengelolaan runtime. |
| `js/views.js` | `modulesView()` dengan header halaman dan wadah `#modulesRoot`. |
| `js/app.js` | Rute `modules` di `KNOWN_ROUTES` dan `NAV_FOR_ROUTE`; mount saat rute modul, unmount saat pindah rute. |
| `index.html` | Item navigasi **Modul** dan `module-page.js` setelah `module-prompt.js`. |
| `css/content.css` | Gaya toolbar, kartu, chip izin, badge status, alert, dan tata letak responsif. |
| `js/i18n.js` | Terjemahan teks halaman modul dan label status. |
| `test/module-page.test.js` (baru) | 7 test status, escaping, daftar kosong, tombol sibuk, pemasangan folder, izin sebagian, dan folder tanpa manifest. |
| `test/e2e/module-page.spec.js` (baru) | E2E Chromium: pasang folder nyata, setujui izin, aktifkan, nonaktifkan, muat ulang, ubah izin, dan copot modul. |
| `test/e2e/fixtures/module-install/**` (baru) | Folder uji berisi `manifest.json` dan `dist/index.js`. |
| `sw.js` | Precaching `module-page.js`; versi cache naik ke `vinyl-v32`. |

Tidak ada dependency baru dan tidak ada perubahan skema penyimpanan. Modul
tetap disimpan di object store IndexedDB `modules` yang sudah ada.

## 3. Alur halaman

1. `views.render` mengisi `#modulesRoot`; `AM.ModulePage.mount(root)` membuat
   singleton controller dan memasang listener klik/change.
2. `refresh()` memanggil `AM.ModuleRegistry.list()`. Record yang tidak valid
   dihitung dan disebut di bawah daftar, bukan menggagalkan seluruh halaman.
3. Setiap kartu menampilkan nama, versi, publisher, lisensi, tanggal pasang,
   entry point, chip izin, dan status lifecycle.
4. **Pasang dari folder** membuka input `webkitdirectory` tersembunyi.
5. Saat folder dipilih, berkas disalin ke array sebelum input dikosongkan
   (`FileList` bersifat live), lalu:
   - batas 200 berkas dan 10 MiB total;
   - cari `manifest.json` paling dekat ke akar folder;
   - validasi manifest lewat `AM.ModuleManifest`;
   - validasi isi paket lewat `AM.ModuleInstaller.planInstall` dan
     `AM.ModulePackage`;
   - pastikan entry point ada, tidak kosong, dan di bawah 5 MiB;
   - tolak ID yang sudah terpasang.
6. Dialog `AM.ModulePrompt.open` menampilkan izin. Grant dihitung dari pilihan
   pengguna dan disimpan bersama manifest, record lifecycle, dan source entry
   point lewat `AM.ModuleRegistry.save`.
7. **Aktifkan** melengkapi izin bila perlu, memindahkan record dari `ready`
   (sisa sesi sebelumnya) ke `disabled`, membuat `AM.ModuleRuntime`, lalu
   memanggil `start()`. Status baru menjadi **Aktif** hanya setelah runtime
   `ready` dan ping sandbox berhasil.
8. **Nonaktifkan** memanggil `runtime.stop()`, menunggu record `disabled`
   tersimpan, lalu menyegarkan daftar.
9. **Izin** menghentikan runtime bila aktif, membuka dialog, dan menyimpan grant
   baru. Modul yang izinnya belum lengkap tidak bisa diaktifkan.
10. **Hapus** meminta konfirmasi `AM.UI.confirm`, menghentikan runtime, menghapus
    record registry, lalu membersihkan namespace `AM.ModuleStorage` modul.
11. `unmount()` menghentikan semua runtime saat pengguna meninggalkan halaman.
    Sandbox memang hidup di dalam DOM halaman modul, jadi menutup halaman juga
    menutup iframe dan menyimpan record `disabled`.

## 4. Status dan keamanan

- Status yang ditampilkan: `Aktif`, `Menunggu izin`, `Gagal`, `Nonaktif`,
  `Siap diaktifkan`, `Terpasang`, dan `Data rusak`.
- Nama, publisher, lisensi, entry point, pesan error, dan label izin di-escape
  sebelum masuk HTML. `state.invalid` juga di-escape.
- Tombol dinonaktifkan selama aksi modul berjalan agar klik ganda tidak
  membuat dua runtime atau dua penyimpanan.
- Halaman tidak pernah mengeksekusi entry point di konteks aplikasi. Eksekusi
  tetap melalui `AM.ModuleRuntime` dan iframe `sandbox="allow-scripts"`.
- Izin yang tidak dipilih tidak disimpan; runtime tetap menolak RPC tanpa grant.
- Menghapus modul menghapus data kecilnya di namespace modul, bukan data
  perpustakaan pengguna.
- Pemasangan ULANG modul yang sama sengaja ditolak sampai pengguna mencopotnya,
  sehingga source dan grant lama tidak tertimpa diam-diam.

## 5. Perbaikan bug yang ditemukan E2E

E2E pertama gagal karena dialog izin tidak muncul. Penyebabnya: event `change`
menyimpan referensi `input.files`, lalu langsung mengosongkan `input.value`.
`FileList` bersifat live, sehingga daftar berkas ikut kosong sebelum
`handleInstall` sempat menyalinnya.

Perbaikannya:

```js
const files = Array.prototype.slice.call(input.files || []);
input.value = "";
handleInstall(files);
```

Berkas disalin lebih dulu, baru input direset. Setelah perbaikan, E2E folder
nyata berhasil sampai dialog izin, aktivasi sandbox, dan pencopotan.

## 6. Verifikasi

```powershell
node --check js/module-page.js
node --test test/module-page.test.js
npm test
npm run test:e2e
npm run smoke:playback
npm run smoke:desktop
npm run check:size
```

Hasil (11 Desember 2026):

- `node --test test/module-page.test.js` **7 lulus**, 0 gagal.
- `npm test` **403 lulus**, 0 gagal.
- `node --check` pada 119 berkas JS proyek: **0 gagal**.
- `npm run test:e2e` **9 lulus**, termasuk halaman modul nyata di Chromium.
- `npm run smoke:playback` ok (proxy, audio berjalan).
- `npm run smoke:desktop` ok (CSP ada, XFO DENY, host asing ditolak).
- `npm run check:size` lulus (installer 109,26 MiB / 130 MiB; win-unpacked
  313,23 MiB / 380 MiB).

E2E membuktikan:

- folder nyata dengan `manifest.json` dan `dist/index.js` bisa dipasang;
- dialog menampilkan nama modul dan izin **Baca perpustakaan**;
- kartu muncul dari registry IndexedDB dan memuat publisher;
- **Aktifkan** membuat tepat satu iframe sandbox dan status menjadi **Aktif**;
- **Nonaktifkan** menghapus iframe dan status menjadi **Nonaktif**;
- modul tetap terdaftar setelah halaman dimuat ulang;
- dialog izin bisa dibuka ulang;
- **Hapus** meminta konfirmasi, menghapus kartu, dan mengembalikan keadaan
  kosong.

## 7. Yang belum dikerjakan

1. Pemasangan ZIP dan GitHub, termasuk unduhan bertanda tangan/checksum dan
   tampilan isi paket sebelum ekstraksi. **Dasar ZIP/GitHub dan pratinjau isi
   paket selesai** di `50-module-archive.md`; verifikasi checksum byte dan
   signature belum.
2. Auto-start modul tepercaya saat aplikasi dibuka, dengan batas jumlah modul
   aktif dan pemulihan record `ready` yang terputus. **Selesai** di
   `49-module-autostart.md`.
3. Pengaturan modul lebih rinci: lihat log, health, ukuran penyimpanan, dan
   halaman detail per modul.
4. Watchdog dan penghentian otomatis modul yang berulang gagal.
5. Penandatanganan paket komunitas dan kebijakan kurasi di luar cakupan UI ini.
