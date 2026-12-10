# Phase 3 — Loader dan dokumen sandbox modul

Tanggal: 10 Desember 2026
Status: selesai (fondasi Phase 3, belum terhubung ke UI)

## 1. Masalah

Kontrak RPC (`js/module-rpc.js`) dan host (`js/module-host.js`) sudah ada, tetapi
belum ada tempat menjalankan kode modul. Menjalankan kode komunitas di dokumen
utama akan memberi akses ke DOM, `localStorage`, cookie, dan sesi pengguna.
Langkah ini menambahkan batas eksekusi yang nyata:

1. `js/module-sandbox.js` — runtime tepercaya di dalam iframe.
2. `js/module-loader.js` — pembuat iframe `srcdoc`, pembuka kanal RPC, dan
   pengelola siklus siap/gagal/berhenti.

Kode modul tetap dianggap tidak tepercaya. Loader tidak mengekstrak ZIP dan
tidak memvalidasi paket; pemanggil wajib memakai `AM.ModulePackage`/
`AM.ModuleInstaller` lebih dulu dan hanya menyerahkan entry point yang sudah
lolos validasi.

## 2. Perubahan

| Berkas | Perubahan |
|---|---|
| `js/module-sandbox.js` (baru) | Runtime di dalam iframe: handshake `vinyl-sandbox-ready`, terima boot, pasang `vinyl.rpc()`, impor kode modul sebagai ES module dari Blob, laporkan `vinyl-module-ready`/`vinyl-module-error`, tangani destroy dan error runtime. |
| `js/module-loader.js` (baru) | Factory `create()`: iframe `sandbox="allow-scripts"` tanpa `allow-same-origin`, dokumen `srcdoc` dengan meta CSP ketat, pembuatan `AM.ModuleHost`, pengiriman boot, promise `ready`, timeout, `start()`, dan `destroy()`. |
| `js/module-host.js` | Hanya memproses pesan `type: "request"`. Pesan handshake tidak lagi dianggap request dan tidak menghasilkan respons error. |
| `test/module-loader.test.js` (baru) | 15 test: validasi opsi, atribut iframe, isi CSP, handshake, boot sekali, ready/gagal, timeout, destroy, token otomatis, dan sanitasi runtime path. |
| `test/module-host.test.js` | Tambahan test bahwa `vinyl-sandbox-ready` dan `vinyl-module-ready` diabaikan tanpa respons. |
| `test/e2e/module-sandbox.spec.js` (baru) | E2E sandbox nyata di Chromium: isolasi DOM/storage/jaringan/token, `ping`, `library.search` dengan grant, penolakan permission, metode asing, dan `destroy()`. |
| `index.html` | Memuat `module-loader.js` setelah `module-host.js`. |
| `sw.js` | Precaching `module-loader.js` dan `module-sandbox.js`; versi cache naik ke `vinyl-v27`. |
| `electron/server.js` | CSP aplikasi desktop menambahkan `blob:` pada `script-src`. |
| `vercel.json` | CSP report-only menambahkan `blob:` pada `script-src`. |
| `test/server.test.js` | Harapan header CSP disesuaikan dengan `script-src 'self' blob:`. |

Tidak ada dependency baru dan tidak ada perubahan pada data tersimpan.

## 3. Bentuk sandbox

Iframe dibuat dengan atribut:

```html
<iframe sandbox="allow-scripts" referrerpolicy="no-referrer" hidden
        tabindex="-1" aria-hidden="true"></iframe>
```

`allow-same-origin` sengaja tidak dipakai. Tanpa flag itu, dokumen memiliki
origin buram (`null`) sehingga:

- `parent.document`, `parent.localStorage`, dan properti jendela induk melempar
  `SecurityError`;
- `localStorage`/`sessionStorage`/cookie milik aplikasi tidak terbaca;
- induk tidak bisa membaca `contentDocument` iframe.

