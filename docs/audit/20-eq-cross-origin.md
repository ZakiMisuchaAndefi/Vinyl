# P1-16 — EQ lintas-origin dengan fallback aman (A2)

Tanggal: 6 Desember 2026
Status: selesai untuk sumber yang mengizinkan CORS; batasan iframe resmi didokumentasikan

## 1. Masalah

Audio Lab (EQ, kompresor, mono) memakai `createMediaElementSource`, sehingga hanya berlaku untuk audio yang bisa dibaca Web Audio. Ada dua kendala:

1. Audio **same-origin** (`/api/stream` di desktop/local) sudah diproses.
2. Audio **lintas-origin** (Invidious di web, katalog FLAC) sebelumnya selalu dilewatkan tanpa graf karena tanpa header CORS elemen akan menghasilkan senyap.

## 2. Yang diubah

| Berkas | Perubahan |
|---|---|
| `js/audiolab.js` | `routeFor(url)` menentukan rute `graph`, `graph-cors`, atau `direct`. Status CORS diingat per origin selama 10 menit (`markCors`). Sumber lintas-origin dicoba lewat graf; origin yang pernah menolak CORS langsung memakai rute langsung. |
| `js/media.js` | `useRouted(routed, { crossOrigin })` menyetel/menghapus `crossOrigin="anonymous"` **sebelum** `src` disetel. Elemen langsung tidak pernah menempel graf, jadi tetap aman. |
| `js/player.js` | `tryCorsFallback()` menangkap kegagalan elemen yang memakai CORS, menandai origin gagal, lalu memindahkan pemutaran ke elemen langsung di posisi yang sama. Event `playing` menandai origin yang berhasil. Flag `audioCorsFallbackTried` direset setiap lagu dimuat/diulang. |
| `test/audiolab-cors.test.js` | 3 test untuk keputusan rute (same-origin/blob, CORS berhasil/gagal, iframe/efek nonaktif). |
| `test/media-guard.test.js` | Test `useRouted` memastikan `crossOrigin` hanya dipasang untuk rute CORS dan dibersihkan saat kembali ke elemen langsung. |

## 3. Alur keputusan

```text
routeFor(url):
  efek nonaktif        -> direct
  "yt:" (iframe)       -> direct
  same-origin/blob/data-> graph (tanpa crossOrigin)
  lintas-origin http(s):
      origin pernah gagal CORS (<=10 menit) -> direct
      selain itu                            -> graph-cors (crossOrigin="anonymous")
```

Bila `graph-cors` ternyata gagal dimuat, `tryCorsFallback()`:

1. menandai origin gagal agar lagu berikutnya tidak mengulang percobaan;
2. menyimpan posisi saat ini ke `state.pendingSeek` bila perlu;
3. memanggil `useRouted(false)` (elemen langsung, tanpa graf);
4. memuat ulang URL yang sama tanpa `crossOrigin` dan melanjutkan pemutaran.

Dengan begitu audio **tidak pernah dibisukan** dan lagu tidak ditandai gagal hanya karena CORS.

## 4. Batasan yang tersisa (bukan bug)

Pemutar **iframe resmi YouTube** tidak mengekspos audio ke Web Audio. Tidak ada API browser yang sah untuk mengambil aliran audio dari iframe tersebut tanpa proxy/ekstraksi, dan `PLAN.md:131` melarang mengakali batasan provider. Karena itu:

- Engine `proxy` (desktop/local): EQ/kompresor/mono berlaku untuk semua lagu YouTube.
- Engine `invidious` (web): berlaku bila instance mengirim header CORS; jika tidak, audio tetap diputar langsung tanpa efek.
- Engine `iframe` (cadangan saat Invidious gagal): audio diputar langsung tanpa efek.

Tidak ada proxy baru, dependensi baru, atau pengambilan stream tambahan dalam perubahan ini.

## 5. Verifikasi

```powershell
node --check js/audiolab.js js/media.js js/player.js
node --test test/audiolab-cors.test.js test/media-guard.test.js
npm test
npm run smoke:playback
npm run smoke:desktop
```

Hasil:

- 3 test rute CORS + test `useRouted` lulus.
- `npm test` **71 test lulus**.
- `smoke:playback`: engine `proxy`, `audio.paused:false`, `errors:[]`.
- `smoke:desktop`: health `proxy`, CSP ada, XFO `DENY`, host asing `421`.

## 6. Risiko residual

- Jalur `graph-cors` tidak diuji end-to-end di CI karena membutuhkan sumber media lintas-origin yang hidup dan mengirim CORS. Fallback ke elemen langsung adalah jaring pengamannya.
- Cache kegagalan CORS berlaku 10 menit; bila instance mulai mengirim CORS, percobaan berikutnya setelah TTL akan memakai graf lagi.
- Kegagalan non-CORS (mis. codec tidak didukung) pada rute CORS juga memicu satu percobaan langsung sebelum penanganan error biasa; ini menambah satu request, bukan kegagalan pemutaran.

## 7. Retry dan fallback juga memilih ulang rute

Setiap kali pemutar mengganti sumber ke URL baru, rute elemen ditentukan lagi
sebelum `audio.src` disetel:

| Jalur | Sebelum | Sesudah |
|---|---|---|
| FLAC gagal lalu kembali ke audio YouTube | elemen bisa tetap langsung (tanpa EQ) | `prepare(streamUrl)` → same-origin memakai graf |
| Retry format Invidious berikutnya | rute lama terbawa | `prepare(streamUrl)` memakai host/format baru |
| Kandidat video YouTube lain | rute lama terbawa | `prepare(candidateUrl)` |
| `tryCorsFallback` | — | sengaja `useRouted(false)` tanpa prepare agar tidak mencoba CORS lagi |
| Reload setelah stall | — | URL sama, rute tidak berubah |

Dengan begitu EQ tidak hilang hanya karena lagu melewati jalur cadangan, dan
`crossOrigin` dari sumber lama tidak terbawa ke sumber baru.
