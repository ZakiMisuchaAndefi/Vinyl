# Phase 2 — Rencana pemasangan modul

Tanggal: 8 Desember 2026
Status: selesai (langkah keenam Phase 2)

## 1. Masalah

Validasi manifest, validasi isi paket, evaluator permission, dan state machine
sudah ada, tetapi belum ada satu fungsi yang menjalankan urutannya. Tanpa
urutan tetap, UI pemasangan bisa lupa memvalidasi paket, menganggap grant dari
modul lain sah, atau langsung menandai modul `installed` padahal izin belum
disetujui.

## 2. Perubahan

| Berkas | Perubahan |
|---|---|
| `js/module-installer.js` | Modul baru `AM.ModuleInstaller`. |
| `test/module-installer.test.js` | 14 unit test alur manifest → paket → permission → lifecycle. |
| `index.html` | Memuat modul setelah `module-storage.js`. |
| `sw.js` | Menambahkan berkas ke precache; versi cache dinaikkan ke `vinyl-v17`. |

`planInstall` hanya menghitung hasil. Ia tidak menulis berkas, tidak
mengekstrak arsip, tidak menyimpan grant, dan tidak menjalankan modul.

## 3. Alur `planInstall`

Input: `{ manifest, files, grants?, limits?, at? }`.

1. **Manifest** — `AM.ModuleManifest.validateManifest`. Jika gagal, hasil
   `manifest-invalid`, `record: null` (karena id belum bisa dipercaya).
2. **Isi paket** — `AM.ModulePackage.validatePackage`. Jika gagal, record
   dibentuk lewat `discovered → validating → rejected`.
3. **Grant** — `AM.ModulePermissions.normalizeGrants`; grant modul lain,
   permission asing, dan domain di luar manifest dibuang.
4. **Izin lengkap?**
   - belum → `permission-pending`, record `discovered → validating →
     permission-pending`, `pending` berisi nama permission yang kurang;
   - sudah → `installed`, record `discovered → validating → installed`.

`ok` bernilai `true` hanya saat hasilnya `installed`; `permission-pending`
bukan kegagalan validasi, tetapi modul belum bisa dijalankan.

## 4. Hasil

```js
{
  ok,
  code,        // installed | permission-pending | manifest-invalid |
               // package-invalid | unavailable
  errors,      // pesan datar untuk UI
  record,      // record lifecycle atau null
  manifest,    // manifest tervalidasi atau null
  package,     // ringkasan paket tervalidasi atau null
  summary,     // status tiap permission
  pending,     // nama permission yang belum lengkap
  grants       // grant yang sudah dibersihkan
}
```

## 5. Helper transisi

`start`, `ready`, `fail`, `disable`, `uninstall`, `beginUpdate`, dan
`finishUpdate` membungkus `AM.ModuleLifecycle.transition` agar pemanggil tidak
menulis nama state sendiri. Hasilnya tetap `{ ok, code, reason, record }`;
transisi yang tidak diizinkan tidak mengubah record.

- `start`: `installed`/`failed`/`disabled` → `starting`.
- `ready`: `starting` → `ready`.
- `fail`: `starting`/`installed`/`ready`/`updating` → `failed` dengan pesan.
- `disable`: state terpasang → `disabled`.
- `uninstall`: state non-terminal → `uninstalled`.
- `beginUpdate`: state terpasang → `updating`.
- `finishUpdate`: `updating` → `installed`/`ready`/`disabled`.

## 6. Batasan

- Belum ada pembaca ZIP, ekstraksi, verifikasi checksum byte, signature, atau
  penulisan record ke penyimpanan.
- Belum ada pengecekan versi saat update; `beginUpdate` hanya mengubah state.
- Belum ada UI prompt; `pending`/`summary` disiapkan untuk prompt tersebut.
- Crash modul belum bisa diuji karena runtime sandbox belum dibangun. Yang ada
  baru jalur `failed` dan `disabled` agar core bisa bertahan.

## 7. Verifikasi

```powershell
node --check js/module-installer.js
node --test test/module-installer.test.js
node --test test/module-installer.test.js test/module-storage.test.js test/module-lifecycle.test.js test/module-permissions.test.js test/module-package.test.js test/module-manifest.test.js test/sw-shell.test.js
npm test
Get-ChildItem js,api,electron -Recurse -File -Filter *.js | ForEach-Object { node --check $_.FullName }
```

Hasil:

- 14 test installer lulus.
- `node --check` 49 berkas JavaScript: 0 gagal.
- `npm test` lulus (lihat ringkasan commit).

## 8. Langkah berikutnya

1. Tambah pembaca ZIP dan verifikasi checksum artefak, lalu sambungkan ke
   `planInstall`.
2. Simpan record modul + grant lewat `AM.ModuleStorage`/IndexedDB.
3. Bangun prompt permission dan halaman kelola modul dengan tombol
   aktif/nonaktif/hapus.
