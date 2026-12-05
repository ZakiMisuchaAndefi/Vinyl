# P1-3d — Test otomatis menjadi gate CI

Tanggal: 5 Desember 2026
Status: selesai

## 1. Masalah

`npm test` sudah berisi 26 test, tetapi CI hanya memeriksa sintaks. Build rilis juga bisa berjalan tanpa menjalankan test, sehingga regresi logika bisa lolos ke installer.

Sebelum perubahan, `.github/workflows/check.yml` hanya memiliki langkah:

```yaml
- name: Periksa sintaks JavaScript
  run: find js api electron -type f -name '*.js' -print0 | xargs -0 -n1 node --check
```

## 2. Perubahan

| Berkas | Perubahan |
|---|---|
| `.github/workflows/check.yml` | Tambah langkah `npm test` setelah pemeriksaan sintaks. |
| `.github/workflows/release.yml` | Tambah langkah `npm test` pada job Windows dan macOS sebelum membangun installer/DMG. |

## 3. Verifikasi

```text
npm test
# 26 tests, 26 pass, 0 fail
```

Berkas workflow diperiksa secara manual: langkah test berada setelah `npm ci` dan sebelum perintah build di kedua job rilis.

## 4. Risiko residual

- Test yang ada belum mencakup browser/E2E; gate ini hanya menjaga logika unit dan parsing.
- Workflow belum dijalankan di GitHub pada commit ini karena perubahan masih lokal.

## 5. Langkah berikutnya

1. P1-3c: export/backup JSON untuk perpustakaan dan statistik.
2. Pertimbangkan E2E Playwright setelah alur utama stabil.
