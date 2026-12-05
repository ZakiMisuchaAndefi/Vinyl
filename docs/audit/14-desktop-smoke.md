# P1-10 — Smoke test desktop Electron

Tanggal: 5 Desember 2026
Status: selesai dan terverifikasi lokal

## 1. Tujuan

Smoke playback (`docs/audit/12-playback-smoke.md`) menguji jalur audio lewat server lokal, tetapi belum memvalidasi jendela Electron, preload, dan server yang benar-benar dipakai aplikasi desktop. Script ini menutup celah tersebut tanpa memutar audio dan tanpa internet.

## 2. Perubahan

| Berkas | Perubahan |
|---|---|
| `scripts/smoke-desktop.js` | Meluncurkan Electron lewat Playwright `_electron.launch()`, menunggu `window.AM.Player`, memeriksa preload, isolasi Node, URL server lokal, health API, header keamanan, dan penolakan `Host` asing. |
| `package.json` | Script `npm run smoke:desktop`. |

## 3. Yang diperiksa

1. Jendela memuat `http://127.0.0.1:41730/` (boleh berakhir di route SPA seperti `/home`).
2. `window.AM.Player` dan `window.AM.Views` tersedia.
3. `window.vinylDesktop.isDesktop === true` dan versi terbaca (`1.2.0`).
4. `window.require` dan `window.process` tidak tersedia di halaman (konteks terisolasi, `nodeIntegration: false`).
5. `/api/health` mengembalikan `engine: "proxy"` untuk desktop.
6. `/index.html` mengembalikan `200`, `X-Frame-Options: DENY`, dan CSP `default-src 'self'` + `frame-src https://www.youtube.com`.
7. Permintaan dengan `Host: evil.example` ditolak `421`.

## 4. Hasil verifikasi

```text
npm run smoke:desktop

smoke desktop: ok
  url        : http://127.0.0.1:41730/home
  title      : Iris — Goo Goo Dolls · Vinyl
  versi      : 1.2.0
  health     : proxy
  csp        : ada, XFO DENY
  host asing : 421
```

## 5. Batasan

- Script ini **tidak** dijalankan di CI karena membutuhkan sesi desktop Windows/macOS dan port `41730` yang bebas. Jika aplikasi Vinyl lain sedang berjalan, `requestSingleInstanceLock` akan membuat peluncuran gagal.
- Script tidak memutar audio; verifikasi audio tetap ada di `npm run smoke:playback`.
- Judul dokumen mengikuti lagu terakhir yang tersimpan di profil Electron pengguna; bukan indikator kegagalan.
- Build installer tetap diuji terpisah lewat `npm run dist` dan `npm run check:size`.
