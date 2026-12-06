# D8 — Log diagnostik lokal

Tanggal: 6 Desember 2026
Status: selesai (minimal, tanpa telemetry)

## 1. Masalah

Sebelumnya tidak ada log persisten. Saat aplikasi desktop bermasalah
(crash renderer, server gagal menyala, promise ditolak), satu-satunya cara
mendiagnosis adalah membuka DevTools atau meminta pengguna menyalin pesan.

## 2. Yang diubah

| Berkas | Perubahan |
|---|---|
| `electron/diagnostics.js` | `install(app)` menulis log ke `userData/logs/vinyl.log`; `appendLine` merotasi ke `vinyl.log.1` saat mencapai 512 KB; `formatLine`/`serializeError` murni dan bisa diuji. |
| `electron/main.js` | Memanggil `diagnostics.install(app)` saat `whenReady`; mencatat kegagalan `startServer`. |
| `test/diagnostics.test.js` | 5 test: format baris, detail melingkar, serialisasi error, rotasi, dan append normal. |

## 3. Lokasi & isi log

- Windows: `%APPDATA%\vinyl\logs\vinyl.log`
- macOS: `~/Library/Application Support/vinyl/logs/vinyl.log`
- Linux: `~/.config/vinyl/logs/vinyl.log`

Yang dicatat:

- satu baris `INFO aplikasi dimulai` berisi versi aplikasi, platform, arsitektur, dan versi Electron;
- `unhandledRejection` di proses utama;
- `render-process-gone` (renderer crash) beserta alasan, exit code, dan URL;
- `child-process-gone` (GPU/utility crash) beserta tipe dan alasan;
- kegagalan menyalakan server lokal (mis. port terpakai).

Yang **tidak** dilakukan:

- tidak ada upload ke jaringan, telemetry, atau crash reporter pihak ketiga;
- tidak menangkap `uncaughtException` agar perilaku crash bawaan Electron tidak berubah;
- error JavaScript di renderer tetap terlihat di DevTools; hanya crash proses yang dipersistenkan.

## 4. Batas ukuran

`MAX_BYTES = 512 * 1024`. Sebelum menulis baris baru, bila berkas sudah
mencapai batas, berkas lama dipindah ke `vinyl.log.1` (arsip sebelumnya
ditimpa). Jadi ruang yang dipakai paling banyak sekitar 1 MB.

## 5. Verifikasi

```powershell
node --check electron/diagnostics.js electron/main.js
node --test test/diagnostics.test.js
npm test
npm run smoke:desktop
```

Hasil:

- 5 test diagnostik lulus; total `npm test` **90 lulus**.
- `smoke:desktop` ok.
- Setelah aplikasi dijalankan, `%APPDATA%\vinyl\logs\vinyl.log` berisi:
  `[2026-12-06T06:43:13.377Z] INFO aplikasi dimulai {"version":"1.2.0","platform":"win32","arch":"x64","electron":"45.4.1"}`.

## 6. Risiko residual

- Log hanya mencatat kejadian tingkat proses; error pemutaran spesifik tetap
  perlu DevTools atau pesan UI.
- Tidak ada pengaturan UI untuk membuka folder log; pengguna/pengembang
  membuka lokasi di atas secara manual.
