# Phase 3 — Aturan satu berkas untuk entry point modul

Tanggal: 12 Desember 2026
Status: selesai (aturan bundel eksplisit)

## 1. Masalah

Registry modul hanya menyimpan satu berkas entry point. ZIP dan GitHub boleh
berisi banyak berkas, tetapi hanya entry point yang dibaca dan disimpan. Modul
yang mengimpor berkas relatif (`import "./bagian.js"`) atau paket NPM tetap
lolos pemasangan lalu gagal di sandbox dengan pesan yang membingungkan. Tidak
ada aturan tertulis yang jelas bagi penulis modul.

## 2. Perubahan

| Berkas | Perubahan |
|---|---|
| `js/module-page.js` | `stripComments()` dan `externalImportOf()`; pemasangan menolak impor relatif/paket sebelum dialog izin. Catatan halaman menjelaskan aturan bundel. |
| `test/module-page.test.js` | Test impor relatif, `export ... from`, dynamic import, komentar yang tidak boleh memicu, dan penolakan pemasangan tanpa menyimpan record. |
| `sw.js` | Versi cache naik ke `vinyl-v38`. |

Tidak ada dependency baru dan tidak ada perubahan skema registry.

## 3. Perilaku

1. Setelah checksum entry point diverifikasi, halaman memindai entry point
   untuk pola impor statis (`import ... from`, `export ... from`, `import(...)`)
   dan impor efek samping (`import "./x.js"`).
2. Komentar `//` dan `/* ... */` dibuang lebih dulu agar contoh impor di
   dokumentasi tidak salah ditolak. String dan template literal dipertahankan.
3. Spesifier `data:` dan `blob:` diabaikan karena kode tetap mandiri.
4. Bila ditemukan impor lain:
   - impor relatif → pesan “Entry point mengimpor berkas relatif …”;
   - impor paket → pesan “Entry point mengimpor paket lain …”;
   - keduanya menyarankan membundel modul menjadi satu berkas.
5. Pemasangan berhenti sebelum dialog izin dan sebelum registry disimpan.
6. Bundel tanpa impor (mis. hasil esbuild/rollup) tetap dipasang seperti biasa.

## 4. Keamanan dan batasan

- Ini pemeriksaan statis, bukan parser JavaScript penuh. Impor yang dibangun
  secara dinamis dari string variabel tidak terdeteksi dan akan gagal di
  sandbox; penulis modul tetap harus menguji modulnya.
- Aturan ini sengaja konservatif: lebih baik menolak di awal daripada membiarkan
  modul rusak berjalan. Modul multi-berkas sejati belum didukung.
- Tidak ada akses jaringan atau eksekusi kode saat pemindaian; hanya operasi
  string pada entry point yang sudah dibaca.
- Modul lama yang sudah terpasang tidak dipindai ulang; aturan berlaku pada
  pemasangan baru.

## 5. Verifikasi

```powershell
node --check js/module-page.js
node --test test/module-page.test.js
npm test
npx playwright test test/e2e/module-page.spec.js
npm run test:e2e
npm run smoke:playback
npm run smoke:desktop
npm run check:size
```

Hasil (12 Desember 2026):

- Unit test halaman modul **19 lulus**, termasuk impor relatif/paket dan
  komentar.
- `npm test` **448 lulus**, 0 gagal.
- E2E halaman modul **2 lulus** dengan modul satu berkas.
- `npm run test:e2e` **11 lulus**.
- `npm run smoke:playback` ok (proxy, audio berjalan).
- `npm run smoke:desktop` ok (CSP ada, XFO DENY).
- `npm run check:size` lulus (installer 109,26 MiB / 130 MiB; win-unpacked
  313,23 MiB / 380 MiB).

## 6. Langkah berikutnya

1. Signature paket komunitas dan kebijakan kurasi.
2. Health check berkala untuk iframe yang membeku tanpa error.
   **Selesai** di `55-module-health.md`.
3. Dukungan multi-berkas sejati bila aturan satu berkas dirasa terlalu ketat.
