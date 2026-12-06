# P1-7 — Hardening server lokal: whitelist statis, CSP, dan anti-framing

Tanggal: 5 Desember 2026
Status: selesai dan terverifikasi dengan test otomatis

## 1. Masalah

| # | Masalah | Bukti sebelum perubahan |
|---|---|---|
| S3 | Saat `npm start`, server statis memakai root repo sehingga `.git/`, `node_modules/`, `docs/`, dan `server.ps1` dapat dibaca lewat HTTP lokal. | `electron/server.js` memakai `path.join(__dirname, "..")`; `withinRoot` hanya mencegah traversal, tidak membatasi daftar berkas. |
| S11 | Server lokal tidak memasang `X-Frame-Options`, padahal `vercel.json` memasang `DENY`. | `applyCommonHeaders` hanya memasang `X-Content-Type-Options` dan `Referrer-Policy`. |
| S1 | Tidak ada CSP yang ditegakkan di halaman desktop. | `index.html` tidak memuat meta CSP; server lokal tidak memasang header CSP. |
| S2 | Server lokal tidak memvalidasi header `Host`. | Tidak ada pemeriksaan `req.headers.host`; server hanya listen di `127.0.0.1`. |

Build paket tidak terkena S3 karena `build.files` sudah memakai whitelist, tetapi mode pengembangan tetap membuka seluruh root repo.

## 2. Perubahan

| Berkas | Perubahan |
|---|---|
| `electron/server.js` | Tambah `STATIC_ALLOWLIST` (`index.html`, `manifest.webmanifest`, `sw.js`, `css/`, `js/`, `assets/`) dan `isAllowedStaticFile()`. Path di luar whitelist tidak pernah dibaca: path berekstensi dijawab 404, path bersih tetap mendapat fallback SPA ke `index.html`. Tambah `X-Frame-Options: DENY`, CSP yang kompatibel dengan YouTube IFrame, dan validasi `Host` loopback. `startServer` menerima `port: 0` agar test memakai port bebas. |
| `vercel.json` | Selaraskan CSP `Report-Only` dengan kebijakan desktop: izinkan YouTube IFrame API di `script-src`/`frame-src`, `data:` di `media-src`, dan `worker-src`/`manifest-src`/`font-src`. |
| `test/server.test.js` | Lima test: berkas aplikasi + header, penolakan berkas di luar whitelist, fallback SPA, penolakan `Host` asing, dan penolakan traversal keluar root. Test juga memeriksa direktif CSP penting. |

`withinRoot` tetap dipertahankan sebagai lapisan pertama. Whitelist diperiksa pada path hasil resolve, jadi trik seperti `/css/../package.json` tetap ditolak.

## 3. Perilaku setelah perubahan

| Permintaan | Hasil |
|---|---|
| `/`, `/home`, `/settings/data` | `200` + `index.html` (fallback SPA) |
| `/index.html`, `/manifest.webmanifest`, `/sw.js` | `200` |
| `/css/*`, `/js/*`, `/assets/*` | `200` |
| `/package.json`, `/docs/*.md`, `/server.ps1`, `/node_modules/*` | `404` |
| `/%2e%2e%2fpackage.json` | `403` |
| `Host: evil.example` | `421 Misdirected Request` |
| Semua respons | `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, dan header `Content-Security-Policy` |

CSP yang dipasang:

```text
default-src 'self';
script-src 'self' https://www.youtube.com https://www.youtube-nocookie.com;
style-src 'self' 'unsafe-inline';
img-src 'self' data: blob: https:;
media-src 'self' blob: data: https:;
connect-src 'self' https:;
frame-src https://www.youtube.com https://www.youtube-nocookie.com;
worker-src 'self' blob:;
manifest-src 'self';
font-src 'self' data:;
object-src 'none';
base-uri 'self';
form-action 'self';
frame-ancestors 'none'
```

`script-src` tidak memakai `'unsafe-inline'` karena `index.html` tidak memuat skrip inline. `style-src` memakai `'unsafe-inline'` karena UI memakai atribut `style` dinamis. `img-src`, `media-src`, dan `connect-src` memakai `https:` karena host Invidious/lossless dipilih saat runtime.

`/.git/config` tidak berekstensi, sehingga mendapat fallback `index.html` (status `200`), tetapi isi berkas aslinya tidak pernah dibaca.

## 4. Perintah dan hasil

```powershell
node --check electron/server.js
node --check test/server.test.js
node --test test/server.test.js
# 5 passed

npm test
# tests 34, pass 34, fail 0

npm run test:e2e
# 2 passed (20.9s)
```

Uji manual dengan root repo asli:

```powershell
node -e "const {startServer}=require('./electron/server'); ..."
```

Hasil: `/`, `/home`, `/js/app.js`, `/css/base.css`, `/assets/icons/icon.svg`, `/manifest.webmanifest`, dan `/sw.js` mengembalikan `200`; `/package.json` dan `/docs/audit/00-audit.md` mengembalikan `404`; semua respons memuat `X-Frame-Options: DENY` dan CSP.

Uji CSP dengan Playwright terhadap server lokal asli:

- halaman `/` memuat aplikasi (`window.AM` dan `window.AM.Player` tersedia) tanpa pelanggaran CSP;
- `https://www.youtube.com/iframe_api` berhasil dimuat dan membuat iframe `https://www.youtube.com/embed/...`;
- error yang muncul hanya permintaan eksternal yang sengaja diblokir oleh test.

## 5. Yang belum dikerjakan

- CSP baru dipasang sebagai enforced di server lokal Electron. `vercel.json` masih memakai `Content-Security-Policy-Report-Only`, tetapi kebijakannya sudah diselaraskan dengan versi desktop agar laporan tidak dipenuhi host YouTube yang sah. Bila mau ditegakkan di web, uji dulu di Vercel dengan domain produksi.
- Whitelist ini hanya untuk server lokal Electron. `test/e2e/server.js` punya kebutuhan sendiri (menyajikan berkas test) dan tidak diubah. `server.ps1` kini launcher ke `electron/server.js`, jadi otomatis memakai whitelist, validasi Host, dan header keamanan yang sama.

## 6. Tindak lanjut

- Pertimbangkan menegakkan CSP yang sama di `vercel.json` setelah diuji di produksi.
- Tambah smoke test Electron dengan Playwright untuk memastikan jendela desktop memuat halaman dan CSP tetap aktif.
- Pantau log `[stream]` dan `[vinyl] api/...` saat pemutaran nyata untuk mencari kegagalan resolver.
