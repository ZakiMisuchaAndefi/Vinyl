# P1-11 — Rate limiting endpoint API (S9/R10)

Tanggal: 5 Desember 2026
Status: selesai dan terverifikasi dengan test otomatis

## 1. Masalah

Audit awal (`docs/audit/00-audit.md`, S9/R10) mencatat bahwa `api/*` tidak memiliki rate limiting. Selama kuota Vercel tersedia, satu klien dapat memanggil endpoint mahal (`search`, `radio`, `resolve`, `lossless`, `download`) berulang kali dan menghabiskan kuota atau membebani resolver InnerTube/katalog.

## 2. Perubahan

| Berkas | Perubahan |
|---|---|
| `api/_ratelimit.js` | Modul rate limiter in-memory: `clientIp()`, `take()`, `guard()`, dan `_reset()` untuk test. |
| `api/search.js` | `guard(req, res, "search", 60)` — 60 permintaan/menit. |
| `api/radio.js` | `guard(req, res, "radio", 30)` — 30/menit. |
| `api/resolve.js` | `guard(req, res, "resolve", 180)` — 180/menit (dipanggil tiap lagu dan kandidat cadangan). |
| `api/lossless.js` | `guard(req, res, "lossless", 60)` — 60/menit. |
| `api/download.js` | `guard(req, res, "download", 120)` — 120/menit (unduhan diambil per potongan 1–4 MB). |
| `test/ratelimit.test.js` | 6 test: `clientIp`, batas `take`, isolasi per endpoint/IP, reset jendela, dan respons `guard` 429. |

### Mengapa `/api/stream` tidak dibatasi

`/api/stream` adalah proxy byte-range yang dipanggil browser berulang kali untuk setiap potongan 1 MB selama lagu diputar. Membatasinya akan memutus pemutaran lagu yang sedang berjalan — persis bug "lagu tiba-tiba berhenti/ter-skip" yang sedang diperbaiki. Karena itu endpoint ini sengaja dikecualikan. Risiko penyalahgunaan `stream` tetap ada, tetapi mitigasinya adalah validasi ID/URL dan kuota platform, bukan rate limit per klien.

## 3. Perilaku

- Batas dihitung per **instance** fungsi Vercel. Beberapa instance tidak berbagi penghitung, jadi ini bukan pengganti WAF; tujuannya mencegah satu klien membanjiri instance yang sedang hangat.
- Kunci = `nama-endpoint|IP`. IP diambil dari `x-forwarded-for` (entri pertama), lalu `x-real-ip`, lalu `socket.remoteAddress`.
- Jendela tetap 60 detik. Setelah batas terlampaui, `guard` membalas `429` dengan `{ error: "Terlalu banyak permintaan. Coba lagi sebentar." }`, plus header `Retry-After`, `X-RateLimit-Limit`, `X-RateLimit-Remaining`, dan `X-RateLimit-Reset`.
- `Map` dibersihkan berkala (setiap 5 menit atau saat melewati 5000 kunci) agar memori tidak tumbuh tanpa batas.
- Aplikasi desktop memakai server lokal (`electron/server.js`) yang memanggil fungsi `api/*` yang sama. Semua permintaan desktop berasal dari `127.0.0.1`, jadi satu pengguna berbagi kuota; batas di atas sengaja longgar agar pemakaian normal tidak terkena.

## 4. Verifikasi

```powershell
node --check api/_ratelimit.js
node --check api/search.js
node --check api/radio.js
node --check api/resolve.js
node --check api/lossless.js
node --check api/download.js
node --test test/ratelimit.test.js
npm test
```

Hasil: 6 test rate limiting lulus; total `npm test` **49 test lulus**.

## 5. Risiko residual

- Penghitung tidak dibagi antar-instance Vercel; klien yang tersebar ke banyak instance bisa melewati batas per instance.
- Tidak ada pembatasan berbasis akun karena aplikasi tidak memakai login.
- `clientIp` bergantung pada header proxy; bila deployment tidak menetapkan `x-forwarded-for`, semua klien dapat berbagi satu kunci (`unknown`) dan saling memengaruhi. Vercel menetapkan header ini secara normal.
- `/api/stream` dan `/api/health` tidak dibatasi (alasan di atas).
