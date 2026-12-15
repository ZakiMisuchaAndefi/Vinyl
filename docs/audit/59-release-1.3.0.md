# 59 — Rilis 1.3.0

Tanggal: 15 Desember 2026

## Ringkasan

Vinyl 1.3.0 terbit sebagai rilis GitHub penuh (bukan draf) dengan 8 aset
Windows dan macOS. Auto-update desktop membaca `latest.yml` versi 1.3.0.

| Item | Nilai |
|---|---|
| Tag | `v1.3.0` → commit `424d423` |
| Run rilis | `49509451522` — `completed / success` |
| Waktu terbit | `2026-12-15T09:42:10Z` |
| Installer Windows | `Vinyl-Setup-1.3.0.exe` (109,3 MiB) |
| DMG macOS | `Vinyl-1.3.0-universal.dmg` (212,9 MiB) |
| ZIP macOS | `Vinyl-1.3.0-universal.zip` (206,5 MiB) |
| Metadata update | `latest.yml`, `latest-mac.yml` (versi 1.3.0) |

## Kenapa signing dibuat opsional

Commit `e514ef0` menjadikan code signing wajib: workflow berhenti bila
`WIN_CSC_LINK`/`WIN_CSC_KEY_PASSWORD` atau sertifikat macOS tidak tersedia.
Repo ini tidak memiliki secret tersebut, sehingga run `49281684734` dan
`49283532409` gagal di langkah *"Siapkan sertifikat Windows (wajib)"* dan
release 1.3.0 tertahan sebagai draf tanpa aset.

Rilis 1.2.0 sebelumnya terbit tanpa sertifikat. Bukti: installer v1.2.0
diunduh lalu diperiksa dengan `Get-AuthenticodeSignature` dan menghasilkan
`Status: NotSigned` serta tidak ada `SignerCertificate`.

Perubahan pada `424d423`:

- *Siapkan sertifikat Windows*: pakai secret bila ada; bila kosong tulis
  peringatan dan `exit 0`.
- *Verifikasi tanda tangan Windows*: `NotSigned` menjadi peringatan, status
  lain yang tidak valid tetap menggagalkan job.
- *Siapkan sertifikat macOS* dan *Siapkan notarization*: opsional.
- *Verifikasi tanda tangan dan notarization macOS*: `codesign`/`stapler`
  yang gagal menjadi peringatan, bukan kegagalan.
- Job `terbitkan` berjalan selama job `windows` sukses
  (`if: !cancelled() && needs.windows.result == 'success'`), sehingga
  kegagalan macOS tidak menahan aset Windows.

Dengan begitu perilaku kembali setara 1.2.0: rilis tetap terbit, tetapi
pengguna Windows melihat peringatan SmartScreen dan pengguna macOS melihat
peringatan Gatekeeper sampai secret signing diisi.

## Verifikasi

- `js-yaml` memuat `.github/workflows/release.yml`; job terbaca:
  `siapkan-rilis, windows, macos, terbitkan`.
- `npm test`: 476 lulus.
- Run `49509451522`: keempat job `success`.
- API release menunjukkan `draft: false`, `prerelease: false`, 8 aset.
- Isi `latest.yml`: `version: 1.3.0`, berkas `Vinyl-Setup-1.3.0.exe`.

## Tindak lanjut

- Isi secret `WIN_CSC_LINK`, `WIN_CSC_KEY_PASSWORD`, `MAC_CERTIFICATE_P12`,
  `MAC_CERTIFICATE_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`,
  `APPLE_TEAM_ID` agar rilis berikutnya bertanda tangan dan dinotarisasi.
- Setelah secret ada, jalankan rilis berikutnya dan pastikan
  `Get-AuthenticodeSignature` menghasilkan `Status: Valid`.
