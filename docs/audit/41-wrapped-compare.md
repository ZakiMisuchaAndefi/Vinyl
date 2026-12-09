# Wrapped — Perbandingan antar-tahun

Tanggal: 9 Desember 2026
Status: selesai

## 1. Masalah

Halaman Wrapped sudah menampilkan rekap satu tahun, tetapi pengguna tidak bisa
melihat apakah tahun ini lebih aktif daripada tahun sebelumnya. Data per trek
per hari sudah tersedia, sehingga perbandingan bisa dihitung tanpa mengubah
skema penyimpanan atau menambah unggahan jaringan.

## 2. Perubahan

| Berkas | Perubahan |
|---|---|
| `js/wrapped.js` | Helper `compare(year, options)` mengembalikan laporan tahun berjalan, laporan tahun sebelumnya, `hasPrevious`, delta menit/putaran/trek unik/hari aktif, dan pergerakan peringkat hingga 5 trek (bisa diatur lewat `limit`). |
| `js/views.js` | Panel **Dibanding tahun lalu** berisi empat kartu selisih dan daftar pergerakan peringkat; hanya dirender bila tahun sebelumnya punya aktivitas. |
| `css/content.css` | Gaya kartu selisih, status naik/turun/tetap/baru, daftar pergerakan, dan responsif 4 → 2 → 1 kolom. |
| `js/i18n.js` | Terjemahan judul panel, label "Tahun lalu", "Tidak berubah", "Tetap", "Baru", aturan `+N menit`, `-N putaran`, `+N hari aktif`, `-N lagu`, `Naik N`, dan `Turun N`. |
| `sw.js` | Versi cache dinaikkan ke `vinyl-v25` karena JS/CSS berubah. |
| `test/wrapped.test.js` | 3 test `compare`: delta dan peringkat, tahun sebelumnya tanpa data, serta batas jumlah trek. |
| `test/wrapped-view.test.js` | 2 test markup panel, escaping data pengguna, dan panel yang disembunyikan. |
| `test/e2e/listening-activity.spec.js` | Test E2E yang mencatat aktivitas tahun sebelumnya lalu memeriksa panel, selisih, dan pergerakan peringkat. |

Tidak ada dependency baru dan tidak ada perubahan bentuk data `musik.wrapped.v1`.

## 3. Perilaku

`compare(year)` memakai `report(year)` dan `report(year - 1)` yang sudah ada:

```json
{
  "year": 2026,
  "previousYear": 2025,
  "hasPrevious": true,
  "delta": {
    "minutes": 120,
    "plays": 14,
    "uniqueTracks": -2,
    "activeDays": 5
  },
  "tracks": [
    {
      "id": "youtube:abc",
      "rank": 1,
      "previousRank": 3,
      "change": 2,
      "isNew": false
    }
  ]
}
```

- `hasPrevious` bernilai benar bila tahun sebelumnya punya putaran, selesai,
  skip, atau detik. Panel tidak dirender bila nilainya salah, sehingga tahun
  pertama pemakaian tidak menampilkan perbandingan kosong.
- `delta` adalah nilai tahun berjalan dikurangi tahun sebelumnya. Nilai negatif
  berarti tahun ini lebih sedikit.
- `change` positif berarti trek naik peringkat; `0` berarti tetap; `null` dan
  `isNew: true` berarti trek tidak ada di peringkat tahun sebelumnya.
- Daftar pergerakan memakai 5 trek teratas tahun berjalan (dapat diubah lewat
  `options.limit`, maksimum 20). Hanya peringkat trek yang dibandingkan; artis
  dan album tetap informatif seperti sebelumnya.
- `compare()` mengembalikan laporan lengkap `current` dan `previous` agar
  pemanggil lain bisa memakai angka konteks tanpa menghitung ulang, tetapi
  panel hanya memakai delta dan pergerakan.

## 4. Tampilan

Panel muncul di antara kartu statistik dan grafik bulanan.

1. **Empat kartu selisih** — waktu, putaran, hari aktif, trek unik. Setiap kartu
   menampilkan selisih dengan tanda `+`/`-`, status warna, dan nilai tahun lalu.
2. **Pergerakan peringkat** — nomor peringkat saat ini, judul/artis trek, dan
   label `Naik N`, `Turun N`, `Tetap`, atau `Baru`. Bila tidak ada trek yang
   sama, muncul pesan "Belum ada lagu yang sama di kedua tahun."
3. **Subbagian** — `YYYY · hanya di perangkat ini`, memakai tahun sebelumnya.

Nama trek dan artis memakai `data-i18n-skip`; seluruh teks antarmuka mengikuti
bahasa aktif. Tidak ada tombol putar baru di panel ini, sehingga handler
`wrapped-play` dan antrean yang sudah ada tidak berubah.

## 5. Retensi dan batas

- Data tetap dibatasi 365 hari. Pada akhir Desember, data tahun sebelumnya bisa
  saja sudah keluar dari retensi; dalam kondisi itu `hasPrevious` bernilai salah
  dan panel disembunyikan. Ini disengaja, bukan data hilang saat perbandingan.
- Test E2E memilih tanggal `hari ini - 364 hari`; bila tanggal itu bukan tahun
  sebelumnya (misalnya dijalankan 31 Desember), test dilewati dengan alasan yang
  jelas. Test unit memakai tanggal tetap dan selalu berjalan.
- Perbandingan hanya menghitung data yang masih tersimpan; impor/cadangan tetap
  memakai aturan retensi dan batas ukuran yang sama.

## 6. Verifikasi

```powershell
node --check js/wrapped.js
node --check js/views.js
node --check js/i18n.js
node --check sw.js
node --test test/wrapped.test.js test/wrapped-view.test.js test/i18n.test.js
npm test
npm run test:e2e
Get-ChildItem js,api,electron,test -Recurse -File -Filter *.js |
  ForEach-Object { node --check $_.FullName }
npm run smoke:playback
npm run smoke:desktop
```

Hasil:

- `npm test` **299 lulus**, termasuk 3 test `compare`, 2 test panel view, dan
  test terjemahan aturan selisih.
- `npm run test:e2e` **5 lulus**; test panel memakai bahasa Indonesia secara
  eksplisit agar label yang diperiksa stabil.
- `node --check` 89 berkas JavaScript: 0 gagal.
- `smoke:playback` dan `smoke:desktop` ok.

## 7. Batasan

- Belum ada grafik garis khusus perbandingan bulanan; panel hanya menampilkan
  total tahunan dan peringkat trek.
- Trek yang turun ke luar 5 besar tidak ditampilkan sebagai baris tersendiri;
  daftar berfokus pada 5 trek teratas tahun berjalan.
- Perbandingan tidak menghitung ulang data yang sudah kedaluwarsa; pengguna
  hanya melihat tahun yang masih tersimpan.
