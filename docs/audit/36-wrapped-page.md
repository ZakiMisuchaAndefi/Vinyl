# Wrapped — Halaman rekap tahunan

Tanggal: 8 Desember 2026 (diperbarui 9 Desember 2026)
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
| `js/views.js` | View `wrappedView`, kartu ringkasan, grafik 12 bulan, peringkat trek/artis/album, pemilih tahun; peringkat trek ditandai `is-playable`. |
| `js/wrapped.js` | `report()` menambahkan `topAlbums` (album + artis, jumlah lagu). |
| `js/app.js` | Rute `wrapped` dikenali, dipetakan ke item navigasi, dan aksi `wrapped-play` memutar trek dari peringkat. |
| `index.html` | Item navigasi **Wrapped** (ikon sparkles) di bagian Perpustakaan. |
| `js/i18n.js` | Terjemahan label halaman dan aturan angka (`N menit mendengarkan`, `N hari aktif`, `N menit · N putaran`, dan sebagainya). |
| `css/content.css` | Gaya hero, kartu statistik, grafik bulanan, peringkat (termasuk hover/fokus baris yang bisa diputar), dan responsif. |
| `sw.js` | Versi cache dinaikkan ke `vinyl-v21` agar JS/CSS baru dipakai. |
| `test/wrapped-view.test.js` | 7 unit test markup, pemilihan tahun, escaping, keadaan kosong, dan baris trek yang bisa diputar. |
| `test/wrapped.test.js` | Test agregasi `topAlbums` (total 25). |
| `test/e2e/listening-activity.spec.js` | Membuka `/wrapped`, memeriksa kartu, 12 bulan, peringkat trek, lalu mengklik peringkat untuk memutar. |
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
   putaran. Setiap baris bisa diklik (atau Enter/Spasi lewat keyboard) untuk
   memutar peringkat mulai dari trek itu.
6. **Artis teratas** dan **Album teratas** — dua kolom di layar lebar, satu
   kolom di layar sempit.

Sejak 9 Desember 2026, bila tahun sebelumnya masih tersimpan, halaman juga
menampilkan panel **Dibanding tahun lalu** di antara kartu statistik dan grafik
bulanan. Panel berisi selisih menit, putaran, hari aktif, trek unik, serta
pergerakan peringkat trek. Rinciannya ada di
`docs/audit/41-wrapped-compare.md`.

Bila belum ada data sama sekali, halaman menampilkan keadaan kosong dengan
tautan **Cari lagu** dan **Jelajahi**. Saat ada data, kepala halaman juga
menampilkan tombol **Unduh kartu** (lihat `docs/audit/37-wrapped-card.md`).

### Memutar dari peringkat trek

- Baris trek memakai `data-action="wrapped-play"` + `data-track-id`, dengan
  `role="button"`, `tabindex="0"`, dan `aria-label` judul trek.
- Saat diklik, `app.js` menyusun antrean dari semua baris trek di daftar itu,
  menyaring id yang tidak lagi ada di perpustakaan/perangkat, lalu memutar
  mulai dari trek yang diklik (`playQueueIds` dengan konteks `wrapped`).
- Bila trek yang diklik sudah tidak tersedia, muncul toast
  "Lagu ini tidak lagi tersedia di perangkat ini." dan tidak ada antrean
  kosong yang diputar.
- Peringkat artis dan album tetap informatif (tidak bisa diklik), karena satu
  baris mewakili banyak trek.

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
  diterjemahkan; sub artis (jumlah lagu) tetap diterjemahkan.
- Baris trek yang bisa diputar memakai elemen non-tombol dengan
  `role="button"`; handler Enter/Spasi yang sudah ada di `app.js` menanganinya,
  dan gaya `:focus-visible` memberi cincin fokus yang jelas.
- Id trek di `data-track-id` di-escape; id yang tidak dikenal tidak pernah
  dipaksakan masuk antrean.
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

Hasil (diperbarui 9 Desember 2026):

- 9 test view Wrapped dan 28 test modul Wrapped lulus (termasuk perbandingan
  antar-tahun).
- `npm test` **299 lulus**.
- `npm run test:e2e` **5 lulus**, termasuk kunjungan ke `/wrapped` (hero, lima
  kartu statistik, 12 bulan, trek E2E tampil di peringkat), klik peringkat trek
  sampai pemutar berjalan, dan panel perbandingan tahunan.
- `npm run smoke:playback` dan `npm run smoke:desktop` ok setelah `app.js`
  berubah.
- `node --check` 89 berkas JavaScript di `js/`, `api/`, `electron/`, dan `test/`:
  0 gagal.
- Pemeriksaan browser pada data contoh: halaman tampil dalam bahasa Inggris,
  chip 2026/2025 berfungsi, peralihan tahun memperbarui total, jumlah lagu
  artis diterjemahkan, dan tidak ada luapan horizontal pada lebar 1000 px.

## 7. Batasan

- Belum ada pilihan tema terang khusus untuk kartu.
- Grafik bulanan hanya batang; belum ada tooltip interaktif. Perbandingan
  tahunan tersedia sebagai panel terpisah
  (`docs/audit/41-wrapped-compare.md`).
- Memutar dari peringkat bergantung pada lagu yang masih tersedia: trek lokal
  yang sudah dihapus dan trek online yang tidak lagi tersimpan dilewati
  (dengan toast bila yang diklik justru tidak ada).
- Tidak ada filter per provider.

## 8. Langkah berikutnya

1. ~~Kartu berbagi (render kanvas/SVG) berisi tahun, menit, dan top 5 trek.~~
   Selesai di `docs/audit/37-wrapped-card.md`.
2. ~~Klik peringkat untuk memutar trek bila masih ada di perpustakaan.~~
   Selesai: peringkat trek bisa diputar, dengan penyaringan id yang hilang.
3. ~~Perbandingan tahun berjalan vs tahun sebelumnya bila data mencakup dua
   tahun.~~ Selesai di `docs/audit/41-wrapped-compare.md`.
