# P1-8 — Uji asap pemutaran desktop lewat server lokal

Tanggal: 5 Desember 2026
Status: selesai dan terverifikasi lokal dengan jaringan nyata

## 1. Masalah

| # | Masalah | Bukti sebelum perubahan |
|---|---|---|
| 1 | Perbaikan playback P1-1 hanya diverifikasi dengan unit test dan pembacaan kode. | `npm test` menguji parser/resolver, bukan pemutaran nyata di browser. |
| 2 | Belum ada alat cepat untuk memastikan jalur desktop `search → /api/stream → <audio>` berfungsi setelah perubahan server/CSP. | E2E Playwright hanya menguji cadangkan/pulihkan data dan memblokir semua host eksternal. |
| 3 | Regresi pada engine `proxy`, CSP, atau `audio` bisa lolos sampai rilis. | Tidak ada smoke test pemutaran. |

## 2. Perubahan

| Berkas | Perubahan |
|---|---|
| `scripts/smoke-playback.js` | Script manual: menyalakan `electron/server.js`, membuka aplikasi di Chromium Playwright, melewati onboarding, mencari lagu, mengklik hasil pertama, lalu menunggu `<audio>` benar-benar berjalan. Permintaan keluar dari browser diblokir; server lokal yang menghubungi YouTube. |
| `package.json` | Tambah script `smoke:playback`. |

Script **tidak** dijalankan di CI karena membutuhkan internet dan hasil pencarian YouTube dapat berubah. Jalankan manual sebelum rilis atau setelah mengubah resolver/CSP/server.

## 3. Cara menjalankan

```powershell
npm run smoke:playback
npm run smoke:playback -- --query "daft punk"
```

Keluaran sukses berisi `ok: true`, `engine: "proxy"`, `playError: null`, dan `audio.paused: false`.

## 4. Hasil lokal

```text
> vinyl@1.2.0 smoke:playback
> node scripts/smoke-playback.js

{
  "ok": true,
  "query": "daft punk",
  "title": "Get Lucky (feat. Pharrell Williams and Nile Rodgers)",
  "engine": "proxy",
  "currentId": "youtube:4D7u5KF7SP8",
  "currentTime": 0.574578,
  "duration": 369.641,
  "playError": null,
  "audio": {
    "src": "/api/stream?id=4D7u5KF7SP8&quality=high",
    "paused": false,
    "currentTime": 0.654462
  },
  "errors": []
}
```

Uji tambahan pada `/api/stream` langsung:

```powershell
node -e "const {startServer}=require('./electron/server'); ..."
```

Hasil: `206 Partial Content`, `audio/webm`, `Content-Range: bytes 0-65535/3433755`.

## 5. Batasan

- Bergantung pada jaringan dan ketersediaan YouTube/InnerTube. Kegagalan jaringan bukan otomatis bug aplikasi; periksa `errors` dan log `[stream]`.
- Menguji engine `proxy` di server lokal, bukan pemutar iframe Invidious. Jalur iframe tetap diuji terpisah lewat unit test `fallbackToIframe` dan pemeriksaan CSP.
- Tidak menggantikan uji manual audio (mendengar suara, EQ, kompresor, mono) di perangkat nyata.

## 6. Tindak lanjut

- Jalankan `npm run smoke:playback` sebelum membuat tag rilis.
- Pertimbangkan varian script yang memutar beberapa lagu berurutan untuk menguji perpindahan antrean.
- Tambahkan smoke test Electron `_electron.launch()` bila CI sudah punya xvfb/Windows runner.
