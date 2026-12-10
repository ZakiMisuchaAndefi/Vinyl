# Phase 3 — Runtime lifecycle modul

Tanggal: 10 Desember 2026
Status: selesai (fondasi Phase 3, belum terhubung ke UI)

## 1. Masalah

`AM.ModuleLoader` dan `AM.ModuleBridge` sudah bisa menjalankan modul dan
melayani RPC, tetapi belum ada yang mengatur transisi state. Tanpa runtime,
pemanggil harus mengingat urutan `installed → starting → ready`, membuat
jembatan dan loader, menguji kanal, serta membersihkan sumber daya saat gagal
atau dimatikan. Kesalahan kecil di salah satu langkah bisa meninggalkan iframe
hidup, record berstatus `ready` padahal sandbox mati, atau modul yang gagal
tetap dianggap aktif.

Langkah ini menambahkan satu pengatur:

- `js/module-runtime.js` — `AM.ModuleRuntime.create()` yang menghubungkan
  `AM.ModuleLifecycle`, `AM.ModuleBridge`, dan `AM.ModuleLoader`.

Runtime tidak memilih modul, tidak meminta permission, dan tidak menyimpan
record. Pemanggil memberi record hasil installer dan menerima record baru lewat
`onChange` untuk dipersistensikan.

## 2. Perubahan

| Berkas | Perubahan |
|---|---|
| `js/module-runtime.js` (baru) | Sesi runtime: `start()`, `stop()`/`destroy()`, getter `record`, `phase`, `loader`, `bridge`, serta kode hasil. |
| `test/module-runtime.test.js` (baru) | 12 test alur sukses, kegagalan loader, kegagalan ping, bridge/loader tidak tersedia, stop saat starting, start ganda, dan state yang tidak bisa dijalankan. |
| `test/e2e/module-sandbox.spec.js` | Test E2E kedua memakai runtime nyata dengan lifecycle, loader, jembatan, sandbox, dan `localStorage`. |
| `index.html` | Memuat `module-runtime.js` setelah `module-bridge.js`. |
| `sw.js` | Precaching `module-runtime.js`; versi cache naik ke `vinyl-v29`. |

Tidak ada dependency baru dan tidak ada perubahan skema data. Runtime tidak
dipanggil otomatis dari UI.

## 3. API sesi

```js
const runtime = AM.ModuleRuntime.create({
  manifest,        // manifest tervalidasi
  record,          // record lifecycle (installed/disabled/failed)
  source,          // entry point yang sudah lolos validasi paket
  grants,          // grant permission pengguna
  backend,         // biasanya localStorage
  quotaBytes,      // opsional
  onChange,        // menerima record setiap transisi
  document, window, mount, timers, logger,
  readyTimeoutMs, timeoutMs, origin, targetOrigin,
  fetchImpl,
  loaderFactory, bridgeFactory // untuk test
});

const result = await runtime.start();
runtime.record;   // record terbaru
runtime.phase;    // idle | starting | ready | failed | stopped
runtime.stop();   // atau runtime.destroy()
```

`start()` selalu mengembalikan objek `{ ok, code, message, record }` dan tidak
melempar error. `stop()` mengembalikan `{ ok, code, record }`.

Kode hasil runtime:

| Kode | Arti |
|---|---|
| `ok` | Berhasil |
| `invalid-options` | Opsi wajib tidak lengkap |
| `invalid-state` | Record tidak berada di state yang bisa dijalankan |
| `unavailable` | Lifecycle/bridge/loader tidak tersedia |
| `module-error` | Loader melaporkan kegagalan modul |
| `ping-failed` | Kanal RPC tidak menjawab ping |
| `stopped` | Sesi sudah dihentikan |

## 4. Alur start

1. `create()` memulihkan record lewat `AM.ModuleLifecycle.restore` dan menolak
   record yang moduleId-nya tidak cocok atau state-nya bukan `installed`,
   `disabled`, atau `failed`.
2. `start()` bertransisi ke `starting` dan memanggil `onChange`.
3. Jembatan dibuat lewat `AM.ModuleBridge.create` dengan manifest, backend,dan
   kuota.
4. Loader dibuat lewat `AM.ModuleLoader.create` dengan handler jembatan,
   source, grants, dan opsi tampilan/timeout.
