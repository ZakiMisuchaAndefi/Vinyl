# P1-3c1 — Ekspor cadangan JSON

Tanggal: 5 Desember 2026
Status: selesai dan terverifikasi di server lokal + browser

## 1. Masalah

| # | Masalah | Bukti sebelum perubahan |
|---|---|---|
| 1 | Pengguna tidak punya cara mencadangkan perpustakaan sebelum mengganti perangkat atau membersihkan data. | Pengaturan hanya punya Impor musik, Demo, Penyimpanan, dan Hapus semua data. |
| 2 | Statistik putar online dan lagu suka hanya tersimpan di localStorage; tidak ikut data perpustakaan. | `js/online.js` menyimpan likes/plays sendiri tanpa fungsi ekspor. |
| 3 | Tidak ada format cadangan yang bisa dipakai ulang untuk impor. | Belum ada struktur JSON yang stabil dan berversi. |

## 2. Perubahan

| Berkas | Perubahan |
|---|---|
| `js/library.js` | Tambah `exportData()` yang mengembalikan `tracks`, `playlists`, `history`, dan `settings`. Lagu dihidrasi lebih dulu agar bentuk datanya konsisten. |
| `js/online.js` | Tambah `exportData()` yang mengembalikan `likes` dan `plays` lengkap dengan metadata lagu, jumlah putar, dan waktu putar terakhir. |
| `js/app.js` | Tambah `downloadJSON()`, `exportBackup()`, baris pengaturan **Cadangkan data**, aksi `settings-export`, dan entri indeks pencarian pengaturan. |
| `js/i18n.js` | Terjemahan Inggris untuk baris cadangan, tombol Ekspor, pesan gagal, dan aturan toast jumlah lagu/playlist/lagu suka. |
| `sw.js` | Naikkan versi cache ke `vinyl-v6`. |
| `test/online-plays.test.js` | Tambah test `exportData` untuk memastikan lagu suka dan statistik putar ikut terekspor. |

## 3. Format cadangan

```json
{
  "format": "vinyl-backup",
  "version": 1,
  "exportedAt": "2026-12-05T01:36:40.148Z",
  "library": {
    "tracks": [],
    "playlists": [],
    "history": [],
    "settings": {}
  },
  "online": {
    "likes": [],
    "plays": []
  },
  "activity": {
    "version": 1,
    "days": {
      "2026-12-07": { "plays": 4, "completions": 3, "skips": 1 }
    }
  }
}
```

Field `activity` ditambahkan oleh P4. Cadangan lama tanpa field ini tetap
bisa diimpor; mode ganti akan mengosongkan aktivitas karena seluruh data
diganti.

Nama berkas: `vinyl-backup-YYYY-MM-DD.json`.

File audio, sampul, dan blob tidak disertakan. Setelah impor di perangkat baru, metadata dan playlist tersedia, tetapi lagu lokal perlu file aslinya diimpor ulang.

## 4. Perilaku setelah perubahan

- **Pengaturan → Data → Cadangkan data → Ekspor** mengunduh satu file JSON.
- Toast menyebut jumlah lagu, playlist, dan lagu suka yang ikut terekspor.
- Lagu online yang pernah diputar tetap membawa `playCount` dan `lastPlayedAt`.
- Pengaturan yang tersimpan (tema, bahasa, kualitas streaming, Audio Lab, dan lainnya) ikut tercadang.
- Bila pembuatan berkas gagal, muncul toast error dan detailnya dicatat di konsol.

## 5. Verifikasi

### Otomatis

```text
npm test
# 27 tests, 27 pass, 0 fail

node --check js/app.js js/library.js js/online.js js/i18n.js sw.js test/online-plays.test.js
# semua lulus
```

### Browser (server lokal, port 41731)

1. Buka `/settings/data`.
   - Baris **Back up data** muncul di antara Storage dan Delete all data.
   - Tombol **Export** tersedia.
2. Tekan **Export** dengan `URL.createObjectURL` dipantau.
   - Blob JSON terbentuk (1.848 byte pada data uji).
   - `format: "vinyl-backup"`, `version: 1`, `exportedAt` terisi.
   - `library.history` berisi 1 entri, `library.settings` berisi 10 kunci.
   - `online.plays` berisi lagu uji dengan `playCount: 5`.
   - Toast: "Backup JSON downloaded: 0 songs · 0 playlists · 0 liked songs."
3. Konsol browser tidak menampilkan error.

## 6. Risiko residual

- Belum ada impor; file cadangan belum bisa dipulihkan dari antarmuka.
- File audio dan sampul tidak ikut, sehingga perangkat baru tetap membutuhkan impor ulang file musik.
- Belum ada test otomatis untuk `library.exportData()` karena bergantung pada IndexedDB.
- Ukuran cadangan belum dibatasi; perpustakaan dengan ribuan lagu dan lirik panjang bisa menghasilkan JSON besar.

## 7. Langkah berikutnya

1. P1-3c2: impor JSON dengan validasi `format`/`version`, pilihan gabung atau ganti, serta penanganan lagu tanpa file audio.
2. Tambah test untuk validasi berkas cadangan dan merge playlist/riwayat.
3. Pertimbangkan ekspor bertahap atau pemisahan berkas bila cadangan mulai besar.
