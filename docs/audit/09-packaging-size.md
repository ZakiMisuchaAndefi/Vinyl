# P1-5 — Optimasi ukuran build Windows dan penjaga budget

Tanggal: 5 Desember 2026
Status: selesai dan terverifikasi dengan build lokal

## 1. Masalah

| # | Masalah | Bukti sebelum perubahan |
|---|---|---|
| 1 | Semua 55 locale Chromium ikut dikemas. | `dist/win-unpacked/locales` berisi 55 berkas, 51.195.034 byte (48,82 MiB). |
| 2 | Aset referensi desain yang tidak dipakai ikut masuk `app.asar`. | `assets/figma-ref/figma-miniplayer.png` (123.574 byte) tidak direferensikan di `index.html`, `css/`, `js/`, `sw.js`, atau manifest. |
| 3 | Tidak ada pemeriksaan otomatis yang mencegah kenaikan ukuran build. | Belum ada script budget; `.github/workflows/release.yml` langsung menerbitkan hasil build. |

## 2. Perubahan

| Berkas | Perubahan |
|---|---|
| `package.json` | Tambah `build.electronLanguages: ["en-US", "id"]`; kecualikan `assets/figma-ref/**/*` dari `build.files`; tambah script `check:size`. |
| `scripts/check-size.js` | Menghitung ukuran installer dan `dist/win-unpacked`, membandingkan dengan budget 130 MiB / 380 MiB, dan gagal bila melewati batas. |
| `.github/workflows/release.yml` | Jalankan `npm run check:size` setelah build Windows. Release tetap draf sampai job `terbitkan`, jadi build yang melewati budget tidak akan terbit. |

## 3. Hasil build

Perintah:

```powershell
npm run dist
npm run check:size
```

| Metrik | Sebelum | Sesudah | Perubahan |
|---|---:|---:|---:|
| Installer `Vinyl-Setup-1.2.0.exe` | 117,50 MiB | **109,26 MiB** | -8,24 MiB |
| `dist/win-unpacked` | 360,80 MiB | **313,23 MiB** | -47,57 MiB |
| Berkas locale | 55 berkas, 48,82 MiB | **2 berkas, 1,18 MiB** | -47,64 MiB |
| `app.asar` | 3,82 MiB (audit) | 3,89 MiB | +0,07 MiB |

Locale yang tersisa: `en-US.pak` dan `id.pak`. Ini sesuai bahasa antarmuka Vinyl (`en`/`id`).

Pemeriksaan isi `app.asar`:

```powershell
node_modules\.bin\asar.cmd list dist\win-unpacked\resources\app.asar |
  Select-String -Pattern 'figma-ref|index.html|js\\app.js'
```

Hasil: `\index.html` dan `\js\app.js` ada; tidak ada entri `figma-ref`.

## 4. Budget

Budget awal yang dipakai `scripts/check-size.js`:

- installer NSIS ≤ **130 MiB**;
- `dist/win-unpacked` ≤ **380 MiB**.

Keduanya masih di bawah batas setelah optimasi. Budget dapat diperketat setelah beberapa rilis stabil.

## 5. Catatan

- `electronLanguages` hanya menyisakan locale Chromium. Berkas terjemahan aplikasi tetap ada di `js/i18n.js`.
- Build lokal melaporkan `no code signing certificate configured, signing is skipped`; ini sesuai kondisi Windows saat ini.
- Verifikasi secret code signing di GitHub Actions belum bisa dilakukan dari repo. Jangan hapus `CSC_IDENTITY_AUTO_DISCOVERY: "false"` sampai sertifikat Windows benar-benar tersedia.
- `assets/figma-ref/` tetap disimpan di repo sebagai referensi desain; hanya dikecualikan dari paket build.

## 6. Tindak lanjut

- Verifikasi `WIN_CSC_LINK`/`WIN_CSC_KEY_PASSWORD` (atau nama secret yang dipakai) dan sertifikat macOS di GitHub Secrets.
- Tinjau kepatuhan sumber audio (`proxy`/Invidious vs `PLAN.md`) bersama pemilik produk.
- Pertimbangkan smoke test desktop Electron setelah proses signing stabil.
