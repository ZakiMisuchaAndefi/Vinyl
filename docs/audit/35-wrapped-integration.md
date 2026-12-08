# Wrapped — Integrasi pemutar dan cadangan

Tanggal: 8 Desember 2026
Status: selesai (langkah kedua Wrapped)

## 1. Masalah

Fondasi data Wrapped (`docs/audit/34-wrapped-data.md`) sudah menyimpan bucket
per trek per hari, tetapi belum ada yang mengisinya. Tanpa integrasi:

- `recordPlay`/`recordCompletion`/`recordSkip` tidak pernah dipanggil, sehingga
  rekap tahunan selalu kosong;
- cadangan JSON tidak memuat data Wrapped, jadi rekap hilang saat pengguna
  memulihkan di perangkat lain;
- menghapus semua data tidak membersihkan kunci `musik.wrapped.v1`.

Langkah ini menghubungkan modul ke jalur pemutaran dan cadangan **tanpa**
menambah UI dan tanpa mengubah bentuk data.

## 2. Perubahan

| Berkas | Perubahan |
|---|---|
| `js/wrapped.js` | Helper `updateEntry`, API baru `addSeconds(track, seconds, options)`. |
| `js/player.js` | Meter detik Wrapped, pencatatan putar/selesai/skip, flush pada pause/stop/pindah/tutup halaman. |
| `js/app.js` | `wrapped` ikut diekspor, diimpor (merge/replace), dan dihapus bersama data aplikasi. |
| `test/wrapped.test.js` | 2 test baru untuk `addSeconds` (total 24). |
| `test/e2e/listening-activity.spec.js` | Asersi isi `musik.wrapped.v1`, angka laporan, dan persistensi setelah muat ulang. |
| `docs/audit/34-wrapped-data.md` | Batasan "belum ada pemanggil" diperbarui. |
| `CHANGELOG.md` | Baris integrasi Wrapped. |

Tidak ada dependency baru dan tidak ada permintaan jaringan tambahan.

## 3. Pencatatan di pemutar

### 3.1 Sumber kebenaran

| Kejadian | Fungsi | Syarat |
|---|---|---|
| Lagu dianggap diputar | `maybeMarkPlayed` | Melewati ambang putar yang sama dengan riwayat/statistik. |
| Lagu selesai alami | `maybeRecordCompletion` | Sekali per pemuatan, hanya bila lagu itu memang tercatat sedang diputar. |
| Pindah sebelum selesai | `maybeRecordSkip` | Posisi ≥ 5 detik dan lagu belum selesai. |

Hitungan putar tetap memakai kebijakan `PlaybackPolicy` yang sudah ada; Wrapped
hanya **mencatat** keputusan itu, bukan membuat aturan baru.

### 3.2 Detik mendengarkan

Detik dihitung dari selisih posisi audio (`timeupdate`), bukan jam dinding:

```text
delta = posisi_sekarang - posisi_terakhir
jika 0 < delta < 5 detik -> tambah ke pending
```

- Jeda buffer dan pause tidak menambah waktu karena posisi tidak bergerak.
- Seek maju/mundur menghasilkan delta negatif atau besar, jadi tidak dihitung.
- Pending disetor sebagai bilangan bulat setiap ≥ 15 detik, dan dipaksa
  disetor saat pause, stop, pindah lagu, selesai, serta `beforeunload`/
  `pagehide`. Sesi 20 detik yang ditutup tetap tercatat tanpa dihitung sebagai
  putaran penuh.
- Trek baru memulai meter dari awal; memuat ulang trek yang sama (retry atau
  pindah engine) mempertahankan sisa pending.
- `seekTo` dan `applyPendingSeek` memindahkan titik acuan meter ke posisi baru.

Mode YouTube memakai ticker `media.js` yang juga memancarkan `timeupdate`,
sehingga detik tetap tercatat ketika pemutar resmi (iframe) yang dipakai. Bila
pemutar tidak pernah memberi posisi, detik tidak bertambah, tetapi putar,
selesai, dan skip tetap tercatat.

### 3.3 Urutan flush

`maybeRecordSkip` menyetor detik trek sebelumnya **sebelum** memutuskan skip.
Dengan begitu lagu yang dilewati tetap menyumbang waktu mendengarkan, tetapi
tidak menambah `plays`. `maybeRecordCompletion` juga menyetor detik lebih dulu,
lalu menambah `completions`.

## 4. Cadangan dan pembersihan

- `exportBackup()` menambahkan `wrapped` (hasil `AM.Wrapped.exportData()`),
  berbentuk `{ version, days }`.
- `restoreBackup(data, mode)` memanggil `AM.Wrapped.importData(data.wrapped, {
  mode })`. Mode `merge` memakai nilai maksimum per trek/hari sehingga impor
  ganda tidak menggandakan angka; mode `replace` menimpa seluruh bucket.
- Cadangan lama tanpa `wrapped` tetap aman: `importData(undefined)` menghasilkan
  data kosong, bukan error.
- `clearLibraryInteractive()` memanggil `AM.Wrapped.clear()` bersama
  `AM.Activity.clear()`.

## 5. Bukti verifikasi

```powershell
node --check js/wrapped.js
node --check js/player.js
node --check js/app.js
node --test test/wrapped.test.js
node --test test/wrapped.test.js test/sw-shell.test.js test/activity.test.js
npm test
npm run test:e2e
npm run smoke:playback
npm run smoke:desktop
Get-ChildItem js,api,electron -Recurse -File -Filter *.js | ForEach-Object { node --check $_.FullName }
```

Hasil:

- 24 test Wrapped lulus; 38 test gabungan Wrapped + precache + aktivitas lulus.
- `npm test` 261 lulus.
- `npm run test:e2e` 3 lulus, termasuk asersi Wrapped (skip, play, completion,
  isi `musik.wrapped.v1`, dan persistensi setelah muat ulang).
- `npm run smoke:playback` `{ "ok": true, "engine": "proxy" }`.
- `npm run smoke:desktop` `smoke desktop: ok`.
- `node --check` 52 berkas JavaScript: 0 gagal.

## 6. Batasan

- Belum ada UI Wrapped; data hanya bisa dilihat lewat `AM.Wrapped.report()`.
- Detik hanya seakurat event `timeupdate` pemutar. Pada laju putar yang sangat
  tinggi (delta ≥ 5 detik per event) sebagian waktu tidak dihitung.
- Data tetap lokal per perangkat. Rekap lintas perangkat hanya lewat
  ekspor/impor cadangan.
- Belum ada migrasi skema selain VERSION 1.

## 7. Langkah berikutnya

1. ~~Halaman Wrapped: kartu tahunan (menit mendengarkan, hari aktif, trek
   unik), top trek/artis/album, dan grafik bulanan dari
   `AM.Wrapped.report(year)`.~~ Selesai di `docs/audit/36-wrapped-page.md`.
2. ~~Pilihan tahun dari `AM.Wrapped.availableYears()` bila data mencakup lebih
   dari satu tahun.~~ Selesai di `docs/audit/36-wrapped-page.md`.
3. ~~Tombol ekspor gambar/kartu berbagi setelah halaman stabil.~~ Selesai di
   `docs/audit/37-wrapped-card.md`.
