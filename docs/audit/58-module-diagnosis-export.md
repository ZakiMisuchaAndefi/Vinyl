# Phase 3 — Ekspor diagnosis modul

Tanggal: 14 Desember 2026
Status: selesai (berkas teks lokal, tanpa unggahan)

## 1. Masalah

Panel detail `/modules` sudah menampilkan kesehatan, penyimpanan, tanda tangan,
riwayat, dan 20 log terakhir. Tetapi semuanya hanya ada di layar: saat pengguna
ingin melaporkan bug, ia harus menyalin manual dan berisiko melewatkan bagian
penting. Log juga hilang saat halaman dimuat ulang.

Langkah ini menambahkan tombol **Ekspor diagnosis** yang menulis satu berkas teks
lokal berisi data yang sama. Tidak ada unggahan, endpoint baru, dependency baru,
atau perubahan skema.

## 2. Perubahan

| Berkas | Perubahan |
|---|---|
| `js/module-page.js` | `diagnosisText()` (fungsi murni), `diagnosisFilename()`, `defaultSaveFile()` (Blob + anchor), `detailsFor()` agar panel dan ekspor memakai sumber data yang sama, `exportDiagnosis()` di instance, tombol `export-diagnosis`, dan ekspor helper untuk test. Batas `MAX_DIAGNOSIS_CHARS` 128 KiB. |
| `css/content.css` | Baris aksi `.module-detail__actions` (flex, wrap, gap) agar tombol ekspor rapi di samping catatan. |
| `test/module-page.test.js` | 3 test baru: isi teks diagnosis, sanitasi nama berkas, dan alur ekspor sukses/gagal. Assertion tombol ekspor di detail. |
| `test/e2e/module-page.spec.js` | Detail modul mengunduh berkas diagnosis sungguhan lewat event `download`, memeriksa nama dan isi. |
| `sw.js` | Versi cache naik ke `vinyl-v42`. |

## 3. Isi berkas

Nama berkas: `vinyl-diagnosis-<id>-<YYYYMMDD-HHmmss>.txt`, dengan id modul
disanitasi ke `[a-z0-9._-]`.

Isi:

1. Waktu ekspor.
2. Identitas modul: id, nama, versi, publisher, platform, izin, entry point, dan
   ukuran source.
3. Status lifecycle dan kesehatan runtime beserta detailnya.
4. Penyimpanan: jumlah kunci dan pemakaian kuota.
5. Status tanda tangan: algoritma, `keyId`, dan status pin.
6. Riwayat hasta 50 transisi terakhir dengan waktu, label state, dan catatan.
7. 20 entri log terakhir dengan waktu, level, dan pesan. Pesan multi-baris
   (mis. stack trace) dipertahankan dengan indentasi.
8. Catatan bahwa berkas dibuat lokal dan mungkin memuat judul/URL dari log.

Berkas **tidak** memuat source modul, kunci privat, token, atau isi penyimpanan
modul. Nilai dari manifest dan log diperlakukan sebagai teks: karakter kontrol
dibuang, dan tidak pernah ditafsirkan sebagai HTML.

## 4. Perilaku dan batasan

- Ekspor tidak mengubah data apa pun; tidak ada state registry, log, atau pin
  yang tersentuh.
- Bila lingkungan tidak mendukung unduhan (mis. tanpa `Blob`/`URL` atau
  penulisan ditolak), pengguna mendapat toast error dan tidak ada berkas
  setengah jadi.
- Total teks dibatasi 128 KiB. Jika terpotong, berkas diakhiri penanda
  `... (dipotong)`.
- Riwayat dibatasi 50 entri dan log 20 entri — sama dengan batas yang sudah
  dipakai panel detail — agar berkas tetap ringkas.
- Berkas ditulis ke folder unduhan perangkat oleh peramban/Electron. Vinyl tidak
  mengunggahnya ke mana pun.
- Ekspor tetap tersedia saat modul gagal; justru itu kasus pemakaian utamanya.

## 5. Verifikasi

```powershell
node --check js/module-page.js
node --test test/module-page.test.js
npm test
npm run test:e2e
npm run smoke:playback
npm run smoke:desktop
npm run check:size
```

Hasil (14 Desember 2026):

- `test/module-page.test.js`: **28 lulus**, 0 gagal (termasuk 3 test ekspor).
- `npm test`: **476 lulus**, 0 gagal.
- `npm run test:e2e`: **12 lulus**. Detail modul mengunduh berkas diagnosis
  sungguhan; nama berkas dan isi (`acme.e2e-page`, `Riwayat`) diperiksa.
- `npm run smoke:playback` ok (proxy, audio berjalan).
- `npm run smoke:desktop` ok (CSP ada, XFO DENY).
- `npm run check:size` lulus (installer 109,26 MiB / 130 MiB; win-unpacked
  313,23 MiB / 380 MiB).

## 6. Langkah berikutnya

1. Dukungan multi-berkas sejati. Ini bukan perubahan kecil: sandbox memuat satu
   ES module dari Blob, dan payload tanda tangan hanya mengikat satu entry point.
   Dukungan multi-berkas menuntut bundling atau peta impor yang aman sekaligus
   perluasan payload tanda tangan, jadi perlu desain dan audit tersendiri.
2. Katalog kurasi resmi bila suatu saat dibutuhkan.
3. Pemeriksaan pencabutan/rotasi kunci dengan masa berlaku.
