# P1-3c2 — Impor dan pemulihan cadangan JSON

Tanggal: 5 Desember 2026
Status: selesai dan terverifikasi di server lokal + browser

## 1. Masalah

| # | Masalah | Bukti sebelum perubahan |
|---|---|---|
| 1 | P1-3c1 hanya bisa mengekspor cadangan; tidak ada antarmuka untuk memulihkannya. | Pengaturan Data hanya punya baris **Cadangkan data**. |
| 2 | File cadangan tidak divalidasi sebelum dipakai. | Belum ada pembaca/validator JSON cadangan. |
| 3 | Pengguna tidak punya pilihan aman antara menambah data atau mengganti seluruh data. | Belum ada mode gabung/ganti. |
| 4 | Metadata lokal hasil impor tidak punya file audio, sehingga pemutaran bisa gagal berulang tanpa penjelasan. | `js/player.js` selalu meminta `getAudioURL()` dan menganggap kegagalan bisa diulang. |

## 2. Perubahan

| Berkas | Perubahan |
|---|---|
| `index.html` | Tambah input statis tersembunyi `#backupInput` (`accept="application/json,.json"`). |
| `js/app.js` | Tambah baris **Pulihkan cadangan**, aksi `settings-import-backup`, `pickBackupFile()`, `handleBackupInputChange()`, `validateBackup()`, `chooseBackupMode()`, `applyImportedSettings()`, `restoreBackup()`, dan `readBackupFile()`. Ringkasan impor file audio mendukung `restored`. |
| `js/library.js` | Tambah `importData(payload, { mode })` untuk track, playlist, riwayat, dan pengaturan. File audio yang diimpor ulang menempel ke track hasil pemulihan lewat `fingerprint` tanpa duplikasi. Kunci pengaturan dari cadangan dibatasi daftar aman. |
| `js/online.js` | Tambah `importData(payload, { mode })` untuk lagu suka dan statistik putar. Mode ganti juga membersihkan localStorage meski data cadangan kosong. |
| `js/player.js` | Track lokal dengan `missingFile` langsung menghasilkan error `file-missing` yang tidak bisa diulang. |
| `js/views.js` | Badge **File audio belum ada** pada baris lagu lokal hasil pemulihan. |
| `css/content.css` | Gaya badge baris lagu. |
| `js/i18n.js` | Terjemahan Inggris untuk seluruh alur pulihkan, badge, error file, dan toast ringkasan. Badge dikecualikan dari daftar lewati terjemahan karena merupakan teks antarmuka. |
| `sw.js` | Naikkan versi cache ke `vinyl-v7`. |
| `test/online-plays.test.js` | Tambah test gabung, ganti, dan ganti dengan data kosong. |

## 3. Alur pengguna

1. **Pengaturan → Data → Pulihkan cadangan → Impor** membuka pemilih berkas JSON.
2. Berkas divalidasi:
   - ukuran maksimal 25 MB;
   - harus JSON yang bisa dibaca;
   - `format` harus `vinyl-backup`;
   - `version` harus `1`;
   - `library.tracks` harus berupa array.
3. Dialog menampilkan isi cadangan: lagu, playlist, riwayat, lagu suka, dan statistik putar.
4. Pengguna memilih:
   - **Gabungkan** — menambah data baru, mempertahankan koleksi saat ini. Statistik memakai nilai terbesar, bukan dijumlahkan. Pengaturan tidak diterapkan.
   - **Ganti data** — menghapus koleksi, playlist, riwayat, dan statistik saat ini, lalu menerapkan pengaturan dari cadangan setelah konfirmasi kedua.
5. Setelah pulih, lagu lokal tanpa file audio diberi badge **File audio belum ada**. Menekan putar menampilkan toast yang menyuruh mengimpor ulang file musik, tanpa tombol **Coba lagi**.
6. Mengimpor file audio asli mencocokkan `fingerprint`; file ditempelkan ke track yang sudah dipulihkan sehingga playlist dan statistik tetap utuh.

## 4. Format dan pengamanan

- Format cadangan tetap sama dengan P1-3c1:
  ```json
  {
    "format": "vinyl-backup",
    "version": 1,
    "exportedAt": "...",
    "library": { "tracks": [], "playlists": [], "history": [], "settings": {} },
    "online": { "likes": [], "plays": [] },
    "activity": { "version": 1, "days": {} }
  }
  ```
