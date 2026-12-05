# P1-3b — Halaman Most Played

Tanggal: 5 Desember 2026
Status: selesai dan terverifikasi di server lokal + browser

## 1. Masalah

| # | Masalah | Bukti sebelum perubahan |
|---|---|---|
| 1 | Data `top` sudah bisa dipakai queue, tetapi tidak ada rute atau tombol yang membukanya. | `js/app.js` hanya punya `idsFromQueue("top")`; `KNOWN_ROUTES` tidak memuat `top`. |
| 2 | Pengguna tidak bisa melihat lagu mana yang paling sering diputar. | `js/views.js` belum punya tampilan untuk statistik putar. |
| 3 | Angka putar lagu lokal dan online tidak pernah ditampilkan bersama. | Halaman Favorit memisahkan sumber, tetapi tidak ada ringkasan jumlah putar. |

## 2. Perubahan

| Berkas | Perubahan |
|---|---|
| `js/views.js` | Tambah `topPlayedView`: ringkasan total lagu dan total putaran, bagian "Dari perpustakaan" dan "Dari YouTube", tombol Putar/Acak, serta keadaan kosong. Kedua daftar diurutkan berdasarkan jumlah putar lalu waktu putar terakhir. |
| `js/app.js` | Tambah rute `top`, pemetaan navigasi, aksi `play-top`/`shuffle-top`, fungsi `playTop()`, dan label antrean "Sering Diputar". |
| `index.html` | Tambah item sidebar "Sering Diputar" dengan ikon grafik dan simbol `i-chart`. |
| `js/i18n.js` | Terjemahan Inggris untuk judul, keadaan kosong, ringkasan "lokal dan YouTube", serta aturan jumlah putaran. |
| `sw.js` | Naikkan versi cache ke `vinyl-v5` agar kerangka aplikasi yang berubah ikut diperbarui. |

## 3. Perilaku setelah perubahan

- Sidebar menampilkan **Sering Diputar** di bawah Riwayat.
- Halaman `/top` menampilkan total lagu, total putaran, sumber lagu, dan dua daftar terurut.
- Tombol **Putar** memutar antrean gabungan dari lagu lokal dan online; **Acak** memakai antrean yang sama dalam mode acak.
- Menekan satu baris memulai lagu itu dengan antrean `top` yang sama.
- Bila belum ada lagu yang diputar, halaman menampilkan ajakan mencari lagu atau menjelajah.
- Label antrean pemutar menjadi "Sering Diputar", bukan "Perpustakaan".

## 4. Verifikasi

### Otomatis

```text
npm test
# 26 tests, 26 pass, 0 fail

node --check js/views.js js/app.js js/i18n.js sw.js
# semua lulus
```

### Browser (server lokal, port 41731)

1. Buka `/top`.
   - Judul halaman: "Most Played" (bahasa Inggris).
   - Item sidebar "Most Played" aktif.
   - Ringkasan: "1 song · 2 plays · local and YouTube".
   - Bagian "From YouTube": "1 song · 2 plays · stored on this device".
   - Baris lagu "Get Lucky" memakai `data-queue-type="top"`.
2. Tekan tombol **Putar**.
   - Pemutaran berjalan (`isPlaying: true`).
   - `AM.Player.getState().context` menjadi `{ type: "top", label: "Sering Diputar" }`.
   - Jumlah putar bertambah tepat satu untuk satu pemutaran baru; tidak ada error konsol.
3. Tekan tombol putar pada baris lagu.
   - Lagu yang sama dimuat ulang dan diputar dengan antrean `top`.

## 5. Risiko residual

- Halaman menampilkan dua bagian terpisah, bukan satu peringkat global; antrean yang diputar tetap gabungan dan terurut benar.
- Belum ada tombol untuk menghapus statistik putar.
- Belum ada E2E otomatis untuk rute dan interaksi halaman ini.

## 6. Langkah berikutnya

1. P1-3c: export/backup JSON untuk perpustakaan dan statistik, beserta alur impor.
2. Tambahkan `npm test` ke CI sebagai gate sebelum build/release.
3. Pertimbangkan satu peringkat global di halaman Most Played setelah ada desain kolom jumlah putar.
