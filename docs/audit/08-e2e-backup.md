# P1-4 — E2E Playwright untuk cadangkan, hapus, dan pulihkan data

Tanggal: 5 Desember 2026
Status: selesai dan terverifikasi lokal

## 1. Masalah

| # | Masalah | Bukti sebelum perubahan |
|---|---|---|
| 1 | Alur ekspor, hapus data, dan impor cadangan belum diuji sebagai satu rangkaian. | Verifikasi P1-3c1/P1-3c2 dilakukan manual di browser. |
| 2 | Regresi pada `exportData()`/`importData()` atau tombol Pengaturan → Data bisa lolos tanpa terdeteksi. | `npm test` hanya menguji modul Node tanpa DOM/IndexedDB. |
| 3 | CI belum menjalankan aplikasi nyata di browser. | `.github/workflows/check.yml` hanya menjalankan `node --check` dan `npm test`. |
| 4 | `node --test` ikut memindai seluruh isi `test/`, sehingga berkas E2E bisa dijalankan sebagai test Node. | Setelah `test/e2e/` dibuat, `npm test` tanpa pola berkas menggantung. |

## 2. Perubahan

| Berkas | Perubahan |
|---|---|
| `test/e2e/server.js` | Server statis Node bawaan tanpa dependensi. Menyajikan root repo, MIME type yang benar, `Cache-Control: no-store`, fallback SPA ke `index.html`, dan menolak `/api/*` serta berkas internal. |
| `playwright.config.js` | Konfigurasi Chromium, `baseURL` `http://127.0.0.1:4173`, satu worker, `serviceWorkers: "block"`, trace/screenshot saat gagal, dan `webServer` otomatis. |
| `test/e2e/backup-restore.spec.js` | Dua test E2E: (1) ekspor → hapus lewat UI → data pengganggu → impor **Ganti data**; (2) ekspor → ganti isi perangkat → impor **Gabungkan**. Keduanya memverifikasi track, playlist, pengaturan, lagu suka, statistik putar, dan badge file audio hilang. |
| `package.json` | Tambah script `test:e2e`; ubah `test` menjadi `node --test "test/*.test.js"` agar folder E2E tidak ikut dipindai. |
| `.gitignore` | Abaikan `test-results/`, `playwright-report/`, dan `blob-report/`. |
| `.github/workflows/check.yml` | Job `e2e` terpisah: `npm ci`, pasang Chromium Playwright, jalankan `npm run test:e2e`, unggah laporan bila gagal. |

`@playwright/test` adalah devDependency. Tidak ada dependensi runtime baru.

## 3. Skenario test

1. Buka `/`, tunggu `AM.Library.state.ready`.
2. Tandai onboarding selesai lewat `AM.Library.setSetting("onboardingDone", true)` lalu muat ulang.
3. Impor satu WAV kecil melalui `AM.Library.importFiles()` dengan metadata eksplisit.
4. Buat playlist, atur tema `light`, volume `0.42`, shuffle `true`, repeat `all`.
5. Tambah satu lagu suka dan satu statistik putar online.
6. Buka `/settings/data`, klik **Ekspor**, tangkap unduhan, dan validasi JSON:
   - `format` = `vinyl-backup`, `version` = `1`;
   - satu track dan satu playlist yang benar;
   - pengaturan, lagu suka, dan `playCount` ikut terekspor.
7. Klik **Hapus semua data** dan konfirmasi. Pastikan koleksi dan playlist kosong.
8. Tambah lagu, playlist, pengaturan, dan data online pengganggu.
9. Unggah cadangan melalui `#backupInput`, pilih **Ganti data**, lalu konfirmasi.
10. Verifikasi:
    - hanya track dan playlist dari cadangan yang tersisa;
    - track lokal hasil pulih punya `missingFile: true`;
    - pengaturan kembali ke nilai cadangan dan tema DOM menjadi `light`;
    - lagu suka/statistik pengganggu hilang, data cadangan kembali;
    - setelah muat ulang `/songs`, badge **File audio belum ada** tampil satu kali;
    - data online tetap sama setelah muat ulang.

Test memblokir permintaan ke host selain `127.0.0.1`, `data:`, dan `blob:` supaya tidak bergantung pada jaringan eksternal.

### Skenario mode Gabungkan

1. Siapkan data A: lagu lokal, playlist, pengaturan `light`/`0.42`/shuffle/repeat, satu lagu suka, dan satu statistik putar.
2. Ekspor data A.
3. Kosongkan perpustakaan, lalu siapkan data B: lagu lain, playlist lain, pengaturan `dark`/`0.7`, serta data online B.
4. Tambahkan juga id lagu suka dan statistik yang sama dengan data A tetapi dengan nilai lebih rendah.
5. Impor cadangan A dengan mode **Gabungkan**.
6. Verifikasi:
   - lagu dan playlist A serta B sama-sama ada;
   - pengaturan perangkat tetap milik B karena mode gabungkan tidak menerapkan pengaturan cadangan;
   - lagu suka tidak duplikat;
   - statistik putar memakai nilai terbesar (`max`), bukan dijumlahkan;
   - hanya lagu A yang mendapat badge file audio hilang.

## 4. Perintah dan hasil

```powershell
npx playwright install chromium
npm run test:e2e
# 2 passed (22.2s)

npm test
# tests 30, pass 30, fail 0

node --check test/e2e/server.js
node --check test/e2e/backup-restore.spec.js
node --check playwright.config.js
git diff --check
```

## 5. Catatan

- Server test hanya untuk E2E, bukan pengganti server produksi/Vercel.
- `serviceWorkers: "block"` mencegah cache lama menutupi perubahan aset saat test.
- Job E2E di CI memasang Chromium dengan `npx playwright install --with-deps chromium`.
- Laporan HTML Playwright diunggah sebagai artefak hanya bila job gagal.

## 6. Tindak lanjut

- Pantau job `e2e` di CI pada push/PR berikutnya; bila stabil, pertimbangkan menjadikannya gate rilis.
- Tambah smoke test desktop Electron dengan Playwright `_electron.launch()` bila dibutuhkan.
- Evaluasi kembali proxy Invidious saat ada instance publik yang stabil.
- Lanjutkan review packaging, code signing, dan kepatuhan legal sesuai backlog audit.