- Field `activity` (P4) opsional dan divalidasi per tanggal/angka; mode gabung memakai nilai maksimum per hari, mode ganti menimpa seluruh bucket. Cadangan lama tanpa field ini tetap diterima.
- Kunci pengaturan yang boleh dipulihkan dibatasi daftar `RESTORABLE_SETTINGS` (tema, bahasa, volume, Audio Lab, dan seterusnya). Kunci asing seperti `__proto__` diabaikan.
- Nilai pengaturan disanitasi: tema hanya `dark`/`light`, bahasa hanya `id`/`en`, `repeat` hanya `off`/`one`/`all`, `eqGains` harus 10 angka, dan nilai boolean dinormalisasi.
- Track dengan id online (`youtube:`, `itunes:`, `audius:`) tidak dimasukkan ke perpustakaan lokal; data online ditangani modul `online.js`.
- File audio dan sampul tidak pernah masuk berkas cadangan.

## 5. Verifikasi

### Otomatis

```text
npm test
# 30 tests, 30 pass, 0 fail

node --check js/app.js js/library.js js/online.js js/player.js js/views.js js/i18n.js sw.js test/online-plays.test.js
# semua lulus

git diff --check
# bersih (hanya peringatan CRLF bawaan Git)
```

### Browser (server lokal, port 41731)

1. Buka `/settings/data`, baris **Restore backup** muncul di antara **Back up data** dan **Delete all data**.
2. Ekspor cadangan menghasilkan JSON `vinyl-backup` versi 1.
3. Unggah cadangan uji berisi 1 lagu lokal, 1 playlist, 1 riwayat, 1 lagu suka, dan 1 statistik putar.
   - Dialog menampilkan hitungan yang benar dalam bahasa Inggris.
   - **Merge** menghasilkan toast `Backup merged: 1 new song · 0 songs updated · 1 new playlist · 1 liked song · 1 play stat.` dan peringatan lagu lokal tanpa audio.
   - Pengaturan tidak berubah pada mode gabung.
   - **Replace data** setelah konfirmasi menghasilkan toast `Backup restored: ...`, mengganti koleksi/riwayat/statistik, serta menerapkan tema terang, volume 0,5, acak aktif, dan ulangi semua.
4. Badge baris lagu berubah menjadi **Audio file missing** saat bahasa Inggris.
5. Menekan putar lagu tanpa file menghasilkan `playError.code = "file-missing"`, toast bahasa Inggris, dan hanya tombol tutup/lewati — tanpa **Try again**.
6. Impor ulang file audio dengan `fingerprint` yang cocok:
   - `summary.restored = 1`, `added = 0`;
   - `missingFile` berubah dari `true` menjadi `false`;
   - jumlah track tidak bertambah dan playlist tetap menunjuk id yang sama;
   - blob file tersimpan.
7. Mode ganti dengan data online kosong menulis `{"version":1,"tracks":[]}` ke `musik.online.likes.v1` dan `musik.online.plays.v1`; setelah muat ulang, statistik dan lagu suka tetap kosong.
8. Tombol **Impor** pada baris pulihkan benar-benar memanggil `#backupInput.click()`.
9. Konsol browser tidak menampilkan error pada seluruh alur.

## 6. Risiko residual

- Cadangan tetap tidak membawa file audio; pemulihan di perangkat baru memerlukan impor ulang file musik.
- Belum ada test otomatis untuk `library.importData()` karena bergantung pada IndexedDB; verifikasi masih lewat browser.
- Cadangan besar (ribuan lagu dengan lirik) belum diuji untuk waktu baca dan ukuran.
- `eqGains` divalidasi panjangnya, tetapi nilai ekstrem tetap dapat membuat suara tidak nyaman; pengguna masih bisa mengatur ulang di Audio Lab.

## 7. Langkah berikutnya

1. Pertimbangkan E2E Playwright untuk alur ekspor → hapus data → impor.
2. Tinjau kebutuhan membawa file audio atau sampul secara opsional di cadangan.
3. Evaluasi proxy Invidious saat ada instance stabil agar pemutaran web tidak bergantung pada iframe.