Isi iframe ditulis lewat `srcdoc`, bukan berkas HTML statis. Ini mempertahankan
`X-Frame-Options: DENY`/`frame-ancestors 'none'` pada aplikasi: tidak ada rute
HTML tambahan yang harus dibuka untuk dibingkai.

Dokumen `srcdoc` hanya berisi satu skrip runtime tepercaya:

```html
<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="...">
</head><body><script src="/js/module-sandbox.js"></script></body></html>
```

Meta CSP sandbox:

```
default-src 'none'; script-src 'self' blob:; connect-src 'none';
img-src 'none'; style-src 'none'; frame-src 'none'; media-src 'none';
font-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'
```

`blob:` diperlukan karena entry point modul diimpor dari Blob yang dibuat di
dalam iframe. `connect-src 'none'` membuat `fetch`, XHR, WebSocket, dan
`sendBeacon` gagal. Runtime path divalidasi terhadap pola path absolut; nilai
aneh (URL eksternal, `..`, backslash) jatuh ke `/js/module-sandbox.js`.

Karena `srcdoc` mewarisi CSP halaman induk, CSP aplikasi desktop dan web juga
menambahkan `blob:` pada `script-src`. Tanpa itu, import Blob di sandbox
diblokir oleh CSP induk.

## 4. Alur boot dan siap

1. `AM.ModuleLoader.create(options)` memvalidasi `manifest`, `source`, dokumen,
   dan jendela. `source` maksimum 5 MiB.
2. Loader membuat token acak (16 byte dari `crypto.getRandomValues`, cadangan
   `Math.random` + waktu hanya bila crypto tidak ada) dan iframe.
3. Runtime sandbox memuat `/js/module-sandbox.js`, lalu mengirim
   `vinyl-sandbox-ready`.
4. Loader mengirim `vinyl-module-boot` berisi `token`, `moduleId`, manifest
   publik (id/nama/versi/apiVersion), dan kode modul. Boot hanya dikirim sekali;
   event `load` menjadi cadangan bila handshake tidak datang.
5. Sandbox memvalidasi versi, token, dan kecocokan id manifest, memasang
   `window.vinyl`, lalu mengimpor kode modul dari Blob.
6. Bila impor selesai, sandbox mengirim `vinyl-module-ready` dan promise
   `loader.ready` selesai dengan `{ moduleId, manifest, iframe, host }`.
7. Bila impor gagal, sandbox mengirim `vinyl-module-error`; loader menolak
   `ready`, melepas listener, dan menghapus iframe.
8. Timeout bawaan 10 detik (maksimum 60 detik) menolak `ready` dengan kode
   `ready-timeout` bila tidak ada kabar.

Kode kegagalan loader: `ready-timeout`, `module-error`, `invalid-boot`,
`destroyed`, `unavailable`.

## 5. API yang terlihat oleh modul

Hanya satu objek beku:

```js
window.vinyl = {
  version: 1,
  moduleId: "vendor.modul",
  manifest: { id, name, version, apiVersion },
  rpc(method, params) -> Promise
}
```

- Tidak ada `window.AM`, DOM aplikasi, `localStorage`, `fetch`, atau token.
- Token hanya hidup di closure runtime dan loader; token tidak pernah masuk ke
  objek `vinyl`, log, atau pesan error.
- `rpc()` menolak nama metode kosong/terlalu panjang, parameter non-objek,
  lebih dari 32 permintaan menunggu, dan timeout 10 detik per permintaan.
- Respons host yang gagal diubah menjadi `Error` dengan `error.code` dari host,
  misalnya `permission-denied`, `unknown-method`, atau `handler-missing`.
- Error runtime (`error`/`unhandledrejection`) dilaporkan sebagai
  `vinyl-runtime-error` dan dicatat loader; modul yang sudah siap tidak otomatis
  digagalkan.

## 6. Keamanan dan batas

