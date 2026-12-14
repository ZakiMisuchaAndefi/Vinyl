# Phase 3 — Pemeriksaan kesehatan berkala modul

Tanggal: 12 Desember 2026
Status: selesai (deteksi iframe beku tanpa error)

## 1. Masalah

Watchdog hanya bereaksi terhadap `vinyl-runtime-error` yang dikirim sandbox. Modul
yang berhenti merespons tetapi tidak melempar error — misalnya event loop-nya
macet — tetap tampak **Aktif** dan tidak pernah dihentikan. Ping saat start juga
hanya menguji jalur host, bukan kesiapan sandbox setelah `ready`.

## 2. Perubahan

| Berkas | Perubahan |
|---|---|
| `js/module-sandbox.js` | Menjawab `vinyl-sandbox-ping` dengan `vinyl-sandbox-pong` bila token cocok. Handler berada di runtime tepercaya, bukan di kode modul. |
| `js/module-loader.js` | `ping(timeoutMs)` mengirim ping ke iframe dan menunggu pong bertoken; timeout bawaan 5 detik (maksimum 60 detik), `destroy()`/`fail()` membatalkan ping yang menunggu. |
| `js/module-runtime.js` | `health(timeoutMs)` hanya meneruskan ping saat fase `ready`; hasil `ok: false` diteruskan ke manager. |
| `js/module-runtime-manager.js` | Pemeriksaan berkala tiap 30 detik, timeout 5 detik, ambang 2 kegagalan berurutan; runtime dihentikan dan record disimpan `failed` dengan catatan `health`. Pemeriksaan dilewati saat `document.visibilityState === "hidden"`. Bisa dinonaktifkan dengan `healthIntervalMs: 0`. |
| `test/module-loader.test.js` | 3 test: ping/pong bertoken, timeout saat pong tidak datang/token salah, dan pembatalan saat destroy. |
| `test/module-runtime.test.js` | Test `health()` meneruskan ping hanya saat siap dan menangani kanal yang melempar. |
| `test/module-runtime-manager.test.js` | Test dua kegagalan menghentikan runtime, tab tersembunyi dilewati, dan monitor bisa dinonaktifkan. |
| `test/e2e/module-sandbox.spec.js` | E2E ping nyata dari runtime ke sandbox dan E2E manager menghentikan runtime yang gagal dua kali. |
| `sw.js` | Versi cache naik ke `vinyl-v39`. |

Tidak ada dependency baru dan tidak ada perubahan skema registry.

## 3. Perilaku

1. Setelah runtime `ready`, manager menjadwalkan pemeriksaan pertama 30 detik
   kemudian. Jadwal berikutnya dibuat setelah pemeriksaan selesai, sehingga
   tidak ada pemeriksaan bertumpuk.
2. Setiap pemeriksaan mengirim `vinyl-sandbox-ping` ke iframe. Sandbox membalas
   `vinyl-sandbox-pong` hanya bila token RPC cocok. Host menghitung batas waktu
   sendiri; pong yang terlambat diabaikan.
3. Pemeriksaan yang berhasil mereset hitungan kegagalan modul tersebut.
   Dua kegagalan berurutan menghentikan runtime:
   - `runtime.fail("health-timeout", …)` bertransisi ke `failed`;
   - iframe dan jembatan dibersihkan;
   - record disimpan eksplisit dan halaman detail menampilkan **Bermasalah**;
   - toast memberi tahu pengguna bahwa modul dihentikan karena tidak merespons.
4. Saat tab tersembunyi, pemeriksaan dilewati tanpa menambah hitungan. Ini
   mencegah timer iframe yang di-throttle peramban dianggap sebagai iframe beku.
5. Menonaktifkan modul secara manual, memulai ulang, atau menghancurkan manager
   mereset hitungan dan membatalkan jadwal.
6. Modul yang gagal saat start tetap ditangani jalur `start-failed`, bukan
   pemeriksaan kesehatan.

## 4. Keamanan dan batasan

- Ping/pong berada di runtime sandbox dan loader, bukan di kode modul. Modul
  tidak dapat mematikan pemeriksaan dengan membiarkan handler-nya sendiri.
- Batas waktu dipegang host; pong tanpa token yang benar tidak menyelesaikan
  ping. Tidak ada data modul yang dikirim dalam ping.
- Pemeriksaan tidak me-restart modul. Modul yang bermasalah berhenti dengan
  status `failed` agar tidak terjadi loop restart.
- Deteksi membutuhkan dua interval; modul yang membeku baru dihentikan sekitar
  30–60 detik kemudian. Nilai ini dapat diubah lewat opsi manager.
- E2E menguji jalur ping nyata dan jalur kegagalan manager; iframe yang benar-benar
  macet karena loop tak terbatas tidak dijalankan di E2E karena dapat membekukan
  seluruh halaman uji.
- Modul yang sengaja memblokir event loop lebih lama dari timeout akan dianggap
  tidak sehat. Penulis modul harus memindahkan pekerjaan berat ke potongan kecil
  atau worker di dalam sandbox (bila didukung) agar tidak melewati batas.

## 5. Verifikasi

```powershell
node --check js/module-sandbox.js js/module-loader.js js/module-runtime.js js/module-runtime-manager.js
node --test test/module-loader.test.js test/module-runtime.test.js test/module-runtime-manager.test.js
npm test
npx playwright test test/e2e/module-sandbox.spec.js
npm run test:e2e
npm run smoke:playback
npm run smoke:desktop
npm run check:size
```

Hasil (12 Desember 2026):

- Unit test fokus: **44 lulus** (loader, runtime, manager), 0 gagal.
- `npm test` **454 lulus**, 0 gagal.
- E2E sandbox **4 lulus**, termasuk ping nyata dan penghentian oleh pemeriksaan
  kesehatan.
- `npm run test:e2e` **12 lulus**.
- `npm run smoke:playback` ok (proxy, audio berjalan).
- `npm run smoke:desktop` ok (CSP ada, XFO DENY).
- `npm run check:size` lulus (installer 109,26 MiB / 130 MiB; win-unpacked
  313,23 MiB / 380 MiB).

## 6. Langkah berikutnya

1. Signature paket komunitas dan kebijakan kurasi.
2. Riwayat transisi lifecycle dan ukuran source di panel detail.
3. Dukungan multi-berkas sejati bila aturan satu berkas terlalu ketat.
