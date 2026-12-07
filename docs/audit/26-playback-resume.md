# Playback — Melanjutkan posisi setelah sumber gagal di tengah lagu

Tanggal: 8 Desember 2026
Status: selesai

## 1. Masalah

Saat sumber audio gagal ketika lagu sedang berjalan (Invidious menolak format,
CDN FLAC terputus, atau koneksi proxy terhenti), pemutar mencoba format,
engine, atau kandidat video lain. Sebelum perubahan ini setiap percobaan
memasang `src` baru tanpa menyimpan posisi, sehingga lagu yang sudah berjalan
beberapa menit kembali ke detik 0.

Bagi pengguna ini terasa seperti lagu ter-skip atau "tidak bisa diputar":
posisi hilang, dan pada lagu panjang mereka harus mencari ulang tempat
terakhir. Riwayat dan statistik juga bisa terasa aneh karena pemutaran
dimulai ulang dari awal.

## 2. Perubahan

| Berkas | Perubahan |
|---|---|
| `js/playback-policy.js` | Fungsi murni `resumePosition(position, duration)` dan konstanta `RESUME_ROLLBACK_SECONDS = 1`. |
| `js/player.js` | `handleAudioError` menyimpan `state.pendingSeek` sebelum mencoba sumber pengganti; `applyPendingSeek` melanjutkan posisi saat metadata baru siap. |
| `test/playback-policy.test.js` | 2 test baru untuk aturan resume. |

## 3. Aturan

| Kondisi | Perilaku |
|---|---|
| Posisi < 2 detik | Tidak di-seek; mulai dari awal. |
| Posisi di ujung lagu (≥ durasi − 0,5 detik) | Tidak di-seek; percobaan berikutnya mulai dari awal. |
| Posisi valid di tengah lagu | Mulai dari `posisi − 1 detik`, dibulatkan 0,1 detik. |
| Durasi belum diketahui | Tetap melanjutkan dari `posisi − 1 detik`. |
| Sudah ada `pendingSeek` lain | Tidak ditimpa (mis. pemulihan snapshot atau CORS fallback). |

Mundur 1 detik memberi ruang buffer dan menghindari langsung mengenai titik
yang sama yang baru saja gagal. Nilai ini satu tempat di
`playback-policy.js`, mudah diubah bila pengujian lapangan menunjukkan angka
lain lebih baik.

## 4. Cakupan

`pendingSeek` yang sama dipakai oleh semua jalur percobaan ulang:

- FLAC gagal → ulangi URL FLAC → kembali ke audio YouTube;
- format Invidious gagal → format berikutnya;
- engine Invidious gagal → pemutar resmi YouTube (iframe);
- kandidat video YouTube berikutnya.

`tryCorsFallback` sudah menyimpan posisi sendiri dan tidak berubah. Retry
manual lewat tombol "Coba lagi" tetap memulai lagu dari awal karena pengguna
memang meminta pemuatan ulang penuh.

## 5. Verifikasi

```powershell
node --check js/playback-policy.js js/player.js
node --test test/playback-policy.test.js
npm test
npm run test:e2e
npm run smoke:playback
```

Hasil:

- 6 test aturan pemutaran lulus (4 lama + 2 baru).
- `npm test` **123 lulus**, 0 gagal.
- `npm run test:e2e` **3 lulus** setelah perubahan pemutar.
- `npm run smoke:playback` memutar lagu YouTube nyata lewat engine `proxy`
  dengan `playError: null` dan `errors: []`.

## 6. Batasan

- Perilaku ini tidak bisa diuji lewat file WAV lokal karena sumber lokal tidak
  menghasilkan error jaringan. Verifikasi otomatis memeriksa fungsi murni dan
  regresi pemutar; verifikasi nyata dilakukan lewat smoke playback.
- Bila sumber pengganti juga gagal, pemutar tetap berhenti di lagu yang sama
  dan menampilkan toast dengan tombol Coba lagi/Lewati. Tidak ada skip
  otomatis.
