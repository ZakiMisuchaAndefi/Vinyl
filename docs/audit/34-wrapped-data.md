# Wrapped — Fondasi data rekap mendengarkan

Tanggal: 8 Desember 2026
Status: selesai (langkah pertama Wrapped)

## 1. Masalah

`js/activity.js` sudah menyimpan statistik harian (diputar, selesai, dilewati)
selama 90 hari, tetapi hanya sebagai **agregat**. Data itu tidak bisa menjawab
pertanyaan yang dibutuhkan rekap tahunan:

- trek mana yang paling sering diputar sepanjang tahun;
- artis dan album teratas;
- berapa menit mendengarkan per bulan;
- berapa hari aktif dan berapa trek unik.

Menambah UI Wrapped di atas agregat 90 hari akan menghasilkan rekap yang salah
dan cakupannya terlalu pendek. Karena itu fondasi data dikerjakan lebih dulu,
terpisah dari UI dan dari `activity.js`.

## 2. Perubahan

| Berkas | Perubahan |
|---|---|
| `js/wrapped.js` | Modul baru `AM.Wrapped` tanpa DOM dan tanpa API Electron. |
| `test/wrapped.test.js` | 22 unit test pencatatan, agregasi, retensi, batas ukuran, sanitasi impor, dan kuota. |
| `index.html` | Memuat `js/wrapped.js` setelah `storage-health.js`. |
| `sw.js` | Menambahkan berkas ke precache; versi cache dinaikkan ke `vinyl-v19`. |
| `docs/audit/00-audit.md` | Jumlah berkas `node --check` diperbarui menjadi 52. |

Tidak ada dependency baru, tidak ada permintaan jaringan, dan modul ini belum
punya pemanggil di jalur aplikasi.

## 3. Model data

Kunci `localStorage`: `musik.wrapped.v1`.

```json
{
  "version": 1,
  "days": {
    "2026-12-07": {
      "youtube:khnokW3Mw24": {
        "id": "youtube:khnokW3Mw24",
        "provider": "youtube",
        "title": "Instant Crush",
        "artist": "Daft Punk",
        "album": "Random Access Memories",
        "duration": 337,
        "plays": 2,
        "completions": 1,
        "skips": 0,
        "seconds": 420,
        "firstAt": 1765000000000,
        "lastAt": 1765010000000
      }
    }
  }
}
```

Setiap trek disimpan **per hari**, sehingga satu trek yang diputar di 30 hari
menghasilkan 30 bucket. Ini yang membuat agregasi tahunan dan "hari aktif"
akurat. `seconds` adalah total detik mendengarkan yang dilaporkan pemanggil,
bukan durasi trek.

## 4. Batas

| Batas | Nilai | Perilaku |
|---|---:|---|
| Retensi | 365 hari | Hari lebih lama dibuang saat muat/simpan. |
| Trek per hari | 200 | Trek paling baru (lalu paling sering) dipertahankan. |
| Ukuran total | 1,5 MiB | Trek dikurangi bertahap, lalu hari tertua dibuang. |
| Panjang id | 200 | Dipotong. |
| Panjang nama | 200 | Judul/artis/album dipotong. |
| Karakter kontrol | — | Diganti spasi. |

Tanggal divalidasi dengan objek `Date` nyata, bukan hanya regex, sehingga
`2026-13-99` dan `2026-02-30` ditolak. Kunci tanggal yang tidak valid dibuang
saat impor dan saat memuat data lama.

Jika satu hari pun masih melebihi batas byte setelah semua trek dikurangi
sampai satu, seluruh data dibersihkan agar aplikasi tidak terjebak menulis
payload raksasa berulang kali.

## 5. API

