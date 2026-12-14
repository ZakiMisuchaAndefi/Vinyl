# Phase 3 — Tanda tangan wajib paket modul komunitas

Tanggal: 14 Desember 2026
Status: selesai (wajib bertanda tangan, pin kunci per publisher, tanpa katalog kurasi)

## 1. Masalah

Sebelum langkah ini paket modul divalidasi strukturnya (manifest, daftar berkas,
izin) dan entry point-nya dicocokkan dengan checksum. Checksum membuktikan isi
berkas tidak berubah di jalan, tetapi tidak membuktikan **siapa** yang membuatnya:
siapa pun bisa menulis ulang manifest, menghitung checksum baru, dan paket tetap
lolos.

Keputusan pemilik produk: paket komunitas **wajib bertanda tangan**, dan **belum
perlu katalog kurasi**. Karena tidak ada indeks pusat, kepercayaan diikat ke kunci
penanda tangan per publisher dengan model *trust on first use* (TOFU) dan
fail-closed: kunci yang berbeda dari pin menolak pemasangan.

## 2. Format tanda tangan

`manifest.signature`:

```json
{
  "algorithm": "ecdsa-p256-sha256",
  "keyId": "acme-2026",
  "publicKey": "<base64 SPKI>",
  "value": "<base64 signature>",
  "signedAt": "2026-12-14T00:00:00.000Z"
}
```

- `algorithm`: `ecdsa-p256-sha256`, `rsa-pss-sha256`, atau `ed25519`.
- `keyId`: 1–64 karakter `[A-Za-z0-9._-]`, hanya label untuk manusia; bukan
  pengikat kepercayaan.
- `publicKey`: kunci publik SPKI (DER) dalam base64. Kunci privat tidak pernah
  masuk manifest, registry, atau penyimpanan aplikasi.
- `value`: tanda tangan base64.
  - ECDSA **wajib** format mentah `r||s` 64 byte (`ieee-p1363`), bukan DER;
    DER ditolak dengan pesan eksplisit.
  - RSA-PSS memakai salt 32 byte, hash SHA-256.
  - Ed25519 hanya diterima bila WebCrypto peramban mendukungnya.
- `signedAt`: opsional, informatif. Tidak dipakai untuk keputusan keamanan.

### Payload yang ditandatangani

```
<JSON kanonik header>\n<isi entry point persis>
```

Header adalah objek:

```json
{
  "schema": 1,
  "kind": "vinyl-module-signature",
  "manifest": {
    "schemaVersion": 1,
    "id": "…", "name": "…", "version": "…", "apiVersion": "…",
    "publisher": { "id": "…", "name": "…", "trust": "…" },
    "type": ["…"], "entry": "dist/index.js",
    "capabilities": ["…"],
    "permissions": [{ "name": "…", "scopes": [], "reason": "…" }],
    "platforms": ["…"], "license": "…", "repository": "…",
    "checksum": { "algorithm": "sha256", "value": "…" }
  }
}
```

Aturan kanonik: kunci objek diurutkan, array tetap berurutan, tanpa spasi;
`undefined` dibuang. Field `signature` tidak ikut ditandatangani. Header memakai
manifest **ternormalisasi** hasil `AM.ModuleManifest.validateManifest()`, jadi
field yang tidak dikenal validator tidak ikut masuk payload.

Konsekuensinya: mengubah source, izin, versi, entry, publisher, checksum, atau
field keamanan lain membuat tanda tangan tidak cocok.

## 3. Perubahan

