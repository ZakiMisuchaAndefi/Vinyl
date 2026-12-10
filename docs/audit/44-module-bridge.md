# Phase 3 — Jembatan RPC ke API aplikasi

Tanggal: 10 Desember 2026
Status: selesai (fondasi Phase 3, belum terhubung ke UI)

## 1. Masalah

Kontrak RPC mendaftarkan metode seperti `library.search` dan `storage.get`,
tetapi host hanya menjawab `ping`; metode lain menghasilkan `handler-missing`.
Modul belum bisa melakukan apa pun yang berguna, dan jika handler ditulis
sembarangan di UI, kode host berisiko meneruskan parameter mentah ke
`AM.Library`, `AM.Player`, atau penyimpanan.

Langkah ini menambahkan satu lapisan adapter tepercaya:

- `js/module-bridge.js` — kumpulan handler RPC yang memvalidasi parameter,
  memanggil API inti, dan mengembalikan nilai JSON yang aman.

Jembatan tidak membuat sandbox, tidak memasang listener, dan tidak memeriksa
permission; itu tugas `AM.ModuleHost`. Jembatan juga tidak dipanggil otomatis
dari jalur aplikasi sampai lifecycle modul dihubungkan.

## 2. Perubahan

| Berkas | Perubahan |
|---|---|
| `js/module-bridge.js` (baru) | `AM.ModuleBridge.create({ manifest, backend, quotaBytes, fetchImpl })` menghasilkan `handlers`, `store`, dan `destroy()`. |
| `js/library.js` | Tambah `listPlaylists()` yang mengembalikan salinan dangkal playlist (id, nama, trackIds, waktu) tanpa membocorkan objek `state`. |
| `test/module-bridge.test.js` (baru) | 16 test validasi parameter, delegasi API, penyimpanan berkuota, jaringan, dan destroy. |
| `test/e2e/module-sandbox.spec.js` | Memakai `AM.ModuleBridge` nyata untuk `library.search` dan `storage.*` di dalam sandbox Chromium. |
| `index.html` | Memuat `module-bridge.js` setelah `module-loader.js`. |
| `sw.js` | Precaching `module-bridge.js`; versi cache naik ke `vinyl-v28`. |

Tidak ada dependency baru dan tidak ada perubahan skema data.

## 3. Metode dan perilaku

| Metode | Parameter | Hasil |
|---|---|---|
| `library.search` | `query` (atau `q`) 1–200 karakter, `limit` 1–50 (bawaan 24) | Hasil `AM.Library.search()` |
| `library.getTrack` | `id` 1–128 karakter | Objek trek atau `null` |
| `playlist.list` | — | `{ playlists: [{ id, name, trackCount, createdAt, updatedAt }] }` |
| `playlist.addTracks` | `playlistId`, `trackIds` (maksimum 200, unik) | `{ added }` |
| `player.getState` | — | `AM.Player.getState()` |
| `queue.add` | `trackIds`, `next` opsional | `{ added }` |
| `lyrics.get` | `id`, `force` opsional | Hasil `AM.Lyrics.lookup()` atau `null` |
| `storage.get` | `key` 1–64 karakter | `{ key, value }` |
| `storage.set` | `key`, `value` (bukan `undefined`) | `{ ok, usage, quota }` |
| `storage.remove` | `key` | `{ removed }` |
| `network.fetch` | `url` HTTPS | `{ url, status, contentType, text }` |

Aturan tambahan:

- `ping` tetap dijawab host dan tidak melewati jembatan.
- Metode yang API intinya tidak tersedia menghasilkan error
  `unavailable`, bukan sukses palsu.
- Parameter yang salah bentuk menghasilkan `invalid-params`.
- Semua hasil melewati penyaringan JSON dan batas 64 KiB milik host.

## 4. Penyimpanan modul

- Jembatan membuat store lewat `AM.ModuleStorage.createStore` hanya bila
  `backend` diberikan (biasanya `window.localStorage`).
- Namespace tetap `vinyl.module.v1:<moduleId>:`; modul tidak pernah menerima
  kunci mentah atau akses ke `localStorage` global.
- Kunci 1–64 karakter, hanya `A-Z a-z 0-9 . _ -`, tanpa `..`.
- Kuota bawaan 256 KiB, maksimum 5 MiB. `storage.set` yang melewati kuota
  menghasilkan error `storage-full`.
