# Code signing wajib untuk rilis

Tanggal: 8 Desember 2026
Status: selesai (keputusan pemilik D7/R6)

## 1. Keputusan

Pemilik mengonfirmasi sertifikat sudah tersedia dan memilih **wajibkan
signing**. Rilis Vinyl harus gagal bila installer tidak bertanda tangan valid,
bukan lagi diterbitkan sebagai build unsigned dengan peringatan.

- **Windows:** `WIN_CSC_LINK` + `WIN_CSC_KEY_PASSWORD` wajib. Installer NSIS
  diverifikasi dengan `Get-AuthenticodeSignature`; status selain `Valid`
  menggagalkan workflow.
- **macOS:** `MAC_CERTIFICATE_P12` + `MAC_CERTIFICATE_PASSWORD` wajib, dan
  kredensial notarisasi `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`,
  `APPLE_TEAM_ID` juga wajib. Setelah build, `codesign --verify --deep
  --strict` dan `xcrun stapler validate` dijalankan pada `Vinyl.app`.

Ini menindaklanjuti **D7/R6** di `docs/audit/00-audit.md` dan menggantikan
kebijakan opsional di `docs/audit/10-signing.md`.

## 2. Perubahan

| Berkas | Perubahan |
|---|---|
| `.github/workflows/release.yml` | Langkah sertifikat Windows/macOS menjadi wajib dan berhenti dengan error bila secret kosong; langkah verifikasi Windows tidak lagi memakai `if:`; notarisasi macOS menjadi wajib; langkah verifikasi macOS ditambahkan. |
| `docs/audit/10-signing.md` | Status dan alur diperbarui agar tidak lagi menyebut signing opsional. |
| `README.md` | FAQ macOS dan langkah rilis menyebut kewajiban sertifikat/notarisasi. |
| `CHANGELOG.md` | Entri perubahan kebijakan rilis. |

Tidak ada dependency baru dan tidak ada perubahan pada installer lokal
(`npm run dist`) yang tetap boleh unsigned untuk pengujian.

## 3. Alur Windows

1. Workflow menulis `CSC_IDENTITY_AUTO_DISCOVERY=false` karena Windows memakai
   sertifikat eksplisit, bukan auto-discovery.
2. Bila `WIN_CSC_LINK` atau `WIN_CSC_KEY_PASSWORD` kosong, langkah **Siapkan
   sertifikat Windows (wajib)** berhenti dengan error. Tidak ada lagi
   `signed=false` atau build unsigned.
3. Kedua nilai ditulis ke `GITHUB_ENV`; electron-builder menandatangani
   installer.
4. **Verifikasi tanda tangan Windows** selalu berjalan, mencari
   `dist/Vinyl-Setup-*.exe` terbaru, lalu memastikan
   `Get-AuthenticodeSignature.Status -eq "Valid"`. Nama penanda tangan
   dicetak ke log.

Dasar teknis (electron-builder 26.18.0 di `node_modules`):

- `app-builder-lib/out/codeSign/windowsSignToolManager.js:75` membaca
  `WIN_CSC_LINK`.
- `app-builder-lib/out/winPackager.js:104` membaca `WIN_CSC_KEY_PASSWORD`.

## 4. Alur macOS

1. **Siapkan sertifikat macOS (wajib)** mengimpor `.p12` ke keychain sementara,
   mengatur `CSC_KEYCHAIN`, dan menyalakan auto-discovery. Secret kosong
   menggagalkan job.
2. **Siapkan notarization (wajib)** menulis kredensial Apple ke `GITHUB_ENV`;
   bila salah satu kosong, job gagal. electron-builder memakai `notarytool`
   dan menstapel tiket notarisasi ke `Vinyl.app`.
3. `npm run release:mac` membangun DMG + ZIP universal dan mengunggahnya.
4. **Verifikasi tanda tangan dan notarization macOS** menjalankan
   `codesign --verify --deep --strict --verbose=2` dan `xcrun stapler
   validate` pada `Vinyl.app`. Kegagalan salah satunya menggagalkan workflow.

Bukti dukungan electron-builder:

- `app-builder-lib/out/mac/MacTargetHelper.js` (`notarizeIfProvided`) membaca
  `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, dan `APPLE_TEAM_ID`, lalu
  memanggil `@electron/notarize`.
- `@electron/notarize/lib/index.js` menstapel tiket setelah notarisasi.

## 5. Secret yang diperlukan

Windows:

- `WIN_CSC_LINK` — berkas `.pfx`/`.p12` base64 atau URL/path yang didukung
  electron-builder.
- `WIN_CSC_KEY_PASSWORD` — kata sandi sertifikat.

macOS:

- `MAC_CERTIFICATE_P12` — sertifikat Developer ID Application (base64).
- `MAC_CERTIFICATE_PASSWORD`
- `APPLE_ID`
- `APPLE_APP_SPECIFIC_PASSWORD`
- `APPLE_TEAM_ID`

Nilai secret tidak dibaca dari repo dan tidak dicatat di log.

## 6. Verifikasi lokal

Windows, setelah mengunduh installer dari release:

```powershell
Get-AuthenticodeSignature .\Vinyl-Setup-1.2.0.exe |
  Select-Object Status, StatusMessage, SignerCertificate
```

Status harus `Valid` dan `SignerCertificate` harus sertifikat yang diharapkan.

macOS, setelah mengunduh DMG/ZIP:

```bash
codesign --verify --deep --strict --verbose=2 /Applications/Vinyl.app
xcrun stapler validate /Applications/Vinyl.app
spctl --assess --type execute --verbose=4 /Applications/Vinyl.app
```

## 7. Batasan

- Repo tidak bisa membaca nilai GitHub Secrets; keberadaan sertifikat hanya
  bisa dibuktikan lewat workflow atau build bertanda tangan.
- Notarisasi memerlukan waktu dan koneksi ke Apple; kegagalan jaringan akan
  menggagalkan rilis (disengaja agar tidak terbit tanpa tiket).
- Build lokal tanpa environment sertifikat tetap unsigned dan hanya untuk
  pengujian, bukan untuk distribusi.
- Sertifikat yang kedaluwarsa akan menggagalkan signing; perpanjang sebelum
  membuat tag rilis.

## 8. Langkah berikutnya

1. Jalankan workflow pada tag percobaan untuk memastikan kedua secret terbaca.
2. Simpan tanggal kedaluwarsa sertifikat Windows dan Apple di catatan rilis.
3. Pertimbangkan pemeriksaan `spctl` di CI macOS bila kebijakan Gatekeeper
   runner mengizinkannya.
