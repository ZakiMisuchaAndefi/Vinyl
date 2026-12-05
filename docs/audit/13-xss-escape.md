# P1-9 — Verifikasi escaping `innerHTML` (S4)

Tanggal: 5 Desember 2026
Status: selesai; tidak ditemukan jalur XSS aktif, ditambah test regresi

## 1. Masalah

Audit awal (`docs/audit/00-audit.md`, S4) mencatat banyak sink `innerHTML` dan belum memverifikasi apakah data dari YouTube, metadata file, atau cadangan impor selalu di-escape. Data judul, artis, album, nama playlist, dan URL sampul adalah input tidak tepercaya.

## 2. Cakupan yang diperiksa

| Berkas | Sink yang diperiksa | Hasil |
|---|---|---|
| `js/views.js` | Semua template halaman, kartu, baris lagu lokal/online, riwayat, antrean, pencarian, detail album/artis/playlist/genre, pengaturan | Semua interpolasi data dinamis memakai `esc()`/`U.esc()` atau melewati helper yang sudah meng-escape (`emptyState`, `section`, `pageHead` untuk judul). |
| `js/app.js` | Sidebar playlist, antrean, panel lirik, dialog playlist/track picker, impor, pencarian pengaturan, cadangan | ID, nama, judul, artis, album, pesan error, dan lirik memakai `U.esc()`. Teks lirik juga di-escape sebelum transliterasi. |
| `js/ui.js` | Toast, tombol modal, judul/subjudul modal, prompt, menu konteks | `U.esc()` untuk semua label/pesan. `confirm({ html })` ada, tetapi tidak dipakai dengan data pengguna (hanya `message` biasa). |
| `js/onboarding.js` | Pembuka, hero, copy, kontrol, nama panggilan | Semua data dinamis memakai `esc()`. |
| `js/utils.js` | `esc`, `escapeXml`, `highlight`, `generatedArt` | Escape karakter `& < > " '`; `highlight` meng-escape teks sebelum menambahkan `<mark>`. |

Tidak ada `innerHTML`, `insertAdjacentHTML`, atau `outerHTML` di berkas JS lain (`js/home.js`, `js/online.js`, `js/library.js`, `js/player.js`, dan seterusnya).

## 3. Catatan per kasus

- `views.js` `updateSearch()` menyisipkan `value` ke teks `emptyState`, tetapi `emptyState()` melakukan `esc(opts.text)`; aman.
- `views.js` `pageHead({ sub })` dan `settingsView()` menyisipkan HTML mentah, tetapi pemanggilnya hanya memakai string statis atau angka yang dihitung, bukan input pengguna.
- `ui.js` `confirm({ html })` adalah satu-satunya opsi HTML mentah; tidak ada pemanggil yang meneruskan data eksternal.
- `artStyle()` meng-escape tanda kutip sehingga tidak bisa keluar dari atribut `style`. Nilai URL tetap dibatasi ke sampul yang dihasilkan aplikasi/YouTube.

## 4. Test regresi

Berkas baru: `test/views-xss.test.js` (5 test, dijalankan oleh `npm test`).

Test memuat `js/utils.js` dan `js/views.js` di `node:vm` dengan DOM dan modul `Library`/`Online` tiruan, lalu memeriksa:

1. `esc` dan `highlight` menetralkan payload `<img onerror>` dan `<script>`.
2. `tracklist` meng-escape judul, artis, album, key, dan URL sampul.
3. Kartu album, artis, playlist, dan genre meng-escape nama serta key.
4. Hasil pencarian YouTube (`updateSearch`) meng-escape judul, artis, label provider, dan URL sampul.
5. `Views.render` halaman album memakai escaping yang sama.

Perintah verifikasi:

```powershell
npm test
```

Hasil: 40 test lulus (35 test lama + 5 test baru).

## 5. Risiko residual

- CSS injection lewat nilai `url()` pada `artStyle` belum diuji dengan parser CSS nyata. Dampaknya bukan eksekusi JavaScript di browser modern, tetapi tetap bisa mengubah tampilan. Sumber sampul saat ini berasal dari aplikasi, bukan teks bebas pengguna.
- Test ini statis terhadap template; bukan pengganti pengujian browser. E2E yang ada (`npm run test:e2e`) tidak memuat payload XSS.
- `settingsView()` masih menyisipkan `meta.title`/`meta.desc` tanpa `esc()` karena berasal dari `SettingsPage` internal. Jika suatu saat metadata pengaturan bisa berasal dari impor, jalur ini harus di-escape juga.
