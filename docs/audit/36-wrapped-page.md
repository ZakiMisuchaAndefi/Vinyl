# Wrapped — Halaman rekap tahunan

Tanggal: 8 Desember 2026
Status: selesai (langkah ketiga Wrapped)

## 1. Masalah

Data Wrapped sudah tercatat dan ikut cadangan, tetapi belum bisa dilihat
pengguna. Tanpa halaman rekap, seluruh pekerjaan fondasi hanya bisa diakses
lewat konsol dan tidak memberi nilai yang terlihat.

Halaman ini membaca agregasi yang sudah ada (`AM.Wrapped.report`) dan **tidak**
mengubah cara pencatatan atau bentuk penyimpanan.

## 2. Perubahan

| Berkas | Perubahan |
|---|---|
| `js/views.js` | View `wrappedView`, kartu ringkasan, grafik 12 bulan, peringkat trek/artis/album, pemilih tahun. |
| `js/wrapped.js` | `report()` menambahkan `topAlbums` (album + artis, jumlah lagu). |
| `js/app.js` | Rute `wrapped` dikenali dan dipetakan ke item navigasi. |
| `index.html` | Item navigasi **Wrapped** (ikon sparkles) di bagian Perpustakaan. |
| `js/i18n.js` | Terjemahan label halaman dan aturan angka (`N menit mendengarkan`, `N hari aktif`, `N menit · N putaran`, dan sebagainya). |
| `css/content.css` | Gaya hero, kartu statistik, grafik bulanan, peringkat, dan responsif. |
| `sw.js` | Versi cache dinaikkan ke `vinyl-v20` agar JS/CSS baru dipakai. |
| `test/wrapped-view.test.js` | 6 unit test markup, pemilihan tahun, escaping, dan keadaan kosong. |
| `test/wrapped.test.js` | Test agregasi `topAlbums` (total 25). |
| `test/e2e/listening-activity.spec.js` | Membuka `/wrapped` dan memeriksa kartu, 12 bulan, serta peringkat trek. |
| `test/i18n.test.js` | Test terjemahan teks dan aturan angka Wrapped. |

Tidak ada dependency baru dan tidak ada berkas JavaScript baru (jumlah berkas
`node --check` tetap 52).

## 3. Isi halaman

Rute: `/wrapped` dan `/wrapped?year=YYYY`.

1. **Kepala halaman** — judul, tahun terpilih, keterangan "hanya di perangkat
   ini", dan chip tahun bila data mencakup lebih dari satu tahun.
2. **Hero** — tahun besar dan total waktu mendengarkan. Bila total masih di
   bawah satu menit, yang ditampilkan adalah detik; bila detik belum ada,
   jumlah putaran.
3. **Kartu statistik** — waktu, putaran, hari aktif, trek unik, dan tingkat
   selesai.
4. **Aktivitas bulanan** — 12 batang, tinggi mengikuti detik mendengarkan
   (atau putaran bila detik belum ada). Nilai dan judul tiap batang memuat
   menit dan putaran.
5. **Trek teratas** — 10 trek dengan peringkat, artis · album, dan jumlah
   putaran.
6. **Artis teratas** dan **Album teratas** — dua kolom di layar lebar, satu
   kolom di layar sempit.

Bila belum ada data sama sekali, halaman menampilkan keadaan kosong dengan
tautan **Cari lagu** dan **Jelajahi**.

### Pemilihan tahun

- `availableYears()` menentukan chip yang tampil, terbaru lebih dulu.
- `?year=` hanya dipakai bila tahun itu benar-benar tersedia; selain itu
  halaman jatuh ke tahun terbaru. Ini mencegah URL lama menampilkan halaman
  kosong.
- Retensi 365 hari berarti biasanya hanya ada satu atau dua tahun.

## 4. Agregasi album

`report()` sekarang mengembalikan `topAlbums`:

```json
{
  "name": "Random Access Memories",
  "artist": "Daft Punk",
  "plays": 12,
  "seconds": 5400,
  "tracks": 2
}
```

Album tanpa nama dilewati. Album dengan nama sama dari artis berbeda dipisah,
sehingga "Greatest Hits" milik dua artis tidak tergabung. Urutan: putaran,
lalu detik, lalu nama.

## 5. Keamanan dan aksesibilitas

- Judul trek/artis/album berasal dari data pengguna dan di-escape dengan
  `AM.Utils.esc`.
- Blok teks peringkat memakai `data-i18n-skip` agar nama trek tidak ikut
  diterjemahkan.
- Chip tahun memakai tautan biasa sehingga navigasi keyboard dan SPA handler
  yang sudah ada tetap bekerja; tahun aktif diberi `aria-current="page"`.
- Grafik memakai teks bulan yang sudah dilokalkan `Intl.DateTimeFormat`, bukan
  gambar, sehingga tetap terbaca pembaca layar.
- Tidak ada permintaan jaringan; halaman hanya membaca `localStorage`.

## 6. Verifikasi

```powershell
node --check js/views.js
node --check js/wrapped.js
node --check js/app.js
node --check js/i18n.js
node --test test/wrapped-view.test.js test/wrapped.test.js test/i18n.test.js
npm test
npm run test:e2e
Get-ChildItem js,api,electron -Recurse -File -Filter *.js | ForEach-Object { node --check $_.FullName }
```

Hasil:

- 6 test view Wrapped dan 25 test modul Wrapped lulus.
- `npm test` **269 lulus**.
- `npm run test:e2e` **3 lulus**, termasuk kunjungan ke `/wrapped` (hero, lima
  kartu statistik, 12 bulan, dan trek E2E tampil di peringkat).
- `node --check` 52 berkas JavaScript: 0 gagal.
- Pemeriksaan browser pada data contoh: halaman tampil dalam bahasa Inggris,
  chip 2026/2025 berfungsi, peralihan tahun memperbarui total, dan tidak ada
  luapan horizontal pada lebar 1000 px.

## 7. Batasan

- Belum ada kartu gambar untuk dibagikan atau diunduh.
- Grafik bulanan hanya batang; belum ada tooltip interaktif atau perbandingan
  antar-tahun.
- Peringkat trek belum bisa diklik untuk memutar langsung; daftar masih
  informatif.
- Tidak ada filter per provider.

## 8. Langkah berikutnya

1. Kartu berbagi (render kanvas/SVG) berisi tahun, menit, dan top 5 trek.
2. Klik peringkat untuk memutar trek bila masih ada di perpustakaan.
3. Perbandingan tahun berjalan vs tahun sebelumnya bila data mencakup dua
   tahun.
