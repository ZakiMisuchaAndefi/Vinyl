# P1-12 — Konfigurasi host Invidious (A4/I3/R4)

Tanggal: 6 Desember 2026
Status: selesai dan terverifikasi dengan test otomatis

## 1. Masalah

Audit mencatat bahwa pemutaran web bergantung pada satu instance Invidious hardcoded (`yt.chocolatemoo53.com`). Jika instance itu mati, `/api/health` mengembalikan `engine: "iframe"` dan audio jatuh ke pemutar resmi YouTube (bisa beriklan). Menambah instance publik baru secara otomatis ditolak karena risiko kepercayaan/legal.

## 2. Perubahan

| Berkas | Perubahan |
|---|---|
| `api/_invidious.js` | Daftar host sekarang berasal dari env `INVIDIOUS_HOSTS` (dipisah koma/spasi/titik koma). Setiap entri dinormalisasi (skema `http(s)://` dan garis miring akhir dibuang) dan divalidasi; entri tidak valid, duplikat, atau mengandung path/query dibuang. Bila env kosong/tidak valid, dipakai default `yt.chocolatemoo53.com`. |
| `test/invidious.test.js` | 4 test untuk `parseHosts`/`resolveInstances`. |

### Perilaku

- Env **menggantikan** daftar bawaan bila berisi minimal satu host valid. Tidak ada penggabungan diam-diam dengan instance publik lain.
- Host diprobe berurutan lewat `GET https://<host>/api/v1/stats` (timeout 3 detik); hasil pilihan disimpan 5 menit.
- Tidak ada perubahan default: tanpa env, aplikasi tetap memakai instance yang sama seperti sebelumnya.

Contoh:

```text
INVIDIOUS_HOSTS=invidious.saya.example, cadangan.saya.example
```

## 3. Verifikasi

```powershell
node --check api/_invidious.js
node --test test/invidious.test.js
npm test
```

Hasil: 4 test Invidious lulus; total `npm test` mengikuti jumlah suite saat ini.

## 4. Risiko residual

- Operator bertanggung jawab memilih instance yang tepercaya; modul tidak menilai reputasi/legalitas host.
- Bila semua host tidak terjangkau, `pick()` mengembalikan string kosong dan health memilih `iframe`.
- Tidak ada fallback lintas-host di sisi klien untuk audio yang sudah mulai diputar; ini hanya memengaruhi pemilihan engine saat health check.
