# Wrapped — Kartu berbagi

Tanggal: 8 Desember 2026
Status: selesai (langkah keempat Wrapped)

## 1. Masalah

Halaman `/wrapped` sudah menampilkan rekap, tetapi angkanya hanya bisa dilihat
di dalam aplikasi. Pengguna tidak punya cara membagikan ringkasan tahunannya
tanpa mengambil tangkapan layar penuh yang ikut menampilkan antarmuka.

Kartu ini dibuat **sepenuhnya di perangkat** dari `AM.Wrapped.report(year)`:
tidak ada unggahan gambar, tidak ada layanan pihak ketiga, dan tidak ada data
yang keluar dari perangkat.

## 2. Perubahan

| Berkas | Perubahan |
|---|---|
| `js/wrapped-card.js` (baru) | Penyusun SVG murni (`build`), nama berkas, dan `download()` yang merender PNG lewat Canvas dengan cadangan SVG. |
| `js/views.js` | Tombol **Unduh kartu** di kepala halaman Wrapped; hanya muncul bila ada data dan modul kartu tersedia. |
| `js/app.js` | Aksi `wrapped-card`: menentukan tahun aktif (query atau terbaru), mengambil laporan, mengunduh, dan memberi toast sukses/gagal. |
| `js/i18n.js` | Terjemahan tombol, toast, dan label kartu (`hanya di perangkat ini`, `Vinyl · hanya di perangkat ini`). |
| `index.html` | Script `wrapped-card.js` dimuat setelah `wrapped.js`. |
| `sw.js` | Precache kartu ditambahkan; versi cache naik ke `vinyl-v22`. |
| `test/wrapped-card.test.js` (baru) | 8 unit test: ukuran/maksimal 5 trek, escaping XML, pemotongan judul, laporan kosong, mode detik, terjemahan, nama berkas, dan penolakan di luar browser. |
| `test/wrapped-view.test.js` | Test tombol unduh muncul saat ada data dan tidak muncul saat kosong. |
| `test/e2e/listening-activity.spec.js` | Mengklik tombol dan menunggu unduhan bernama `vinyl-wrapped-YYYY.png` serta toast sukses. |

Tidak ada dependency baru. Berkas JavaScript bertambah satu (53 untuk
`node --check`).

## 3. Isi kartu

Ukuran 1080 × 1350 (potret 4:5), latar gelap dengan aksen merek:

1. Label **VINYL WRAPPED**, tahun besar, dan "Rekap tahunan".
2. Judul utama: menit mendengarkan (detik bila < 1 menit, putaran bila waktu
   belum tercatat).
3. Tiga kotak: putaran, hari aktif, trek unik.
4. **Trek teratas**: maksimal 5 trek dengan peringkat, judul, artis · album,
   dan jumlah putaran.
5. Footer "Vinyl · hanya di perangkat ini" dan tahun.

Label mengikuti bahasa aktif saat kartu dibuat (`AM.I18n.translate`), jadi
kartu berbahasa Inggris berisi "Top tracks", "617 minutes listened", dan
seterusnya. Nama trek/artis/album tetap apa adanya.

## 4. Alur unduh

1. `app.js` memilih tahun yang sama dengan halaman (query `?year=` bila valid,
   selain itu tahun terbaru).
2. `AM.WrappedCard.build(report)` menyusun SVG mandiri tanpa aset eksternal.
3. SVG dirender ke `<canvas>` 1080 × 1350 lewat `Image` data URL, lalu
   `canvas.toBlob("image/png")`.
4. Blob disimpan lewat `<a download>` dengan nama `vinyl-wrapped-YYYY.png`.
5. Bila canvas diblokir atau `toBlob` gagal, berkas SVG dengan nama yang sama
   tetap diunduh. Pengguna tidak pernah mendapat berkas kosong.

Tidak ada `fetch`, tidak ada `navigator.sendBeacon`, dan tidak ada penulisan
ke `localStorage` dari modul ini.

## 5. Keamanan dan batas data

- Semua teks pengguna melewati `escapeXml` (`& < > " '`), termasuk `aria-label`
  dan `<title>` SVG.
- Karakter kendali dibuang dan spasi dirapikan; judul/artis dipotong dengan
  elipsis agar tata letak tidak rusak.
- Hanya maksimal lima trek yang digambar; angka difilter ke bilangan bulat
  positif.
- SVG memakai font sistem dan bentuk vektor, tanpa URL eksternal, sehingga
  canvas tidak menjadi *tainted* dan tidak ada permintaan jaringan.
- Tombol hanya muncul saat ada data, sehingga tidak ada unduhan kartu kosong.
- Kegagalan render tidak melempar error ke UI: toast "Gagal membuat kartu
  Wrapped." ditampilkan lewat jalur aksi yang sudah ada.

## 6. Verifikasi

```powershell
node --check js/wrapped-card.js
node --test test/wrapped-card.test.js test/wrapped-view.test.js test/i18n.test.js
npm test
npm run test:e2e
Get-ChildItem js,api,electron -Recurse -File -Filter *.js | ForEach-Object { node --check $_.FullName }
npm run smoke:playback
npm run smoke:desktop
```

Hasil:

- 8 test modul kartu, 8 test view Wrapped, dan 4 test i18n lulus.
- `npm test` **279 lulus**.
- `npm run test:e2e` **3 lulus**; E2E mengunduh kartu dan memeriksa nama
  berkas serta toast sukses.
- `node --check` 53 berkas JavaScript: 0 gagal.
- Pemeriksaan browser (Playwright, halaman berbahasa Inggris): tombol
  "Download card", unduhan `vinyl-wrapped-2026.png`, toast
  "Wrapped card downloaded.", dan PNG 1080 × 1350 berisi label Inggris yang
  benar.
- Kartu contoh juga dirender terpisah ke PNG untuk pemeriksaan visual: teks
  tidak terpotong, lima trek muat, dan tidak ada elemen yang meluber.

## 7. Batasan

- Web Share API hanya dipakai bila browser mendukung berbagi berkas; bila
  tidak, tombol **Bagikan** tidak ditampilkan dan pengguna memakai **Unduh
  kartu**.
- Ukuran tetap potret 4:5; belum ada varian persegi atau stories.
- Kartu memuat top 5 trek saja dan tidak menyertakan grafik bulanan.
- Bila canvas diblokir browser, hasilnya SVG (tetap tajam, tetapi sebagian
  aplikasi pesan tidak menampilkannya sebagai gambar).
- Tidak ada pilihan tema terang untuk kartu.

## 8. Langkah berikutnya

1. ~~Tombol **Bagikan** memakai `navigator.canShare({ files })` bila tersedia,
   dengan unduhan sebagai cadangan.~~ Selesai di
   `docs/audit/38-wrapped-share.md`.
2. Varian ukuran 1080 × 1080 untuk unggahan persegi.
3. Pilihan menyertakan grafik bulanan atau top artis di kartu.
