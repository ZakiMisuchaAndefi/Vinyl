# P4 — Statistik aktivitas mendengarkan per hari

Tanggal: 7 Desember 2026
Status: selesai dan terverifikasi E2E

## 1. Masalah

Halaman **Sering Diputar** hanya menampilkan total `playCount` per trek. Tidak
ada angka harian, jumlah lagu yang benar-benar selesai, jumlah yang dilewati,
atau tingkat penyelesaian. Dampaknya, pengguna tidak bisa membedakan lagu yang
sering diputar dari lagu yang sering di-skip beberapa detik setelah mulai.

## 2. Perubahan

| Berkas | Perubahan |
|---|---|
| `js/activity.js` | Modul baru `AM.Activity`: bucket harian `plays`, `completions`, `skips`; ringkasan 7/90 hari; ekspor/impor cadangan; pembersihan; pelaporan kuota penuh lewat `storagefull`. |
| `js/player.js` | Mencatat putar saat ambang P5 tercapai, mencatat selesai pada akhir alami (termasuk fade-out otomatis), dan mencatat skip saat berpindah lagu sebelum selesai. |
| `js/views.js` | Halaman Sering Diputar menampilkan kartu ringkasan dan tabel 7 hari terakhir. |
| `js/app.js` | Cadangan JSON menyertakan `activity`; impor memakai mode gabung/ganti; "Hapus semua data" ikut membersihkan aktivitas. |
| `index.html`, `sw.js` | Memuat `js/activity.js`; precache dan versi cache dinaikkan ke `vinyl-v10`. |
| `css/content.css` | Gaya ringkasan dan tabel aktivitas, termasuk susunan dua kolom di layar sempit. |
| `js/i18n.js` | Terjemahan Inggris untuk judul, label tabel, dan label hari. |
| `test/activity.test.js` | 12 test: hitungan harian, hari kosong, tingkat selesai, data rusak, impor gabung/ganti, ekspor bolak-balik, pembersihan, dan kuota penuh. |
| `test/views-xss.test.js` | Test render halaman Sering Diputar dengan ringkasan aktivitas dan escaping aman. |
| `test/e2e/listening-activity.spec.js` | E2E: impor WAV lokal, skip setelah detik ke-6, biarkan lagu pendek selesai, cek 1 play/1 selesai/1 skip dan tingkat 50%, lalu muat ulang untuk memastikan data bertahan. |

## 3. Aturan yang dipakai

| Kejadian | Aturan |
|---|---|
| `plays` | Sama dengan ambang P5: 30 detik diputar, atau lagu < 30 detik yang selesai. Dihitung sekali per pemuatan. |
| `completions` | Lagu berakhir secara alami (`ended` atau fade-out otomatis di akhir lagu). Dihitung sekali per pemuatan. |
| `skips` | Berpindah lagu sebelum selesai setelah minimal 5 detik pemutaran. Ketukan tidak sengaja di awal lagu tidak dihitung. |
| Replay | Repeat satu dalam pemuatan yang sama tidak menggandakan putar/selesai, konsisten dengan `playCount`. |
| Tingkat selesai | `completions / (completions + skips)`. Bila keduanya nol, UI menampilkan `—`. |
| Penyimpanan | `localStorage` kunci `musik.activity.v1`, maksimum 90 hari, tanpa telemetry. |
| Cadangan | Ekspor menyertakan `activity.days`; mode gabung memakai nilai maksimum per hari agar pemulihan berulang tidak menggandakan angka; mode ganti menimpa seluruh bucket. |

Batas 5 detik dan 90 hari adalah keputusan implementasi, bukan angka yang
diklaim sebagai target produk. Keduanya bisa diubah di satu tempat
(`maybeRecordSkip` dan `MAX_DAYS`).

## 4. Perilaku pengguna

- Buka **Sering Diputar** untuk melihat empat angka ringkasan: Diputar,
  Selesai, Dilewati, dan Tingkat selesai.
- Tabel di bawahnya memecah angka yang sama untuk 7 hari terakhir, termasuk
  hari tanpa aktivitas.
- Data hanya ada di perangkat ini; tidak ada permintaan jaringan tambahan.
- Bila kuota penyimpanan penuh, toast T9 muncul dan perubahan terbaru
  dijelaskan mungkin tidak tersimpan.

## 5. Verifikasi

```powershell
node --check js/activity.js js/player.js js/views.js js/app.js js/i18n.js sw.js
node --test test/activity.test.js test/views-xss.test.js test/i18n.test.js test/sw-shell.test.js
npm test
npm run test:e2e
```

Hasil: 12 test aktivitas + 1 test render + 3 test i18n + 2 test precache lulus;
total `npm test` **108 lulus**. `npm run test:e2e` **3 lulus**, termasuk alur
skip/selesai nyata dengan WAV lokal, dan `npm run check:size` lulus.
