# Phase 3 — Registry modul terpasang

Tanggal: 10 Desember 2026
Status: selesai (fondasi Phase 3, belum terhubung ke UI)

## 1. Masalah

Manifest, paket, permission, lifecycle, jembatan, dan runtime sudah ada, tetapi
belum ada tempat menyimpan modul yang sudah dipasang. Tanpa registry, setiap
kali aplikasi dibuka ulang modul harus dipasang lagi, grant pengguna hilang,
dan entry point tidak bisa ditemukan kembali.

Registry juga tidak boleh ikut terhapus saat pengguna membersihkan koleksi
musik. Menghapus trek bukan alasan mencopot modul, dan modul bukan bagian dari
cadangan perpustakaan.

## 2. Perubahan

| Berkas | Perubahan |
|---|---|
| `js/module-registry.js` (baru) | Registry IndexedDB: `list()`, `get(id)`, `save(input)`, `setGrants(id, grants)`, `updateRecord(record)`, dan `remove(id)`. |
| `js/db.js` | `DB_VERSION` naik dari 2 ke 3; object store `modules` (keyPath `id`) ditambahkan. Store ini tidak termasuk `clearAll()`. |
| `test/module-registry.test.js` (baru) | 12 test simpan/baca, validasi ulang data tersimpan, batas jumlah/ukuran, grant, update record, dan kegagalan penyimpanan. |
| `test/module-manifest.test.js` | Test regresi idempotensi `validateManifest` pada hasil normalisasi. |
| `index.html` | Memuat `module-registry.js` setelah `module-runtime.js`. |
| `sw.js` | Precaching `module-registry.js`; versi cache naik ke `vinyl-v30`. |

Tidak ada dependency baru. Tidak ada perubahan pada store musik, cadangan
JSON, atau jalur pemutaran.

## 3. Bentuk data

Satu record per modul di store `modules`:

```js
{
  schema: 1,
  id: "vendor.modul",
  manifest: { ... },     // hasil validateManifest
  grants: { moduleId, permissions },
  record: { ... },       // record AM.ModuleLifecycle
  source: "export ...",  // entry point, maksimum 5 MiB karakter
  installedAt: 0,
  updatedAt: 0
}
```

Aturan:

- `id` harus sama dengan `manifest.id` dan `record.moduleId`.
- `schema` wajib `1`; record dengan skema lain dianggap rusak.
- Source wajib tidak kosong dan tidak melewati batas.
- Maksimum 50 modul tersimpan (bisa diperkecil lewat `maxModules`).
- State terminal (`uninstalled`, `rejected`) tidak disimpan; gunakan
  `remove()`.
- `list()` tidak mengembalikan `source`, hanya `get()` yang mengembalikan
  source lengkap.

## 4. Validasi ulang saat dibaca

Data di IndexedDB diperlakukan sebagai tidak tepercaya:

1. `schema` diperiksa.
2. `manifest` divalidasi ulang dengan `AM.ModuleManifest.validateManifest`.
3. `record` dipulihkan dengan `AM.ModuleLifecycle.restore` dan moduleId-nya
   harus cocok.
4. State terminal ditolak.
5. `source` diperiksa tipe dan ukurannya.
6. `grants` dinormalisasi ulang terhadap manifest lewat
   `AM.ModulePermissions.normalizeGrants`.

`list()` melewati record yang gagal divalidasi dan melaporkannya sebagai
`invalid`, bukan menggagalkan seluruh daftar. `get()` mengembalikan
`invalid-record` untuk record yang rusak.

## 5. Idempotensi manifest

`validateManifest` selalu mengembalikan manifest normalisasi dengan
`permissions[].scopes` dan `repository`. Sebelumnya hasil itu tidak bisa
divalidasi ulang karena:

- permission non-domain dengan `scopes: []` ditolak;
- `repository: ""` dianggap URL tidak valid.

Validator kini menerima `scopes: []` untuk permission non-domain (array
berisi tetap ditolak) dan melewati pemeriksaan URL bila repository kosong.
Ini penting karena registry, installer, dan pemulihan data semuanya menyimpan
manifest hasil normalisasi lalu memvalidasinya kembali.

## 6. Operasi

| Operasi | Perilaku |
|---|---|
| `save(input)` | Validasi manifest/record/source, hitung modul baru, tulis record. Modul yang sudah ada diperbarui tanpa dihitung ulang. |
| `list()` | Semua record valid, diurutkan dari `updatedAt` terbaru, plus jumlah `invalid`. |
| `get(id)` | Record lengkap termasuk `source`, atau `not-found`. |
| `setGrants(id, grants)` | Normalisasi grant; bila lengkap dan record `permission-pending`, transisi ke `installed`. |
| `updateRecord(record)` | Simpan state lifecycle baru (misalnya `ready`/`failed`/`disabled`). |
| `remove(id)` | Hapus record; id yang tidak ada menghasilkan `removed: false`. |

Kode hasil: `ok`, `unavailable`, `invalid-options`, `manifest-invalid`,
`invalid-record`, `invalid-source`, `source-too-large`, `too-many`,
`not-found`, `storage-failed`.

## 7. Keamanan dan batas

- Store `modules` terpisah dari `tracks/files/covers/playlists/settings/history`;
  `AM.DB.clearAll()` tidak menyentuhnya.
- Grant tidak pernah dipercaya dari penyimpanan; selalu dinormalisasi ulang
  terhadap permission yang dideklarasikan manifest.
- Source dibatasi 5 MiB dan tidak dieksekusi oleh registry. Eksekusi tetap
  lewat `AM.ModuleRuntime`/`AM.ModuleLoader` di sandbox.
- Registry tidak meminta permission, tidak menjalankan modul, dan tidak
  menyentuh DOM.
- Database yang sudah ada akan mendapat store `modules` saat upgrade versi 3;
  record lama pada store lain tidak berubah.

## 8. Verifikasi

```powershell
node --check js/module-registry.js
node --test test/module-manifest.test.js test/module-registry.test.js
npm test
npm run test:e2e
npm run smoke:playback
npm run smoke:desktop
npm run check:size
```

Hasil (10 Desember 2026):

- `node --test test/module-manifest.test.js test/module-registry.test.js`
  **29 lulus**, 0 gagal (manifest 17, registry 12).
- `npm test` **386 lulus**, 0 gagal.
- `node --check` pada seluruh berkas JS proyek: **112 berkas, 0 gagal**.
- `npm run test:e2e` **7 lulus**.
- `npm run smoke:playback` dan `npm run smoke:desktop` ok.
- `npm run check:size` lulus (installer 109,26 MiB / 130 MiB; win-unpacked
  313,23 MiB / 380 MiB).

## 9. Yang belum dikerjakan

1. ~~Prompt permission yang memakai `AM.ModulePermissions.summary` sebelum grant
   disimpan.~~ Selesai di `docs/audit/47-module-prompt.md`
   (`js/module-prompt.js`).
2. Halaman pengelolaan modul: daftar, pasang, aktif/nonaktif, cabut permission,
   dan hapus.
3. Alur ZIP/GitHub yang memvalidasi `AM.ModulePackage` dan
   `AM.ModuleInstaller` sebelum registry menyimpan entry point.
4. Pemulihan otomatis saat aplikasi dibuka, termasuk aturan kapan modul boleh
   auto-start dan penghitungan kegagalan berulang.
5. Batas resource tambahan: jumlah modul aktif, watchdog, dan penghentian
   otomatis modul yang berulang gagal.