5. Runtime menunggu `loader.ready`. Loader sudah membuktikan kode modul
   dieksekusi dan handshake selesai.
6. Runtime menguji kanal host dengan mengirim request `ping` sintetis dari
   `iframe.contentWindow` memakai token loader. Ini memastikan host menerima
   sumber, token, dan metode publik, lalu berhasil mengirim respons.
7. Bila ping berhasil, record bertransisi ke `ready` dan `onChange` dipanggil.
8. Bila langkah mana pun gagal, record `starting` bertransisi ke `failed`
   dengan kode dan pesan error, lalu loader/jembatan dihancurkan.

Ping sintetis tidak menggantikan `loader.ready`; keduanya adalah gerbang
terpisah: loader membuktikan sandbox berjalan, ping membuktikan kanal RPC
menerima token dan mengirim respons.

## 5. Alur stop

- `stop()`/`destroy()` menghancurkan loader dan jembatan lebih dulu.
- Bila state bukan `disabled`, runtime bertransisi ke `disabled` dan memanggil
  `onChange`.
- Stop kedua kali mengembalikan `stopped` tanpa transisi baru.
- Stop saat `start()` masih menunggu `loader.ready` membatalkan start:
  transisi `starting → disabled` terjadi sekali, promise `start()` selesai
  dengan `{ ok:false, code:"stopped" }`, dan `ready` yang datang terlambat
  diabaikan.
- Record `failed` tetap bisa dijalankan ulang dengan sesi baru; runtime tidak
  mengubah state sebelum `start()` dipanggil.

## 6. Keamanan dan batas

- Record dari penyimpanan tidak dipercaya; hanya state yang diizinkan yang bisa
  masuk ke runtime, dan moduleId harus sama dengan manifest.
- Runtime tidak pernah menaikkan state ke `ready` sebelum loader siap dan ping
  berhasil.
- Semua sumber daya dihancurkan pada kegagalan, termasuk jembatan yang mungkin
  sudah menyimpan referensi store.
- `onChange` yang melempar error tidak menghentikan transisi; runtime tetap
  konsisten.
- Runtime tidak menyimpan record sendiri. Bila pemanggil lupa menyimpan,
  record hilang saat halaman dimuat ulang; itu keputusan lapisan pemasangan.
- Belum ada watchdog untuk modul yang menjadi tidak responsif setelah `ready`.
  `loader` dan `host` tetap bisa di-destroy oleh pemanggil.

## 7. Verifikasi

```powershell
node --check js/module-runtime.js
node --test test/module-runtime.test.js
npm test
npm run test:e2e
npm run smoke:playback
npm run smoke:desktop
npm run check:size
```

Hasil (10 Desember 2026):

- `node --test test/module-runtime.test.js` **12 lulus**, 0 gagal.
- `npm test` **373 lulus**, 0 gagal.
- `node --check` pada seluruh berkas JS proyek: **110 berkas, 0 gagal**.
- `npm run test:e2e` **7 lulus**, termasuk runtime nyata dengan sandbox dan
  `localStorage` di Chromium.
- `npm run smoke:playback` dan `npm run smoke:desktop` ok.
- `npm run check:size` lulus (installer 109,26 MiB / 130 MiB; win-unpacked
  313,23 MiB / 380 MiB).

## 8. Yang belum dikerjakan

1. ~~Prompt permission yang memakai `AM.ModulePermissions.summary` sebelum grant
   disimpan.~~ Selesai di `docs/audit/47-module-prompt.md`
   (`js/module-prompt.js`).
2. Halaman pengelolaan modul: daftar, pasang, aktif/nonaktif, cabut permission,
   dan hapus.
3. Alur ZIP/GitHub yang memvalidasi `AM.ModulePackage` dan
   `AM.ModuleInstaller` sebelum menyerahkan entry point ke loader.
4. ~~Penyimpanan record lifecycle dan pemulihan otomatis saat aplikasi dibuka,
   termasuk aturan kapan modul boleh auto-start.~~ Penyimpanan selesai di
   `docs/audit/46-module-registry.md` (`js/module-registry.js`); pemulihan
   otomatis dan aturan auto-start belum dikerjakan.
5. Batas resource tambahan: jumlah modul aktif, watchdog, dan penghentian
   otomatis modul yang berulang gagal.
