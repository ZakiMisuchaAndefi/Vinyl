# Kebijakan sumber audio — web resmi, desktop lokal

Tanggal: 8 Desember 2026
Status: selesai (keputusan pemilik I5/R1)

## 1. Keputusan

Pemilik memilih **konservatif bertahap**:

- **Web (Vercel)** memakai pemutar resmi YouTube (iframe) sebagai default.
  Ekstraksi audio lewat proxy sendiri atau instance Invidious **tidak aktif**
  kecuali operator menyalakan `VINYL_ALLOW_UNVERIFIED_STREAMING=true` secara
  eksplisit.
- **Desktop dan server lokal** tetap memakai proxy audio sendiri lewat
  `/api/stream` (same-origin), sehingga EQ/kompresor/mono bekerja. Pengguna
  bertanggung jawab atas sumber yang diputar di perangkatnya.
- **Katalog Tracks/FLAC** tetap dipakai untuk streaming lossless. Risiko ToS
  katalog belum diverifikasi dan dicatat sebagai sisa R1.

Ini menindaklanjuti `PLAN.md:49` ("Bukan tujuan: mengambil atau mengekstrak
stream dari layanan yang tidak mengizinkannya") dan temuan **I5/R1** di
`docs/audit/00-audit.md`.

## 2. Perubahan

| Berkas | Perubahan |
|---|---|
| `api/_source-policy.js` (baru) | Satu sumber kebijakan: `isServerless()`, `allowUnverifiedStreaming()`, `canUseStreamEndpoint()`, `canDownload()`, `policyName()`, dan `engines()`. Membaca env saat dipanggil agar mudah diuji. |
| `api/health.js` | Vercel ketat → `engine: "iframe"`, `instance: null`, `downloads: false`, `engines: { iframe: true, invidious: false, proxy: false }`, `sourcePolicy: "official-only"`. Desktop/lokal → `proxy` dan semua mesin boleh. |
| `api/stream.js` | Menolak `403 { code: "source-policy" }` di Vercel ketat sebelum menyentuh resolver. |
| `api/download.js` | Menolak `403 { code: "source-policy" }` di Vercel ketat sebelum validasi/unduhan. |
| `js/youtube.js` | Mesin awal web = `iframe` (bukan Invidious); override `?engine=` hanya dipakai bila `health.engines[engine] === true`; menambah `canDownload()` dan `getSourcePolicy()`. |
| `js/app.js` | Tombol unduh dinonaktifkan dan aksi unduhan menampilkan pesan jelas saat kebijakan web melarang unduhan. |
| `js/i18n.js` | Terjemahan pesan unduhan tidak tersedia di versi web. |
| `sw.js` | Versi cache naik ke `vinyl-v24` karena JS berubah. |
| `test/source-policy.test.js` (baru) | 4 test: lokal selalu boleh, web ketat menolak, flag eksplisit membuka, nilai flag lain tetap menutup. |
| `test/api-contract.test.js` | Test health Vercel ketat dan gate `403` untuk `/api/stream` + `/api/download`. |
| `test/youtube-parse.test.js` | Test mesin awal `iframe`, override ditolak saat ketat, override dipakai saat diizinkan, dan `canDownload()`. |

Tidak ada dependency baru.

## 3. Matriks perilaku

| Lingkungan | `engine` awal | `/api/stream` | `/api/download` | EQ / Web Audio |
|---|---|---|---|---|
| Desktop / localhost | `proxy` | aktif | aktif | ya |
| Vercel tanpa flag | `iframe` | `403` | `403` | hanya trek lokal/FLAC yang same-origin/CORS |
| Vercel + `VINYL_ALLOW_UNVERIFIED_STREAMING=true` | `invidious` bila instance tersedia, selain itu `iframe` | aktif | aktif | ya untuk proxy |

Override `?engine=proxy|invidious|iframe` tetap ada untuk diagnosis, tetapi di
web ketat hanya `iframe` yang dihormati. Server lama yang belum mengirim
`engines` diperlakukan seperti sebelumnya (kompatibilitas).

## 4. Keamanan dan batas

- Gate `403` hanya berlaku saat `process.env.VERCEL === "1"`; build desktop dan
  server lokal tidak terputus.
- Tombol unduhan bukan satu-satunya penjagaan: endpoint menolak permintaan
  langsung, jadi menyembunyikan tombol tidak bisa dilewati lewat URL manual.
- Tidak ada secret, token, atau kredensial yang disimpan.
- Metadata pencarian tetap memakai InnerTube/YouTube resmi; kebijakan ini
  mengatur jalur **audio** dan unduhan.
- Peringatan di UI menyebut bahwa EQ tidak aktif untuk iframe, sesuai perilaku
  fallback yang sudah ada.

## 5. Verifikasi

```powershell
node --check api/_source-policy.js
node --check api/health.js
node --check api/stream.js
node --check api/download.js
node --check js/youtube.js
node --test test/source-policy.test.js test/api-contract.test.js test/youtube-parse.test.js
npm test
npm run test:e2e
npm run smoke:playback
npm run smoke:desktop
```

Hasil:

- `npm test` **294 lulus**.
- `npm run test:e2e` **4 lulus**.
- `node --check` **54 berkas JavaScript**, 0 gagal.
- `npm run smoke:playback` dan `npm run smoke:desktop` ok (desktop tetap
  `proxy`).
- Test kontrak memastikan web ketat mengembalikan iframe dan endpoint audio
  menolak `403`; test klien memastikan override `?engine=proxy` diabaikan di
  web ketat.

## 6. Sisa risiko

- ToS katalog Tracks (`tracks.monochrome.st`) belum diverifikasi. Bila katalog
  tidak mengizinkan penggunaan ini, fitur FLAC perlu dinonaktifkan atau diganti
  sumber resmi.
- Pencarian dan metadata tetap memakai endpoint YouTube/InnerTube; kepatuhan
  penggunaan endpoint tersebut di luar cakupan perubahan ini.
- Operator yang menyalakan flag di Vercel mengambil tanggung jawab atas
  kepatuhan layanan. Dokumentasi ini bukan nasihat hukum.
- Build desktop tetap dapat memakai proxy; distribusi build tersebut harus
  disertai dokumentasi tanggung jawab pengguna (lihat `README.md`).

## 7. Langkah berikutnya

1. Tinjau ToS katalog Tracks sebelum menaikkan fitur FLAC sebagai fitur utama.
2. Bila review legal selesai, putuskan apakah flag web perlu dihapus sepenuhnya.
3. Tambah indikator status kebijakan di halaman Pengaturan/Diagnostik bila
   diperlukan.