| Berkas | Perubahan |
|---|---|
| `js/module-signature.js` (baru) | Payload kanonik, verifikasi ECDSA/RSA-PSS/Ed25519 lewat WebCrypto, sidik jari SHA-256, encoder UTF-8 dan base64 tanpa dependency. Fail-closed bila WebCrypto tidak ada. |
| `js/module-trust.js` (baru) | Pin kunci per `publisher.id` di `localStorage` `vinyl.module.trust.v1` (maksimum 100 publisher). Hanya menyimpan `keyId`, `publicKey`, `fingerprint`, `pinnedAt`. Data rusak/skema asing diabaikan. |
| `js/module-manifest.js` | Validasi `signature` (algoritma, `keyId`, base64, panjang maksimum, `signedAt`). `SIGNATURE_ALGORITHMS` diekspor. Field tetap opsional di skema agar modul lama tetap terbaca. |
| `js/module-page.js` | Verifikasi wajib sebelum dialog izin dan sebelum simpan. Pin kunci setelah pengguna menyetujui. Tolak kunci berbeda dari pin. Detail menampilkan status tanda tangan dan tombol **Lupakan kunci**. |
| `js/module-prompt.js` | `signatureHtml()` menampilkan algoritma, `keyId`, sidik jari, dan checkbox `[data-signature-trust]` untuk kunci baru. `finish()` mengembalikan boolean; dialog tidak ditutup selama centang belum ada. |
| `css/overlays.css` | Gaya blok tanda tangan prompt (termasuk varian belum tepercaya) dan checkbox trust. |
| `scripts/sign-module.js` (baru) | CLI penanda tangan memakai Node `crypto` dan validator yang sama; membaca kunci privat dari berkas pengguna, tidak mencetak/menyimpannya. |
| `package.json` | Skrip `npm run sign:module`. |
| `index.html`, `sw.js` | Urutan `module-signature.js` dan `module-trust.js`; precache; versi cache `vinyl-v41`. |
| `test/module-signature.test.js` (baru) | Kanonikalisasi, ECDSA valid, tamper source/izin/versi, signature hilang/asing/rusak, RSA-PSS, validasi manifest. |
| `test/module-trust.test.js` (baru) | Tanpa backend, pin/tolak kunci berbeda, data rusak, skema asing, backend gagal tulis. |
| `test/module-page.test.js` | Alur tanda tangan: unsigned ditolak, pin setelah setuju, kunci berbeda ditolak, trust tidak dicentang membatalkan, detail + lupakan kunci. |
| `test/module-prompt.test.js` | Dialog menahan tombol pasang sampai centang trust ada. |
| `test/e2e/module-page.spec.js` | Fixture folder sudah bertanda tangan; ZIP ditandatangani saat test; kedua skenario mencentang trust. |

## 4. Alur pemasangan

1. Manifest divalidasi; entry point dibaca dan checksum diverifikasi.
2. `AM.ModuleSignature.verify(manifest, source)` memeriksa bentuk signature,
   mengimpor kunci publik, dan memverifikasi payload.
   Gagal → pemasangan berhenti dengan alasan spesifik.
3. `AM.ModuleTrust.lookup(publisher.id)`:
   - belum ada pin → dialog menampilkan kunci + sidik jari dan meminta centang;
   - pin cocok → dialog menampilkan "kunci dipercaya", tanpa centang;
   - pin berbeda → ditolak **sebelum** dialog izin, dengan saran memakai
     **Lupakan kunci** hanya bila rotasi kunci memang disengaja.
4. Setelah pengguna menyetujui, kunci baru dipin. Bila pin gagal ditulis,
   pemasangan dibatalkan (tidak ada modul tepercaya tanpa pin).
5. Baru setelah itu grant disimpan dan modul masuk registry.

## 5. Keamanan dan batasan

- **Tanpa katalog kurasi.** Tidak ada daftar resmi, sehingga TOFU berarti
  pemasangan pertama untuk sebuah `publisher.id` menentukan kunci. Paket jahat
  yang mengaku sebagai publisher terkenal sebelum publisher aslinya dipasang
  bisa dipin. Mitigasi yang tersedia: pengguna melihat algoritma, `keyId`, dan
  sidik jari, serta dapat melupakan pin. Ini batasan yang diterima secara sadar
  karena kurasi ditunda.
