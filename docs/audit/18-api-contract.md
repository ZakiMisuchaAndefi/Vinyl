# P1-14 — Test kontrak validasi API (I6)

Tanggal: 6 Desember 2026
Status: selesai dan terverifikasi dengan test otomatis

## 1. Masalah

Audit mencatat tidak ada test kontrak untuk `api/*`. Bentuk respons dan validasi input hanya didokumentasikan lewat komentar, sehingga perubahan kecil bisa diam-diam mengubah status code atau membocorkan permintaan ke upstream.

## 2. Perubahan

Berkas baru: `test/api-contract.test.js` (7 test, tanpa jaringan).

Test memanggil handler `api/*` langsung dengan `req`/`res` tiruan dan memeriksa:

1. `search` menolak kueri kosong/spasi → `400`.
2. `radio` dan `resolve` menolak ID tidak valid → `400`.
3. `lossless` menolak judul kosong → `400`.
4. `download` menolak tanpa `track`/`video` → `400`, dan header `X-Content-Type-Options: nosniff` sudah dipasang.
5. `stream` menolak ID/URL tidak valid → `400`.
6. Endpoint ber-rate-limit mengirim `X-RateLimit-Limit`/`X-RateLimit-Remaining`.
7. `stream` **tidak** memasang header rate limit (sesuai keputusan mengecualikannya).

ID uji sengaja dipilih yang gagal `lib.ID` (`"short"`) agar **tidak ada** panggilan jaringan ke YouTube.

## 3. Verifikasi

```powershell
node --test test/api-contract.test.js
npm test
```

Hasil: 7 test kontrak lulus; total `npm test` **64 test lulus**.

## 4. Risiko residual

- Test hanya mencakup jalur validasi (input buruk). Jalur sukses tetap diuji lewat smoke playback/E2E karena membutuhkan jaringan.
- `res` tiruan tidak menirukan seluruh perilaku Vercel/Node (mis. `pipe`, backpressure); `stream` yang sukses tetap diverifikasi oleh `smoke:playback`.
