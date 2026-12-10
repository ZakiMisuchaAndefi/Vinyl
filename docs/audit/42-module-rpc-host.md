# Phase 3 — Kontrak RPC dan host sandbox modul

Tanggal: 9 Desember 2026
Status: selesai (fondasi Phase 3, belum terhubung ke UI)

## 1. Masalah

Phase 2 sudah punya manifest, permission, lifecycle, penyimpanan, log, dan
health check, tetapi belum ada kanal komunikasi antara modul dan aplikasi.
Tanpa kontrak yang sempit, modul di sandbox bisa mengirim pesan sembarang,
memanggil handler yang tidak diizinkan, atau menggantungkan antarmuka utama.

Langkah ini membangun dua lapisan pertama Phase 3:

1. `js/module-rpc.js` — kontrak pesan yang divalidasi sebelum apa pun dipanggil.
2. `js/module-host.js` — host yang memeriksa sumber, token, permission, dan
   batas waktu sebelum menjalankan handler.

Belum ada dokumen sandbox, loader kode modul, pembaca ZIP, prompt permission,
atau halaman pengelolaan modul. Kedua berkas belum dipanggil dari jalur
aplikasi, sehingga belum mengubah perilaku pemutar atau data pengguna.

## 2. Perubahan

| Berkas | Perubahan |
|---|---|
| `js/module-rpc.js` (baru) | Versi protokol, batas 64 KiB, validasi request/response, daftar metode, pemetaan metode → permission, hitung byte UTF-8 tanpa `TextEncoder`. |
| `js/module-host.js` (baru) | Factory host: verifikasi `event.source`, token, origin opsional, validasi RPC, permission, dispatch handler, timeout, batas pending, logging, `destroy()`. |
| `test/module-rpc.test.js` (baru) | 11 test kontrak pesan, ukuran, versi, id, metode, parameter, token, dan pemetaan permission. |
| `test/module-host.test.js` (baru) | 20 test sumber/token/origin, permission, handler, timeout, batas pending, penyaringan hasil, listener, dan destroy. |
| `index.html` | Memuat `module-rpc.js` dan `module-host.js` setelah `module-health.js`. |
| `sw.js` | Menambahkan kedua berkas ke precache; versi cache naik ke `vinyl-v26`. |

Tidak ada dependency baru dan tidak ada perubahan pada data tersimpan.

## 3. Kontrak pesan

Semua pesan berupa objek JSON dengan bentuk berikut.

```json
{
  "version": 1,
  "type": "request",
  "id": "req-1",
  "method": "library.search",
  "params": { "q": "daftar punk" },
  "token": "token-saluran"
}
```

Respons sukses dan gagal:

```json
{
  "version": 1,
  "type": "response",
  "id": "req-1",
  "ok": true,
  "result": { "items": [] }
}
```

```json
{
  "version": 1,
  "type": "response",
  "id": "req-1",
  "ok": false,
  "error": { "code": "permission-denied", "message": "Permission belum disetujui pengguna: library.read." }
}
```

Aturan yang berlaku di kedua arah:

- `version` wajib `1`; versi lain ditolak `unsupported-version`.
- `type` wajib `request` untuk masuk dan `response` untuk keluar.
- `id` wajib 1–64 karakter; id kosong tidak mendapat respons.
- Pesan maksimum 64 KiB setelah serialisasi UTF-8.
- `params` boleh objek atau array; nilai primitif ditolak `invalid-params`.
- `token` maksimum 128 karakter dan tidak ikut dikembalikan dalam respons.
- Respons gagal wajib punya `error.code` dan `error.message`, masing-masing
  maksimum 200 karakter.
- Hasil handler diserialisasi ulang sebagai JSON; nilai yang tidak bisa menjadi
  JSON (misalnya `BigInt`) menjadi `invalid-result`.

### Metode dan permission

| Metode | Permission |
|---|---|
| `ping` | publik |
| `library.search`, `library.getTrack` | `library.read` |
| `playlist.list` | `playlist.read` |
| `playlist.addTracks` | `playlist.write` |
| `player.getState` | `player.read` |
| `queue.add` | `queue.write` |
| `lyrics.get` | `lyrics.read` |
| `storage.get`, `storage.set`, `storage.remove` | `storage.module` |
| `network.fetch` | `network` + domain |

`ping` dijawab host secara bawaan dengan `{ pong: true, at, moduleId }`; handler
lain harus disediakan pemanggil. Metode yang dikenal tetapi belum punya handler
menghasilkan `handler-missing`, bukan diam-diam sukses.

## 4. Alur host

Urutan pemeriksaan di `handleEvent(event)`:

1. `event.source` harus sama dengan `contentWindow` iframe modul. Sumber lain
   diabaikan tanpa respons.
