# P1-7 — Hardening server lokal: whitelist statis dan anti-framing

Tanggal: 5 Desember 2026
Status: selesai dan terverifikasi dengan test otomatis

## 1. Masalah

| # | Masalah | Bukti sebelum perubahan |
|---|---|---|
| S3 | Saat `npm start`, server statis memakai root repo sehingga `.git/`, `node_modules/`, `docs/`, dan `server.ps1` dapat dibaca lewat HTTP lokal. | `electron/server.js` memakai `path.join(__dirname, "..")`; `withinRoot` hanya mencegah traversal, tidak membatasi daftar berkas. |
| S11 | Server lokal tidak memasang `X-Frame-Options`, padahal `vercel.json` memasang `DENY`. | `applyCommonHeaders` hanya memasang `X-Content-Type-Options` dan `Referrer-Policy`. |

Build paket tidak terkena S3 karena `build.files` sudah memakai whitelist, tetapi mode pengembangan tetap membuka seluruh root repo.

## 2. Perubahan

| Berkas | Perubahan |
|---|---|
| `electron/server.js` | Tambah `STATIC_ALLOWLIST` (`index.html`, `manifest.webmanifest`, `sw.js`, `css/`, `js/`, `assets/`) dan `isAllowedStaticFile()`. Path di luar whitelist tidak pernah dibaca: path berekstensi dijawab 404, path bersih tetap mendapat fallback SPA ke `index.html`. Tambah `X-Frame-Options: DENY` di `applyCommonHeaders`. `startServer` menerima `port: 0` agar test memakai port bebas. |
| `test/server.test.js` | Empat test: berkas aplikasi + header, penolakan berkas di luar whitelist, fallback SPA, dan penolakan traversal keluar root. |

`withinRoot` tetap dipertahankan sebagai lapisan pertama. Whitelist diperiksa pada path hasil resolve, jadi trik seperti `/css/../package.json` tetap ditolak.

## 3. Perilaku setelah perubahan

| Permintaan | Hasil |
|---|---|
| `/`, `/home`, `/settings/data` | `200` + `index.html` (fallback SPA) |
| `/index.html`, `/manifest.webmanifest`, `/sw.js` | `200` |
| `/css/*`, `/js/*`, `/assets/*` | `200` |
| `/package.json`, `/docs/*.md`, `/server.ps1`, `/node_modules/*` | `404` |
| `/%2e%2e%2fpackage.json` | `403` |
| Semua respons | `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer` |

`/.git/config` tidak berekstensi, sehingga mendapat fallback `index.html` (status `200`), tetapi isi berkas aslinya tidak pernah dibaca.

## 4. Perintah dan hasil

```powershell
node --check electron/server.js
node --check test/server.test.js
node --test test/server.test.js
# 4 passed

npm test
# tests 34, pass 34, fail 0

npm run test:e2e
# 2 passed (20.9s)
```

Uji manual dengan root repo asli:

```powershell
node -e "const {startServer}=require('./electron/server'); ..."
```

Hasil: `/`, `/home`, `/js/app.js`, `/css/base.css`, `/assets/icons/icon.svg`, `/manifest.webmanifest`, dan `/sw.js` mengembalikan `200`; `/package.json` dan `/docs/audit/00-audit.md` mengembalikan `404`; semua respons memuat `X-Frame-Options: DENY`.

## 5. Yang belum dikerjakan

- **CSP belum ditegakkan.** CSP harus mengizinkan `https://www.youtube.com` dan `https://www.youtube-nocookie.com` untuk `script-src`/`frame-src`, serta `connect-src`/`media-src` untuk Invidious dan proxy audio. Perubahan ini perlu diuji dengan pemutar iframe sebelum dipasang sebagai enforced policy.
- Whitelist ini hanya untuk server lokal Electron. `test/e2e/server.js` dan `server.ps1` punya kebutuhan sendiri dan tidak diubah di langkah ini.

## 6. Tindak lanjut

- Susun CSP yang kompatibel dengan YouTube IFrame API, lalu uji di web dan desktop.
- Verifikasi `api/health.js` agar desktop benar-benar memilih engine `proxy` saat resolver tersedia.
- Pertimbangkan smoke test Electron dengan Playwright setelah CSP dan engine stabil.
