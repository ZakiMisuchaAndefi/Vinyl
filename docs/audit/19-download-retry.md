# P1-15 — Retry per potongan unduhan (A6)

Tanggal: 6 Desember 2026
Status: selesai dan terverifikasi dengan test otomatis

## 1. Masalah

Audit A6 mencatat bahwa unduhan mengambil berkas per potongan 4 MB lewat `fetch`, lalu merangkainya menjadi satu `Blob` di memori. Bila satu permintaan gagal karena gangguan jaringan atau server sibuk, seluruh unduhan langsung dibatalkan. Pada koneksi tidak stabil, kegagalan sesaat di tengah berkas memaksa pengguna mengulang unduhan dari awal.

## 2. Perubahan

| Berkas | Perubahan |
|---|---|
| `js/downloads.js` | `fetchBlob` kini memakai `fetchChunkWithRetry`: kegagalan sementara diulang pada potongan yang sama tanpa menggeser posisi `start`. Status 408/425/429/500/502/503/504 dan gangguan jaringan/body dianggap sementara; status lain (mis. 400/404/416) dianggap final dan langsung dilaporkan. Backoff eksponensial 400 ms → 800 ms → 1600 ms, maksimal 3 retry. |
| `js/downloads.js` | Toast menampilkan “Koneksi terputus. Mencoba lagi … (n/3)” selama retry, baik untuk FLAC maupun audio YouTube. |
| `test/downloads.test.js` | 3 test dengan `fetch` tiruan lewat API publik `AM.Downloads.download`. |

### Perilaku

- Data yang sudah diterima **tidak** diduplikasi: potongan baru dimasukkan ke `parts` hanya setelah `arrayBuffer()` berhasil. Retry selalu meminta `Range` yang sama.
- Respons error sementara dibatalkan body-nya (bila ada) sebelum dicoba ulang agar koneksi lama tidak menggantung.
- Tidak ada perubahan pada objek `AM.Downloads` (export publik tetap `download`, `qualityLabel`, `downloadQuality`, `isDownloading`).

## 3. Verifikasi

```powershell
node --check js/downloads.js
node --test test/downloads.test.js
npm test
```

Hasil:

- 3 test unduhan lulus:
  1. dua kegagalan `503` diulang, lalu dua potongan `abcd`/`efgh` dirangkai menjadi `abcdefgh`;
  2. status `404` tidak diulang (hanya satu `fetch`);
  3. kegagalan sementara berhenti setelah 3 retry (total 4 percobaan).
- Total `npm test` **67 test lulus**.

Test memakai timer langsung dan `fetch` tiruan, jadi tidak memerlukan jaringan.

## 4. Risiko residual

- Seluruh berkas masih ditahan di memori sebelum disimpan; perbaikan ini hanya menambah ketahanan terhadap kegagalan sesaat, bukan mengganti arsitektur ke streaming ke disk (butuh File System Access API/StreamSaver dan keputusan produk).
- Retry tidak menangani perubahan URL sumber di tengah unduhan; `/api/stream` dan `/api/download` menangani resolusi ulang di server.
- Bila server terus mengembalikan 5xx, pengguna tetap melihat pesan gagal setelah 3 retry.
