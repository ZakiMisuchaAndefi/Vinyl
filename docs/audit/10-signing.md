# P1-6 — Code signing (kini wajib per 8 Desember 2026)

Tanggal: 5 Desember 2026, diperbarui 8 Desember 2026
Status: signing wajib; lihat `docs/audit/40-signing.md`

> Catatan: dokumen ini mencatat implementasi awal yang masih opsional. Sejak
> 8 Desember 2026, rilis **gagal** bila installer tidak bertanda tangan valid;
> alur terbaru ada di `docs/audit/40-signing.md`.

## 1. Masalah

| # | Masalah | Bukti sebelum perubahan |
|---|---|---|
| 1 | Build Windows selalu unsigned karena workflow memaksa `CSC_IDENTITY_AUTO_DISCOVERY: "false"` dan tidak membaca sertifikat. | `.github/workflows/release.yml` (job `windows`, langkah build). |
| 2 | Tidak ada pemeriksaan bahwa installer benar-benar ditandatangani bila sertifikat tersedia. | Tidak ada langkah `Get-AuthenticodeSignature` atau `signtool verify`. |
| 3 | Status signing tidak terlihat jelas di log rilis. | Log hanya menampilkan `no code signing certificate configured`. |

## 2. Perubahan

| Berkas | Perubahan |
|---|---|
| `.github/workflows/release.yml` | Langkah **Siapkan sertifikat Windows (wajib)** membaca `WIN_CSC_LINK` dan `WIN_CSC_KEY_PASSWORD`; **Verifikasi tanda tangan Windows** selalu berjalan dan gagal bila status bukan `Valid`. Sejak 8 Desember 2026 tidak ada lagi jalur `signed=false`. |

Alur wajib saat ini:

1. Bila `WIN_CSC_LINK` atau `WIN_CSC_KEY_PASSWORD` kosong, workflow berhenti
   dengan error; tidak ada build unsigned.
2. Bila kedua secret terisi:
   - tulis `WIN_CSC_LINK` dan `WIN_CSC_KEY_PASSWORD` ke `GITHUB_ENV`;
   - electron-builder menandatangani installer;
   - langkah verifikasi menjalankan `Get-AuthenticodeSignature` dan gagal bila
     status bukan `Valid`.
3. macOS juga wajib: sertifikat Developer ID dan kredensial notarisasi harus
   lengkap, lalu `codesign`/`xcrun stapler validate` diverifikasi
   (`docs/audit/40-signing.md`).

## 3. Dasar teknis

Pemeriksaan kode `electron-builder` 26.18.0 di `node_modules`:

- `app-builder-lib/out/codeSign/windowsSignToolManager.js:75` membaca `WIN_CSC_LINK`.
- `app-builder-lib/out/winPackager.js:102-104` membaca `WIN_CSC_KEY_PASSWORD`.
- `app-builder-lib/out/util/flags.js:14` dan `out/codeSign/macCodeSign.js:55` menunjukkan `CSC_IDENTITY_AUTO_DISCOVERY` dipakai untuk macOS, bukan jalur sertifikat Windows eksplisit.

Karena itu, `CSC_IDENTITY_AUTO_DISCOVERY` tetap `false`; signing Windows memakai `WIN_CSC_LINK` secara eksplisit.

## 4. Secret yang diperlukan

Untuk Windows:

- `WIN_CSC_LINK` — isi berkas `.pfx`/`.p12` dalam base64, atau URL/path yang didukung electron-builder.
- `WIN_CSC_KEY_PASSWORD` — kata sandi sertifikat.

Untuk macOS (kini juga wajib):

- `MAC_CERTIFICATE_P12`
- `MAC_CERTIFICATE_PASSWORD`
- `APPLE_ID`
- `APPLE_APP_SPECIFIC_PASSWORD`
- `APPLE_TEAM_ID`

## 5. Cara verifikasi

1. Isi semua secret di **GitHub → Settings → Secrets and variables → Actions**.
2. Buat tag rilis `v*` dan jalankan workflow **Rilis Vinyl**.
3. Pada job `windows`, pastikan langkah **Siapkan sertifikat Windows (wajib)**
   tidak berhenti karena secret kosong, dan **Verifikasi tanda tangan Windows**
   mencetak `Tanda tangan valid: ...`.
4. Pada job `macos`, pastikan sertifikat dan notarisasi wajib lolos, lalu
   verifikasi `codesign`/`stapler` mencetak tiket valid.
5. Unduh installer dari release draf, lalu verifikasi lokal:

```powershell
Get-AuthenticodeSignature .\Vinyl-Setup-1.2.0.exe |
  Select-Object Status, StatusMessage, SignerCertificate
```

Status harus `Valid`.

## 6. Batasan

- Repo tidak menyimpan dan tidak bisa membaca nilai secret. Verifikasi sertifikat asli hanya bisa dilakukan lewat GitHub Actions atau build lokal dengan sertifikat.
- Bila secret kosong, rilis berhenti sebelum build. Bila secret ada tetapi rusak/kedaluwarsa, build gagal pada langkah signing atau verifikasi. Ini disengaja agar installer tidak diterbitkan dengan status signing yang menyesatkan.
- Build lokal tanpa sertifikat tetap unsigned dan hanya untuk pengujian, bukan distribusi.

## 7. Tindak lanjut

- Jalankan workflow pada tag percobaan untuk memastikan secret Windows dan macOS terbaca.
- Pantau tanggal kedaluwarsa sertifikat Windows dan Apple.
- Dokumentasi terbaru: `docs/audit/40-signing.md`.