- `publisher.id` di manifest bersifat klaim yang ditandatangani; identitas
  keamanan sebenarnya adalah **kunci publik**. Dua publisher dengan id sama
  berbagi satu pin.
- Pin disimpan di `localStorage`; bila tidak tersedia, instalasi baru gagal
  tertutup. Modul yang sudah terpasang tetap berjalan.
- Tanda tangan mengikat header manifest dan **teks entry point** — sesuai aturan
  satu berkas. Berkas lain di dalam ZIP hanya diverifikasi checksum/daftar, bukan
  tanda tangan.
- Tidak ada pemeriksaan pencabutan, kedaluwarsa, atau transparansi log.
  `signedAt` tidak dipercaya untuk keputusan apa pun.
- Rotasi kunci harus disengaja: pengguna melupakan pin lama lewat detail modul,
  lalu memasang ulang dan menyetujui kunci baru.
- `AM.DB.clearAll()` tidak menghapus store `modules` maupun pin trust.
- Modul lama tanpa `signature` tetap bisa dibaca dan dijalankan; kewajiban hanya
  berlaku untuk pemasangan baru. Record lama tidak ditandatangani ulang otomatis.

## 6. Alat penanda tangan

```powershell
node scripts/sign-module.js `
  --manifest path/manifest.json `
  --source path/dist/index.js `
  --key path/kunci-privat.pem `
  --key-id acme-2026 `
  --out path/manifest.signed.json
```

- Algoritma ditebak dari jenis kunci (`ec` → ECDSA P-256, `rsa` → RSA-PSS,
  `ed25519` → Ed25519) dan bisa dipaksa dengan `--algorithm`.
- Manifest divalidasi sebelum dan sesudah penandatanganan; keluaran dicetak ke
  stdout bila `--out` tidak diberikan.
- Kunci privat hanya dibaca dari berkas yang ditunjuk pengguna dan tidak pernah
  dicetak, disalin, atau ditulis ke repo.

## 7. Verifikasi

```powershell
node --check js/module-signature.js js/module-trust.js js/module-manifest.js js/module-page.js js/module-prompt.js
node --test test/module-signature.test.js test/module-trust.test.js
node --test test/module-page.test.js test/module-prompt.test.js
npm test
npm run test:e2e
npm run smoke:playback
npm run smoke:desktop
npm run check:size
```

Hasil (14 Desember 2026):

- `test/module-signature.test.js` + `test/module-trust.test.js`: **11 lulus**,
  0 gagal.
- `test/module-page.test.js`: **25 lulus** (termasuk 5 alur tanda tangan/trust).
- `test/module-prompt.test.js`: **11 lulus**, termasuk penahanan dialog sampai
  centang trust ada.
- `npm test`: **473 lulus**, 0 gagal.
- `npm run test:e2e`: **12 lulus**, termasuk pemasangan folder dan ZIP bertanda
  tangan dengan centang trust.
- CLI `scripts/sign-module.js` diverifikasi end-to-end dengan kunci EC sementara:
  `AM.ModuleSignature.verify` mengembalikan `ok: true`, `keyId` dan sidik jari
  sesuai. Kunci sementara dibuang.
- `npm run smoke:playback` ok (proxy, audio berjalan).
- `npm run smoke:desktop` ok (CSP ada, XFO DENY).
- `npm run check:size` lulus (installer 109,26 MiB / 130 MiB; win-unpacked
  313,23 MiB / 380 MiB).

## 8. Langkah berikutnya

1. Dukungan multi-berkas sejati bila aturan satu berkas terlalu ketat; payload
   tanda tangan perlu diperluas ke seluruh berkas.
2. Katalog kurasi resmi bila suatu saat dibutuhkan (indeks, checksum, kunci).
3. Pemeriksaan pencabutan kunci atau rotasi dengan masa berlaku, bila model TOFU
   dirasa kurang.
4. Ekspor riwayat diagnosis ke berkas teks lokal. **Selesai** di
   `58-module-diagnosis-export.md`.
