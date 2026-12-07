# Phase 2 — Penyimpanan berkuota per modul

Tanggal: 8 Desember 2026
Status: selesai (langkah kelima Phase 2)

## 1. Masalah

`storage.module` adalah permission yang direncanakan, tetapi belum ada batas
konkret. Jika modul diberi `localStorage` mentah, satu modul bisa membaca data
modul lain, memenuhi kuota seluruh aplikasi, atau menulis kunci yang bertabrakan
dengan data inti Vinyl.

## 2. Perubahan

| Berkas | Perubahan |
|---|---|
| `js/module-storage.js` | Modul baru `AM.ModuleStorage`. |
| `test/module-storage.test.js` | 15 unit test namespace, serialisasi, kuota, isolasi, dan kegagalan backend. |
| `index.html` | Memuat modul setelah `module-lifecycle.js`. |
| `sw.js` | Menambahkan berkas ke precache; versi cache dinaikkan ke `vinyl-v16`. |

Store memakai backend yang disuntikkan (`getItem`/`setItem`/`removeItem`, plus
`keys()` atau `length`+`key()`), sehingga bisa memakai `localStorage` di web
atau adapter lain di desktop. Modul tidak pernah menerima objek backend.

## 3. Namespace dan kuota

- Prefiks: `vinyl.module.v1:<moduleId>:`.
- `moduleId` wajib 1–64 karakter `[A-Za-z0-9._-]`, tanpa `..` dan tanpa titik
  dua, agar prefiks tidak bisa dipalsukan.
- Kuota bawaan: 256 KiB per modul. Kuota yang diminta dibatasi maksimum 5 MiB.
- Yang dihitung: byte kunci logis + byte JSON nilai (UTF-8).
- Nilai harus JSON-serializable. `undefined`, fungsi, symbol, dan objek
  melingkar ditolak.

Kunci logis wajib string 1–64 karakter `[A-Za-z0-9._-]`, tanpa `..`.

## 4. API store

| Metode | Perilaku |
|---|---|
| `get(key, fallback)` | `JSON.parse` nilai; data rusak/kunci hilang mengembalikan fallback tanpa melempar. |
| `set(key, value)` | `{ ok, code, reason, bytes?, usage, quota }`; tidak menulis bila melewati kuota. |
| `remove(key)` | `true` bila kunci ada dan dihapus. |
| `clear()` | Menghapus hanya kunci dalam namespace modul. |
| `keys()` | Kunci logis tanpa prefiks. |
| `usage()` | Total byte namespace modul. |

Kode kegagalan `set`: `invalid-key`, `invalid-value`, `quota`,
`storage-full` (backend melempar `QuotaExceededError`), dan `backend-error`.

`set` menghitung ulang pemakaian sebelum menulis, sehingga mengganti nilai
besar dengan nilai kecil selalu diizinkan selama hasil akhirnya di bawah kuota.
Kegagalan backend tidak mengubah perhitungan pemakaian yang dikembalikan.

## 5. Batasan

- Backend bawaan belum dipilih. Di web nanti bisa `localStorage`; di desktop
  sebaiknya adapter yang terisolasi per modul.
- Belum ada enkripsi. Jangan simpan token OAuth di sini; token tetap di token
  broker/secure storage.
- Belum ada pembersihan otomatis saat modul dihapus; pemanggil harus memanggil
  `clear()` sebelum menghapus modul.
- Belum ada UI atau pemanggil di jalur aplikasi.

## 6. Verifikasi

```powershell
node --check js/module-storage.js
node --test test/module-storage.test.js
node --test test/module-storage.test.js test/module-lifecycle.test.js test/module-permissions.test.js test/module-package.test.js test/module-manifest.test.js test/sw-shell.test.js
npm test
Get-ChildItem js,api,electron -Recurse -File -Filter *.js | ForEach-Object { node --check $_.FullName }
```

Hasil:

- 15 test penyimpanan modul lulus.
- `node --check` 48 berkas JavaScript: 0 gagal.
- `npm test` lulus (lihat ringkasan commit).

## 7. Langkah berikutnya

1. Buat service pemasangan yang merangkai manifest, paket, permission, dan
   lifecycle, lalu menyimpan record modul.
2. Tambah health check dan start/stop runtime.
3. Bangun prompt permission dan halaman kelola modul.