- Handshake bukan RPC. Host hanya menjawab `type: "request"`, sehingga pesan
  `vinyl-sandbox-ready`, `vinyl-module-ready`, `vinyl-module-error`, dan
  `vinyl-runtime-error` tidak memicu respons atau kebocoran informasi.
- Loader memverifikasi `event.source` adalah `contentWindow` iframe sebelum
  memproses handshake; token dan id modul juga harus cocok.
- Kode modul berjalan sebagai ES module di origin buram. Ia tidak mendapat akses
  Node.js, filesystem, jaringan, penyimpanan, atau cookie aplikasi.
- `srcdoc` dipilih agar aplikasi tetap bisa memakai `X-Frame-Options: DENY`.
- Blob di-`revokeObjectURL` setelah impor, baik berhasil maupun gagal.
- `destroy()` mengirim `vinyl-module-destroy`, menolak permintaan yang masih
  menunggu dengan `MODULE_DESTROYED`, melepas listener, menghapus iframe, dan
  mematikan host. `destroy()` sebelum siap menolak `ready` dengan `destroyed`.
- Timeout memakai pembungkus fungsi, bukan referensi `setTimeout` mentah, agar
  tidak memicu `Illegal invocation` saat dipanggil sebagai method objek di
  browser.
- Batas yang masih berlaku: satu iframe per modul, belum ada pembatasan CPU
  atau memori tingkat lanjut. Modul yang berulang kali gagal harus dimatikan
  oleh lifecycle, bukan oleh sandbox.

## 7. Verifikasi

```powershell
node --check js/module-loader.js
node --check js/module-sandbox.js
node --test test/module-loader.test.js test/module-host.test.js test/server.test.js
npm test
npm run test:e2e
npm run smoke:playback
npm run smoke:desktop
npm run check:size
```

Hasil (10 Desember 2026):

- `node --test test/module-loader.test.js test/module-host.test.js
  test/server.test.js` **40 lulus**, 0 gagal.
- `npm test` **345 lulus**, 0 gagal.
- `node --check` pada seluruh berkas JS proyek: **106 berkas, 0 gagal**.
- `npm run test:e2e` **6 lulus**, termasuk sandbox nyata.
- `npm run smoke:playback` dan `npm run smoke:desktop` ok.
- `npm run check:size` lulus (installer 109,26 MiB / 130 MiB; win-unpacked
  313,23 MiB / 380 MiB).

E2E membuktikan di Chromium:

- kode modul benar-benar dieksekusi di dalam iframe;
- `parent.document`, `parent.AM`, `localStorage`, dan `parent.localStorage`
  menghasilkan `SecurityError`;
- `fetch` diblokir CSP;
- `window.vinyl.token` tidak ada;
- `ping` berhasil dan `library.search` berhasil dengan grant `library.read`;
- `playlist.list` tanpa grant ditolak `permission-denied`;
- metode asing ditolak `unknown-method`;
- `destroy()` menghapus iframe dan menandai loader `destroyed`.

## 8. Yang belum dikerjakan

1. ~~Menghubungkan loader ke lifecycle modul: buat host saat `starting`, hitung
   `ready` setelah `ping`, dan `destroy()` saat `failed`/`disabled`.~~
   Selesai di `docs/audit/45-module-runtime.md` (`js/module-runtime.js`).
2. ~~Handler host nyata untuk `library.search`, `player.getState`, `queue.add`,
   `lyrics.get`, `storage.*`, dan `network.fetch` dengan adapter ke modul inti.~~
   Selesai di `docs/audit/44-module-bridge.md` (`js/module-bridge.js`).
3. Prompt permission yang memakai `AM.ModulePermissions.summary`.
4. Halaman pengelolaan modul (daftar, aktif/nonaktif, cabut permission, hapus).
5. Alur pemasangan ZIP/GitHub yang memanggil `AM.ModulePackage` dan
   `AM.ModuleInstaller` sebelum loader.
6. Batas resource tambahan (jumlah modul aktif, watchdog, dan penghentian
   otomatis modul yang berulang gagal).
