# Phase 3 — Verifikasi checksum entry point

Tanggal: 12 Desember 2026
Status: selesai (sha256/sha512, fail-closed)

## 1. Masalah

Manifest mewajibkan `checksum.algorithm` dan `checksum.value`, tetapi nilainya
hanya diperiksa bentuknya. Paket dengan entry point yang diubah tetap bisa
dipasang selama checksum di manifest ditulis sebagai 64/128 heksadesimal —
termasuk checksum nol. Validasi isi paket tidak pernah membandingkan byte entry
point dengan checksum tersebut.

## 2. Perubahan

| Berkas | Perubahan |
|---|---|
| `js/module-page.js` | `utf8Bytes()`, `cryptoObject()`, dan `verifySourceChecksum()`; pemasangan folder/ZIP/GitHub memanggil verifikasi sebelum registry disimpan. |
| `test/module-page.test.js` | Checksum nyata untuk fixture, test sha256/sha512 benar, dan test checksum salah menolak pemasangan tanpa memanggil dialog izin. |
| `test/e2e/fixtures/module-install/manifest.json` | Checksum diganti dengan SHA-256 nyata dari `dist/index.js`. |
| `test/e2e/module-page.spec.js` | Checksum ZIP dihitung dari sumber yang benar saat fixture dibuat. |
| `sw.js` | Versi cache naik ke `vinyl-v37`. |

Tidak ada dependency baru. Hash memakai WebCrypto (`crypto.subtle`), bukan
implementasi kripto buatan sendiri.

## 3. Perilaku

1. Setelah entry point dibaca dan batas 5 MiB diperiksa, halaman menghitung
   digest byte UTF-8 dari teks entry point.
2. `sha256` memakai `SHA-256`, `sha512` memakai `SHA-512`. Nilai dibandingkan
   dengan `manifest.checksum.value` yang sudah dinormalisasi validator menjadi
   huruf kecil.
3. Bila cocok, alur berlanjut ke dialog izin dan penyimpanan.
4. Bila tidak cocok, pemasangan berhenti dengan pesan
   **“Checksum entry point tidak cocok…”**; dialog izin tidak dibuka dan tidak
   ada record yang disimpan.
5. Bila `crypto.subtle` tidak tersedia, verifikasi **gagal tertutup** dengan
   pesan bahwa checksum tidak bisa diverifikasi. Modul tidak dipasang.
6. Verifikasi berlaku sama untuk folder, ZIP, dan GitHub karena ketiganya
   melewati `installFromSource()` yang sama.

## 4. Keamanan dan batasan

- Checksum ini membuktikan integritas entry point terhadap manifest, bukan
  keaslian penulis. Penyerang yang bisa mengubah manifest sekaligus entry point
  tetap bisa membuat keduanya cocok; itu memerlukan signature paket
  (pekerjaan berikutnya).
- Checksum dihitung dari teks entry point yang dibaca sebagai UTF-8. BOM atau
  encoding non-UTF8 dapat menghasilkan digest berbeda; ZIP dengan nama/isi
  non-UTF8 memang sudah dibatasi validator.
- Modul lama yang sudah terpasang tidak diverifikasi ulang saat dimuat; ini
  hanya gerbang pemasangan. Registry tetap memvalidasi manifest saat dibaca.
- SHA-256/SHA-512 bergantung pada WebCrypto peramban/Electron. Lingkungan tanpa
  WebCrypto menolak pemasangan modul, sesuai prinsip fail-closed.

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

- Unit test halaman modul **18 lulus**, termasuk sha256/sha512 dan penolakan
  checksum salah.
- `npm test` **447 lulus**, 0 gagal.
- E2E halaman modul **2 lulus** dengan fixture berchecksum nyata.
- `npm run test:e2e` **11 lulus**.
- `npm run smoke:playback` ok (proxy, audio berjalan).
- `npm run smoke:desktop` ok (CSP ada, XFO DENY).
- `npm run check:size` lulus (installer 109,26 MiB / 130 MiB; win-unpacked
  313,23 MiB / 380 MiB).

## 6. Langkah berikutnya

1. Dukungan paket multi-berkas (menyimpan seluruh entry yang diizinkan) atau
   aturan bundel satu berkas yang eksplisit.
2. Signature paket komunitas dan kebijakan kurasi.
3. Health check berkala untuk iframe yang membeku tanpa error.
   **Selesai** di `55-module-health.md`.
