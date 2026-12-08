# Wrapped — Bagikan kartu lewat Web Share

Tanggal: 8 Desember 2026
Status: selesai (langkah kelima Wrapped)

## 1. Masalah

Kartu Wrapped sebelumnya hanya bisa diunduh sebagai berkas. Di ponsel,
pengguna harus mencari berkas itu di penyimpanan lalu membukanya dari aplikasi
pesan. Web Share API memungkinkan kartu dikirim langsung ke aplikasi tujuan
lewat lembar berbagi sistem, tanpa aplikasi perantara.

Berbagi tetap sepenuhnya di perangkat: berkas dibuat lokal, lalu diserahkan ke
lembar berbagi sistem hanya setelah pengguna menekan tombol dan memilih
tujuan.

## 2. Perubahan

| Berkas | Perubahan |
|---|---|
| `js/wrapped-card.js` | `supportsShare()` / `canShare()`, `share()` yang mengirim berkas PNG lewat `navigator.share`, dan cadangan otomatis ke unduhan. |
| `js/views.js` | Tombol **Bagikan** (primer) di kepala halaman Wrapped, hanya muncul bila berbagi berkas didukung; tombol **Unduh kartu** tetap ada. |
| `js/app.js` | Helper `currentWrappedReport()` dipakai bersama oleh aksi `wrapped-card` dan `wrapped-share`; aksi baru menangani sukses, batal, dan gagal. |
| `js/i18n.js` | Terjemahan "Bagikan", "Kartu Wrapped dibagikan.", dan pesan gagal berbagi. |
| `sw.js` | Versi cache naik ke `vinyl-v23` agar modul baru dipakai. |
| `test/wrapped-card.test.js` | 5 test baru: deteksi dukungan, berbagi PNG, cadangan unduhan, pembatalan pengguna, dan cadangan SVG saat render gagal. |
| `test/wrapped-view.test.js` | Tombol Bagikan muncul hanya saat `canShare()` benar; tombol Unduh tetap ada. |
| `test/e2e/listening-activity.spec.js` | Test E2E baru dengan `navigator.share` tiruan: tombol Bagikan mengirim satu berkas PNG bernama `vinyl-wrapped-YYYY.png` dan toast sukses muncul. |

Tidak ada dependency baru dan tidak ada berkas JavaScript baru.

## 3. Alur berbagi

1. `views.js` menanyakan `AM.WrappedCard.canShare()`. Bila browser tidak
   mendukung berbagi berkas, tombol Bagikan tidak dirender.
2. Saat diklik, `app.js` mengambil laporan tahun aktif lewat
   `currentWrappedReport()` (query `?year=` bila valid, selain itu tahun
   terbaru).
3. `AM.WrappedCard.share(report)` menyusun SVG yang sama dengan kartu unduhan,
   merendernya ke PNG, lalu membuat `File` `vinyl-wrapped-YYYY.png`.
4. `navigator.share({ files, title })` membuka lembar berbagi sistem. Judul
   berisi "Wrapped YYYY".
5. Hasil:
   - **berhasil** → `{ shared: true }`, toast "Kartu Wrapped dibagikan.";
   - **dibatalkan pengguna** (`AbortError`) → tidak ada toast dan **tidak**
     memaksa unduhan;
   - **berbagi berkas tidak didukung** → otomatis `download()` dan toast
     "Kartu Wrapped diunduh.";
   - **render PNG gagal** → cadangan unduhan (PNG atau SVG) dengan toast yang
     sama.

Dengan begitu tombol Bagikan tidak pernah berakhir diam tanpa hasil.

## 4. Deteksi dukungan

`canShare()` memeriksa tiga hal sebelum tombol ditampilkan:

- `navigator.share` dan `navigator.canShare` adalah fungsi;
- `File` dan `Blob` tersedia;
- `navigator.canShare({ files: [berkas uji] })` mengembalikan `true`.

Pemeriksaan memakai berkas uji kecil, bukan berkas kartu sebenarnya, sehingga
tidak ada render mahal saat halaman hanya dirender.

## 5. Keamanan dan privasi

- Isi kartu memakai jalur `build()` yang sama: escaping XML, pemotongan teks,
  dan sanitasi angka sudah diuji di `docs/audit/37-wrapped-card.md`.
- Berkas dibuat di perangkat dan hanya dikirim ke aplikasi yang dipilih
  pengguna di lembar berbagi. Aplikasi tidak mengunggah ke server sendiri dan
  tidak menyimpan token/rahasia.
- Pembatalan tidak memicu unduhan tak terduga.
- Tidak ada perubahan pada data Wrapped maupun cadangan.

## 6. Verifikasi

```powershell
node --check js/wrapped-card.js
node --check js/app.js
node --test test/wrapped-card.test.js test/wrapped-view.test.js test/i18n.test.js
npm test
npm run test:e2e
Get-ChildItem js,api,electron -Recurse -File -Filter *.js | ForEach-Object { node --check $_.FullName }
npm run smoke:playback
npm run smoke:desktop
```

Hasil:

- 13 test modul kartu, 9 test view Wrapped, dan 4 test i18n lulus.
- `npm test` **285 lulus**.
- `npm run test:e2e` **4 lulus**; test berbagi mengonfirmasi satu berkas PNG
  (nama, tipe, ukuran > 1 KB, judul "Wrapped YYYY") diterima `navigator.share`
  tiruan dan toast sukses tampil.
- `node --check` 53 berkas JavaScript: 0 gagal.
- `npm run smoke:playback` dan `npm run smoke:desktop` ok.

## 7. Batasan

- Berbagi bergantung pada dukungan browser. Desktop Firefox dan sebagian
  browser lama tidak mendukung berbagi berkas; tombol Bagikan disembunyikan
  dan pengguna memakai unduhan.
- Beberapa browser (mis. Safari) mensyaratkan `navigator.share` dipanggil
  langsung dari gestur pengguna. Karena PNG dirender lebih dulu, panggilan
  bisa ditolak; jalur cadangan akan mengunduh berkas, bukan gagal diam.
- Lembar berbagi dan aplikasi tujuan dikelola sistem operasi; aplikasi tidak
  bisa mengetahui apa yang dipilih pengguna setelah berkas diserahkan.
- Kartu tetap potret 4:5 tanpa varian persegi.

## 8. Langkah berikutnya

1. Varian ukuran 1080 × 1080 untuk unggahan persegi.
2. Pilihan menyertakan grafik bulanan atau top artis di kartu.
3. Perbandingan tahun berjalan vs tahun sebelumnya bila data mencakup dua
   tahun.
