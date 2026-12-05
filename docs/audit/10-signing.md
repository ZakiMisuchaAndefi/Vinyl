# P1-6 — Jalur code signing Windows yang opsional

Tanggal: 5 Desember 2026
Status: selesai di workflow; verifikasi sertifikat asli menunggu secret GitHub

## 1. Masalah

| # | Masalah | Bukti sebelum perubahan |
|---|---|---|
| 1 | Build Windows selalu unsigned karena workflow memaksa `CSC_IDENTITY_AUTO_DISCOVERY: "false"` dan tidak membaca sertifikat. | `.github/workflows/release.yml` (job `windows`, langkah build). |
| 2 | Tidak ada pemeriksaan bahwa installer benar-benar ditandatangani bila sertifikat tersedia. | Tidak ada langkah `Get-AuthenticodeSignature` atau `signtool verify`. |
| 3 | Status signing tidak terlihat jelas di log rilis. | Log hanya menampilkan `no code signing certificate configured`. |

## 2. Perubahan

| Berkas | Perubahan |
|---|---|
| `.github/workflows/release.yml` | Tambah langkah **Siapkan sertifikat Windows (opsional)** dengan output `signed=true/false`; build membaca `WIN_CSC_LINK` dan `WIN_CSC_KEY_PASSWORD`; tambah **Verifikasi tanda tangan Windows** yang hanya berjalan bila sertifikat tersedia. |

Alur baru:

1. Bila `WIN_CSC_LINK` dan `WIN_CSC_KEY_PASSWORD` kosong:
   - tulis `CSC_IDENTITY_AUTO_DISCOVERY=false`;
   - output `signed=false`;
   - build tetap berjalan unsigned seperti sebelumnya.
2. Bila kedua secret terisi:
   - tulis `WIN_CSC_LINK` dan `WIN_CSC_KEY_PASSWORD` ke `GITHUB_ENV`;
   - output `signed=true`;
   - electron-builder menandatangani installer;
   - langkah verifikasi menjalankan `Get-AuthenticodeSignature` dan gagal bila status bukan `Valid`.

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

Untuk macOS (sudah ada di workflow, tidak diubah):

- `MAC_CERTIFICATE_P12`
- `MAC_CERTIFICATE_PASSWORD`
- `APPLE_ID`
- `APPLE_APP_SPECIFIC_PASSWORD`
- `APPLE_TEAM_ID`

## 5. Cara verifikasi

1. Isi secret di **GitHub → Settings → Secrets and variables → Actions**.
2. Buat tag rilis `v*` dan jalankan workflow **Rilis Vinyl**.
3. Pada job `windows`, periksa:
   - langkah **Siapkan sertifikat Windows (opsional)** mencetak `Sertifikat Windows tidak tersedia...` atau tidak;
   - langkah **Verifikasi tanda tangan Windows** berjalan bila `signed=true`;
   - log menampilkan `Tanda tangan valid: ...`.
4. Unduh installer dari release draf, lalu verifikasi lokal:

```powershell
Get-AuthenticodeSignature .\Vinyl-Setup-1.2.0.exe |
  Select-Object Status, StatusMessage, SignerCertificate
```

Status harus `Valid`.

## 6. Batasan

- Repo tidak menyimpan dan tidak bisa membaca nilai secret. Verifikasi sertifikat asli hanya bisa dilakukan lewat GitHub Actions atau build lokal dengan sertifikat.
- Bila secret ada tetapi rusak, build akan gagal pada langkah signing atau verifikasi. Ini disengaja agar installer tidak diterbitkan dengan status signing yang menyesatkan.
- Build lokal tanpa sertifikat tetap unsigned dan hanya untuk pengujian.

## 7. Tindak lanjut

- Verifikasi secret Windows dan macOS di repositori GitHub.
- Setelah sertifikat Windows terbukti valid, pertimbangkan menjadikan signing sebagai syarat rilis (bukan opsional).
- Tinjau kepatuhan sumber audio dan dokumentasikan keputusan `proxy`/Invidious.
