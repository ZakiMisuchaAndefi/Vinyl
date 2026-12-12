# Phase 3 — Pemasangan modul dari ZIP dan GitHub

Tanggal: 11 Desember 2026
Status: selesai (ZIP lokal, GitHub publik, pratinjau isi paket)

## 1. Masalah

Halaman `/modules` sebelumnya hanya menerima folder lokal. Itu aman, tetapi
menyulitkan pengguna yang menerima modul sebagai satu berkas ZIP atau
mengembangkan modul di repositori GitHub. Menambah pustaka ZIP pihak ketiga
berarti menambah dependency dan permukaan serangan baru, sedangkan mengunduh
ZIP GitHub langsung dari browser tidak mungkin karena `codeload.github.com`
tidak mengirim header CORS.

## 2. Perubahan

| Berkas | Perubahan |
|---|---|
| `js/module-archive.js` (baru) | `AM.ModuleArchive`: pembaca ZIP tanpa dependency (central directory, deflate-raw, CRC32, batas ukuran/rasio) dan pembaca GitHub publik lewat REST API + `raw.githubusercontent.com`, tanpa token. |
| `js/module-page.js` | Satu jalur `installFromSource` untuk folder/ZIP/GitHub; tombol **Pasang ZIP** dan **Pasang GitHub**; input ZIP tersembunyi; pratinjau isi paket; batas 200 berkas / 10 MiB / 5 MiB source diteruskan ke validator paket. |
| `js/module-prompt.js` | Bagian **Isi paket** (sumber, jumlah/ukuran, maksimal 8 nama berkas) di dialog izin. |
| `css/content.css` | Tombol toolbar bisa membungkus baris pada layar sempit. |
| `css/overlays.css` | Gaya pratinjau isi paket di dialog izin. |
| `index.html`, `sw.js` | Memuat dan memprecache `module-archive.js`; cache naik ke `vinyl-v34`. |
| `js/i18n.js` | Label ZIP/GitHub, dialog URL, status membaca/mengunduh, dan judul pratinjau. |
| `test/module-archive.test.js` (baru) | 10 unit test ZIP/GitHub. |
| `test/module-page.test.js` | 3 test jalur ZIP/GitHub dan kegagalan pembaca arsip. |
| `test/e2e/module-page.spec.js` | E2E pemasangan ZIP nyata + dialog GitHub; total 10 E2E. |

Tidak ada dependency baru. ZIP dibaca dengan API peramban yang sudah ada
(`DecompressionStream`, `TextDecoder`, `fetch`, `AbortController`).

## 3. Alur ZIP

1. Pengguna memilih berkas `.zip` (maksimum 16 MiB terkompresi).
2. `readZip` memindai End of Central Directory, menolak ZIP64, multi-disk,
   arsip terpotong, metadata di luar berkas, dan metode selain stored/deflate.
3. Setiap entry diperiksa: path relatif aman, bukan symlink, tidak terenkripsi,
   ukuran per berkas/total, dan rasio kompresi ≤ 200.
4. Hanya `manifest.json` dan entry point yang di-inflate. Inflate dibatasi
   ukuran hasil; CRC32 diverifikasi sebelum teks dikembalikan.
5. Daftar berkas, manifest, dan entry point masuk ke jalur validasi yang sama
   dengan folder lokal (`ModulePackage` → `ModuleInstaller` → dialog izin →
   registry).

## 4. Alur GitHub

1. Pengguna menempel `owner/repo`, `https://github.com/owner/repo`, atau URL
   folder `/tree/<cabang>/<folder>`.
2. `parseGitHubInput` menolak host selain github.com, owner/repo tidak valid,
   path traversal, dan nama cabang asing. Untuk URL `/tree/...`, kandidat
   cabang/subfolder dicoba dari yang paling panjang; cabang default dipilih
   lebih dulu agar kasus umum hanya butuh satu panggilan commit.
3. `GET /repos/{owner}/{repo}` (cabang default), `GET /commits/{ref}` (SHA),
   dan `GET /git/trees/{sha}?recursive=1` memakai CORS GitHub. Tidak ada token,
   cookie, atau kredensial; `credentials: "omit"`.
4. Hanya blob di subfolder yang dipilih yang masuk daftar. Submodule, pohon
   terpotong, repositori >200 berkas, dan berkas >10 MiB ditolak.
5. Manifest dan entry point diambil dari `raw.githubusercontent.com` pada SHA
   commit tetap, dengan batas ukuran dan timeout 20 detik.
6. Jika batas permintaan GitHub habis (HTTP 403/429 dengan
   `x-ratelimit-remaining: 0`), pengguna diminta menunggu atau memakai ZIP.

## 5. Batas dan keamanan

- Semua sumber memakai validator yang sama, termasuk checksum wajib di
  manifest. Byte entry point diverifikasi terhadap checksum sebelum disimpan
  (lihat `53-module-checksum.md`).
- ZIP tidak pernah diekstrak ke disk; hanya dua berkas yang dibaca ke memori.
- Path traversal, symlink, enkripsi, ZIP64, rasio kompresi ekstrem, dan
  dekompresi melebihi metadata ditolak sebelum kode dijalankan.
- GitHub hanya repositori publik tanpa token; tidak ada secret yang disimpan.
- Runtime tetap di iframe `sandbox="allow-scripts"` tanpa `allow-same-origin`.
- Kode entry point tetap dibatasi 5 MiB dan disimpan di registry IndexedDB.

## 6. Verifikasi

```powershell
node --check js/module-archive.js js/module-page.js js/module-prompt.js
node --test test/module-archive.test.js test/module-page.test.js test/module-prompt.test.js
npm test
npx playwright test test/e2e/module-page.spec.js
npm run test:e2e
```

Hasil (11 Desember 2026):

- Unit archive **10 lulus**; halaman modul **12 lulus** (3 baru); total
  `npm test` **433 lulus**, 0 gagal.
- E2E halaman modul **2 lulus** (folder dan ZIP); total E2E **10 lulus**.
- Uji nyata `AM.ModuleArchive.readGitHub("octocat/Hello-World")` di Chromium
  berhasil: satu berkas `README`, isi terbaca, label `GitHub · octocat/Hello-World (master)`.
- Pratinjau dialog ZIP menampilkan `ZIP · module-e2e.zip`, `2 berkas`, dan
  daftar entry sebelum pengguna menyetujui.

## 7. Risiko dan batasan

- Modul multi-berkas yang mengimpor berkas relatif belum didukung karena
  registry hanya menyimpan satu entry point (sama seperti pemasangan folder).
- Pemasangan GitHub bergantung pada kuota REST API tanpa token (60 permintaan
  per jam per IP) dan ketersediaan `raw.githubusercontent.com`.
- ZIP dengan nama berkas non-UTF8 (CP437) dapat ditolak oleh validator path.
- Signature paket dan kebijakan kurasi komunitas belum ada.

## 8. Langkah berikutnya

1. Verifikasi checksum byte entry point sebelum menyimpan.
   **Selesai** di `53-module-checksum.md`.
2. Dukungan paket multi-berkas (menyimpan seluruh entry yang diizinkan) atau
   aturan bundel satu berkas yang eksplisit.
   **Selesai** sebagai aturan satu berkas di `54-module-single-file.md`.
3. Halaman detail modul: log, health, ukuran penyimpanan, dan pembersihan data.
   **Selesai** di `51-module-detail.md`.
4. Watchdog modul yang berulang gagal setelah aktif.
   **Selesai** di `52-module-watchdog.md`.
