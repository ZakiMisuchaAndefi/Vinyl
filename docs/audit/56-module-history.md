# Phase 3 — Riwayat lifecycle dan ukuran source

Tanggal: 14 Desember 2026
Status: selesai (diagnosis riwayat transisi dan ukuran entry point)

## 1. Masalah

Panel detail `/modules` sudah menampilkan kesehatan, penyimpanan, dan log sesi,
tetapi belum menjawab dua pertanyaan yang sering muncul saat modul bermasalah:

- kapan modul berpindah state, misalnya dari `ready` ke `failed`;
- seberapa besar entry point yang benar-benar disimpan.

Record lifecycle sebenarnya sudah menyimpan `history` (maksimum 50 transisi,
`js/module-lifecycle.js`), dan registry sudah menyimpan source. Keduanya belum
dibaca halaman. Langkah ini hanya membuka data yang sudah ada, tanpa dependency
baru dan tanpa perubahan skema.

## 2. Perubahan

| Berkas | Perubahan |
|---|---|
| `js/module-registry.js` | Helper `utf8Length()` dan field aditif `sourceSize` pada `publicView()`. Nilai dihitung saat dibaca dari source tersimpan, jadi entri lama ikut terisi tanpa migrasi. `list()` tetap tidak membocorkan isi source. |
| `js/module-page.js` | `stateLabel()`/`stateTone()`, `historyOf()`, `historyHTML()`, dan `packageText()`. `detailHTML()` menambah blok **Paket** (entry point + ukuran) dan **Riwayat** (8 transisi terbaru, terbaru lebih dulu). |
| `css/content.css` | Gaya `.module-detail__count`, `.module-history`, dan varian warna state (siap, menunggu, error, idle). |
| `test/module-registry.test.js` | Test `sourceSize` dalam byte UTF-8 untuk `save`, `list`, dan `get`, serta memastikan `list` tidak mengembalikan source. |
| `test/module-page.test.js` | Test detail menampilkan entry point, ukuran, jumlah transisi, urutan terbaru, dan escaping catatan transisi. |
| `test/e2e/module-page.spec.js` | Detail modul aktif juga memeriksa **Riwayat** dan entry point `dist/index.js`. |
| `sw.js` | Versi cache naik ke `vinyl-v40` karena berkas shell berubah. |

## 3. Perilaku

1. Blok **Paket** menampilkan `manifest.entry` dan ukuran source dalam byte
   (KiB/MiB). Ukuran dihitung dari string source yang tersimpan, bukan dari
   berkas asli di disk, sehingga angka mencerminkan yang dimuat sandbox.
2. Blok **Riwayat** membaca `record.history` dan menampilkan waktu, label state
   bahasa Indonesia, serta catatan transisi. Catatan di-escape sebelum masuk
   HTML, sama seperti log.
3. Hanya 8 transisi terbaru yang dirender agar panel tetap ringkas. Bila record
   menyimpan lebih banyak, muncul jumlah transisi lama yang tidak ditampilkan.
4. Riwayat kosong menampilkan pesan **Belum ada riwayat transisi.**, bukan panel
   kosong tanpa penjelasan.
5. Warna state mengikuti makna: `ready`/`updating` hijau, `starting`/`validating`/
   `permission-pending` kuning, `failed`/`rejected`/`uninstalled` merah, state
   lain netral.
6. Data tetap hanya ada di perangkat. Tidak ada endpoint, jaringan, atau unggahan
   baru.

## 4. Keamanan dan batasan

- `sourceSize` bersifat informasi; tidak dipakai untuk keputusan izin atau
  eksekusi. Batas pemasangan tetap memakai jumlah karakter source
  (`MAX_SOURCE_CHARS`) dan batas paket yang sudah ada.
- `list()` tetap mengembalikan metadata tanpa source. Hanya `get()` yang
  mengembalikan source untuk pemakaian runtime.
- Riwayat berasal dari record yang sudah divalidasi ulang oleh
  `AM.ModuleLifecycle.restore()` saat dibaca registry. Entri dengan state asing
  dibuang, dan catatan dipotong sesuai batas lifecycle.
- Ukuran dalam byte bisa sedikit lebih besar daripada jumlah karakter untuk teks
  non-ASCII. Ini disengaja agar angka sesuai ukuran UTF-8 yang disimpan.
- Riwayat tidak menggantikan log runtime. Log tetap memuat pesan error terbaru;
  riwayat hanya menunjukkan urutan state.

## 5. Verifikasi

```powershell
node --check js/module-registry.js js/module-page.js
node --test test/module-registry.test.js test/module-page.test.js
npm test
npm run test:e2e
npm run smoke:playback
npm run smoke:desktop
npm run check:size
```

Hasil (14 Desember 2026):

- Unit test fokus: **34 lulus** (registry + halaman modul), 0 gagal.
- `npm test` **456 lulus**, 0 gagal.
- `npm run test:e2e` **12 lulus**, termasuk detail modul dengan riwayat.
- `npm run smoke:playback` ok (proxy, audio berjalan).
- `npm run smoke:desktop` ok (CSP ada, XFO DENY).
- `npm run check:size` lulus (installer 109,26 MiB / 130 MiB; win-unpacked
  313,23 MiB / 380 MiB).

## 6. Langkah berikutnya

1. Penandatanganan paket komunitas. **Selesai** di `57-module-signature.md`
   (wajib tanda tangan, pin kunci per publisher, tanpa katalog kurasi).
2. Dukungan multi-berkas sejati bila aturan satu berkas terlalu ketat.
3. Ekspor riwayat diagnosis ke berkas teks lokal bila pengguna membutuhkannya
   untuk melaporkan bug.