| Fungsi | Perilaku |
|---|---|
| `recordPlay(track, { at, seconds })` | Menambah `plays` dan `seconds`. |
| `recordCompletion(track, { at })` | Menambah `completions`. |
| `recordSkip(track, { at })` | Menambah `skips`. |
| `report(year?, { now })` | Agregat setahun: total, bulan, top trek, top artis, menit, tingkat selesai, hari aktif, trek unik. |
| `availableYears()` | Tahun yang punya data, menurun. |
| `exportData()` | `{ version, days }` untuk cadangan. |
| `importData(payload, { mode })` | `merge` (bawaan) atau `replace`. |
| `clear()` | Menghapus memori dan kunci `localStorage`. |
| `dayKey(value)` | Tanggal lokal `YYYY-MM-DD` dari angka/string/Date. |
| `enforceLimits(days, now?, options?)` | Menjalankan retensi + batas untuk pengujian/pemeliharaan. |

Trek minimal butuh `id`. `provider` diambil dari `AM.Contracts.providerOf` bila
tersedia; bila tidak, dari prefiks id (`youtube:` → `youtube`), selain itu
`local`.

### Mode impor

- `merge` memakai **nilai maksimum** per trek per hari untuk `plays`,
  `completions`, `skips`, dan `seconds`. Mengimpor cadangan yang sama dua kali
  tidak menggandakan angka.
- `replace` mengganti seluruh bucket, termasuk menghapus hari yang tidak ada di
  payload.

`merge` sengaja tidak menjumlahkan karena cadangan bisa berasal dari perangkat
yang sama; penjumlahan akan menggandakan putaran setelah pulih-banding.
`firstAt`/`lastAt` memakai nilai paling awal/paling akhir.

## 6. Keamanan dan sanitasi

- Objek hari dibuat dengan `Object.create(null)` supaya kunci `__proto__` tidak
  bisa mencemari prototipe.
- Kunci `__proto__`, `prototype`, dan `constructor` dilewati saat membaca hari.
- Angka negatif, pecahan, `NaN`, dan `Infinity` dinormalkan ke 0.
- Entri tanpa satu pun hitungan/detik dibuang.
- Data rusak di `localStorage` hanya menghasilkan peringatan dan data kosong;
  modul tetap bisa mencatat.
- Kegagalan tulis karena kuota penuh memicu event `storagefull` lewat
  `AM.Library.emit` (operation: `statistik wrapped`).

## 7. Batasan

- Halaman rekap sudah ada di `/wrapped` (lihat
  `docs/audit/36-wrapped-page.md`); kartu berbagi/ekspor gambar belum.
- Pemanggil sudah tersedia: `player.js` mencatat putar/selesai/skip dan detik
  mendengarkan (lihat `docs/audit/35-wrapped-integration.md`), dan `app.js`
  menyertakan data ini di cadangan/pemulihan/penghapusan. Modul tetap tidak
  menyentuh DOM.
- Belum ada migrasi versi skema selain VERSION 1. Jika bentuk data berubah,
  fungsi migrasi harus ditambahkan sebelum `VERSION` dinaikkan.
- Agregasi dilakukan di memori setiap `report()`; untuk data satu tahun penuh
  ini masih wajar, tetapi bisa di-cache bila UI memanggilnya sering.
- Belum ada kompresi; ukuran dijaga dengan batas trek dan byte.

## 8. Verifikasi

```powershell
node --check js/wrapped.js
node --test test/wrapped.test.js
node --test test/wrapped.test.js test/sw-shell.test.js test/activity.test.js
npm test
Get-ChildItem js,api,electron -Recurse -File -Filter *.js | ForEach-Object { node --check $_.FullName }
```

Hasil:

- 24 test Wrapped lulus (termasuk `addSeconds`).
- 38 test gabungan Wrapped + precache + aktivitas lulus.
- `node --check` 52 berkas JavaScript: 0 gagal.

## 9. Langkah berikutnya

1. ~~Hubungkan `recordPlay`/`recordCompletion`/`recordSkip` di `player.js`
   memakai delta posisi agar detik tidak dihitung ganda.~~ Selesai di
   `docs/audit/35-wrapped-integration.md`.
2. ~~Sertakan `wrapped` di ekspor/impor cadangan dan pembersihan data.~~
   Selesai di `docs/audit/35-wrapped-integration.md`.
3. Bangun agregasi tampilan (kartu tahunan, top trek/artis, bulan aktif) di
   halaman terpisah tanpa mengubah inti data.