- Nilai disimpan sebagai JSON; `undefined` ditolak.
- `destroy()` jembatan menolak semua panggilan berikutnya dengan
  `destroyed`; data modul tidak dihapus otomatis.

## 5. Jaringan

`network.fetch` adalah satu-satunya jalan keluar jaringan dan hanya berjalan
setelah host memeriksa permission `network` beserta domain yang disetujui.

Batas yang diterapkan jembatan:

- Hanya `https:`; `http:`, `file:`, `data:`, dan skema lain ditolak.
- URL tidak boleh memuat username/password.
- `localhost`, `*.localhost`, alamat loopback, dan rentang IPv4 privat
  (`10/8`, `127/8`, `169.254/16`, `172.16/12`, `192.168/16`) serta IPv6
  loopback/link-local ditolak.
- Metode selalu `GET`; tidak ada header, body, atau cookie yang bisa dikirim.
- `credentials: "omit"`, `redirect: "error"`, `referrerPolicy: "no-referrer"`.
- Respons maksimum 256 KiB; bila memakai stream, pembacaan dihentikan begitu
  melewati batas. `content-length` yang terlalu besar ditolak lebih dulu.
- Timeout 10 detik memakai `AbortController` bila tersedia.
- Respons mengembalikan teks apa adanya beserta status dan `content-type`.
  Modul bertanggung jawab mem-parse JSON-nya sendiri.

`fetchImpl` bisa diganti pada test; produksi memakai `fetch` global.

## 6. Keamanan dan batas

- Jembatan adalah kode host. Modul tidak bisa memanggilnya langsung; semua
  akses lewat pesan RPC yang sudah divalidasi host dan token.
- Error jembatan hanya membawa kode dan pesan pendek; stack trace tidak
  dikirim ke modul.
- `playlist.list` hanya mengembalikan ringkasan; `trackIds` mentah tidak
  dikirim ke modul.
- `library.getTrack` mengembalikan objek trek yang sama dengan yang dipakai
  aplikasi. Pemanggil modul tetap harus menganggapnya data tidak tepercaya.
- Handler `lyrics.get` mencari trek lebih dulu, sehingga modul tidak bisa
  memaksa `AM.Lyrics.lookup` dengan objek buatan sendiri.
- `queue.add` dan `playlist.addTracks` memakai API inti, jadi aturan deduplikasi
  dan validasi trek yang sudah ada tetap berlaku.
- Belum ada pembatasan CPU/waktu untuk handler sinkron; batas waktu host
  (bawaan 5 detik) tetap berlaku untuk handler yang mengembalikan promise.

## 7. Verifikasi

```powershell
node --check js/module-bridge.js
node --test test/module-bridge.test.js
npm test
npm run test:e2e
npm run smoke:playback
npm run smoke:desktop
npm run check:size
```

Hasil (10 Desember 2026):

- `node --test test/module-bridge.test.js` **16 lulus**, 0 gagal.
- `npm test` **361 lulus**, 0 gagal.
- `node --check` pada seluruh berkas JS proyek: **108 berkas, 0 gagal**.
- `npm run test:e2e` **6 lulus**; sandbox memakai jembatan nyata untuk
  `library.search`, `storage.set/get/remove`, dan penolakan permission.
- `npm run smoke:playback` dan `npm run smoke:desktop` ok.
- `npm run check:size` lulus (installer 109,26 MiB / 130 MiB; win-unpacked
  313,23 MiB / 380 MiB).

## 8. Yang belum dikerjakan

1. ~~Runtime lifecycle: buat host/jembatan saat `starting`, ping setelah siap,
   dan `destroy()` saat `failed`/`disabled` atau modul dimatikan pengguna.~~
   Selesai di `docs/audit/45-module-runtime.md` (`js/module-runtime.js`).
2. Prompt permission yang memakai `AM.ModulePermissions.summary` sebelum grant
   disimpan.
3. Halaman pengelolaan modul (pasang, aktif/nonaktif, cabut permission, hapus).
4. Alur ZIP/GitHub yang memvalidasi `AM.ModulePackage` dan
   `AM.ModuleInstaller` sebelum menyerahkan entry point ke loader.
5. Batas resource tambahan: jumlah modul aktif, watchdog, dan penghentian
   otomatis modul yang berulang gagal.
