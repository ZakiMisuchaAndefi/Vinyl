# Phase 2 — Validator isi paket modul

Tanggal: 8 Desember 2026
Status: selesai (langkah kedua Phase 2)

## 1. Masalah

Validator manifest (`docs/audit/27-module-manifest.md`) memastikan metadata
paket masuk akal, tetapi belum memeriksa isi arsip. Sebelum arsip diekstrak,
host harus menolak path traversal, path absolut, symlink, nama bentrok, dan
archive bomb. Tanpa lapisan ini, manifest yang valid tetap bisa menulis berkas
di luar direktori modul.

## 2. Perubahan

| Berkas | Perubahan |
|---|---|
| `js/module-package.js` | Modul baru `AM.ModulePackage`. |
| `test/module-package.test.js` | 14 unit test path, duplikat, symlink, ukuran, rasio kompresi, entry point, dan manifest. |
| `index.html` | Memuat modul setelah `module-manifest.js`. |
| `sw.js` | Menambahkan berkas ke precache; versi cache dinaikkan ke `vinyl-v13`. |

Modul ini **tidak** membaca ZIP dan tidak mengekstrak apa pun. Pembaca arsip
masih harus menyediakan daftar entri yang jujur; validator memeriksa daftar itu
sebelum ekstraksi.

## 3. Batas bawaan

| Batas | Nilai |
|---|---:|
| Jumlah entri | 2.000 |
| Ukuran total tidak terkompresi | 50 MiB |
| Ukuran satu berkas | 10 MiB |
| Rasio kompresi per berkas | 200× |
| Panjang path | 200 karakter |
| Kedalaman path | 12 segmen |

Batas bisa ditimpa lewat `limits` saat memanggil validator. Nilai yang bukan
angka tidak negatif diabaikan agar tidak bisa mematikan pemeriksaan dengan
nilai aneh.

## 4. Pemeriksaan

### Path

- Wajib relatif, memakai `/`, tanpa backslash, NUL, karakter kontrol, dan
  tanpa titik dua (drive Windows/alternate data stream).
- Menolak path absolut, segmen kosong, `.`, dan `..`.
- Menolak segmen yang diakhiri titik atau spasi (Windows menormalkannya dan
  bisa menyebabkan tabrakan nama).
- Menolak nama perangkat Windows (`CON`, `PRN`, `AUX`, `NUL`, `COM1`–`COM9`,
  `LPT1`–`LPT9`).
- Panjang dan kedalaman dibatasi.

### Duplikat dan benturan

Path yang sama persis ditolak. Nama yang hanya berbeda huruf besar/kecil juga
ditolak agar ekstraksi di filesystem case-insensitive tidak saling menimpa.
Path dinormalisasi Unicode NFC sebelum dibandingkan.

### Jenis entri

Hanya `file` dan `directory` yang diterima. `symlink`/`hardlink`, entri dengan
field `link`, dan jenis asing ditolak. Direktori tidak boleh membawa ukuran
berkas.

### Ukuran dan archive bomb

Ukuran harus bilangan bulat tidak negatif dan tidak melebihi batas per berkas.
Jika `compressedSize` tersedia, rasio `size / compressedSize` dibatasi 200× dan
ukuran terkompresi nol untuk berkas tidak kosong ditolak.

### Manifest dan entry point

Manifest divalidasi lewat `AM.ModuleManifest.validateManifest`. Error manifest
diteruskan dengan prefiks `manifest.`. Entry point manifest wajib ada sebagai
berkas (bukan direktori) di dalam paket. Paket instalasi manual wajib membawa
`checksum` sha256/sha512.

## 5. Batasan

- Belum ada pembaca ZIP. Daftar entri harus diberikan pemanggil, sehingga
  metadata palsu dari pembaca arsip belum bisa dideteksi di lapisan ini.
- Pemeriksaan checksum terhadap byte artefak belum dilakukan; ini baru
  memeriksa keberadaan dan format checksum di manifest.
- Signature, lifecycle, permission prompt, dan ekstraksi ke direktori terisolasi
  tetap pekerjaan berikutnya.
- Belum ada pemanggil di jalur aplikasi; modul dimuat agar tersedia dan ikut
  cache offline.

## 6. Verifikasi

```powershell
node --check js/module-package.js
node --test test/module-package.test.js
node --test test/module-manifest.test.js test/module-package.test.js test/sw-shell.test.js
npm test
Get-ChildItem js,api,electron -Recurse -File -Filter *.js | ForEach-Object { node --check $_.FullName }
```

Hasil:

- 14 test paket lulus.
- `node --check` 45 berkas JavaScript: 0 gagal.
- `npm test` lulus (lihat ringkasan commit).

## 7. Langkah berikutnya

1. Tambah pembaca ZIP tanpa dependency baru atau dengan pustaka yang sudah
   ditinjau, lalu suapkan entri nyata ke `validatePackage`.
2. Verifikasi checksum artefak sebelum ekstraksi.
3. Bangun permission broker dan state machine lifecycle.