2. Bila opsi `origin` diisi, `event.origin` harus sama persis.
3. Token harus cocok. Token salah diabaikan tanpa respons agar tidak menjadi
   oracle atau sarana memperbanyak balasan.
4. `AM.ModuleRpc.validateRequest` memeriksa versi, jenis, ukuran, id, metode,
   parameter, dan panjang token.
5. Bila ada `MAX_PENDING` (16) permintaan yang belum selesai, permintaan baru
   ditolak `busy`.
6. Permission diperiksa lewat `AM.ModulePermissions.check`. Untuk
   `network.fetch`, cakupan diambil dari host pada `params.url` dan baru
   memakai `params.scope` bila URL tidak ada; handler menerima host yang sudah
   dinormalisasi di `context.scope`. Bila keduanya diisi dengan domain berbeda,
   URL yang menentukan sehingga domain lain tetap ditolak.
7. Handler dipanggil dengan `(params, context)`, di mana `context` berisi `id`,
   `method`, `permission`, `scope`, `manifest`, dan `now`.
8. Handler sinkron, promise, throw, dan reject ditangani. Handler yang melewati
   batas waktu (bawaan 5 detik, maksimum 60 detik) menghasilkan
   `handler-timeout`.
9. Hasil dikirim sebagai respons; hasil kebesaran atau tidak JSON-aman diubah
   menjadi error yang valid.

`handleEvent` selalu mengembalikan promise berisi ringkasan hasil
(`{ handled, ok, code, id, method, permission }`) agar mudah diuji dan dicatat.
Promise itu tidak pernah reject.

## 5. Keamanan dan batas

- `postMessage` memakai target `"*"` karena iframe sandbox dengan
  `allow-scripts` saja memiliki origin buram. Keamanan bertumpu pada identitas
  `event.source` dan token. Bila sandbox memakai origin nyata, pemanggil
  sebaiknya mengisi opsi `origin` dan `targetOrigin`.
- Token bukan rahasia kriptografis dan tidak boleh ditaruh di URL, log, atau
  pesan error. Bandingkan token memakai perbandingan waktu-konstan sederhana.
- Host tidak mengekstrak atau mengeksekusi kode modul. Modul tetap tidak punya
  akses Node.js, filesystem, atau `localStorage` mentah.
- Handler adalah kode host tepercaya. Data dari modul hanya boleh masuk sebagai
  parameter yang sudah divalidasi; handler tetap wajib memeriksa bentuk
  parameternya sendiri sebelum menyentuh data pengguna.
- `destroy()` melepas listener, menandai host mati, dan menyelesaikan semua
  handler yang menggantung tanpa mengirim respons. Setelah itu semua pesan
  diabaikan dengan `destroyed`.
- Log host memakai `AM.ModuleLog` bila tersedia, dengan level minimal `info`;
  detail yang dicatat hanya kode/metode, bukan isi parameter atau token.

## 6. Verifikasi

```powershell
node --check js/module-rpc.js
node --check js/module-host.js
node --test test/module-rpc.test.js test/module-host.test.js
npm test
Get-ChildItem js,api,electron,test -Recurse -File -Filter *.js |
  ForEach-Object { node --check $_.FullName }
npm run test:e2e
npm run smoke:playback
npm run smoke:desktop
```

Hasil (9 Desember 2026):

- `node --test test/module-rpc.test.js test/module-host.test.js` **31 lulus**
  (11 kontrak + 20 host).
- `npm test` **330 lulus**, 0 gagal.
- `node --check` pada `js/`, `api/`, `electron/`, dan `test/`: **93 berkas,
  0 gagal**.
- `npm run test:e2e` **5 lulus**.
- `npm run smoke:playback` dan `npm run smoke:desktop` ok.
- `npm run check:size` lulus (installer 109,26 MiB / 130 MiB; win-unpacked
  313,23 MiB / 380 MiB).

## 7. Langkah berikutnya

1. ~~Bangun dokumen sandbox dan loader yang menyalin kode modul dari paket
   tervalidasi.~~ Selesai di `docs/audit/43-module-sandbox-loader.md`
   (`js/module-loader.js`, `js/module-sandbox.js`).
2. Hubungkan `AM.ModuleHost` ke lifecycle: host dibuat saat `starting`, dihitung
   `ready` hanya setelah `ping` berhasil, dan di-destroy saat `failed`/`disabled`.
3. Sediakan handler host untuk metode di tabel, dengan adapter ke
   `AM.Library`, `AM.Player`, `AM.ModuleStorage`, dan kebijakan jaringan.
4. Tambahkan prompt permission yang memakai `AM.ModulePermissions.summary`.
5. ~~Tambahkan test integrasi iframe nyata di Playwright setelah sandbox document
   tersedia.~~ Selesai: `test/e2e/module-sandbox.spec.js`.
