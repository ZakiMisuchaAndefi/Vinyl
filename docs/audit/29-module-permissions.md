# Phase 2 — Evaluator permission modul

Tanggal: 8 Desember 2026
Status: selesai (langkah ketiga Phase 2)

## 1. Masalah

Manifest menyatakan permission apa yang dibutuhkan, tetapi belum ada aturan
yang menjawab pertanyaan runtime: apakah permintaan modul boleh dilanjutkan?
Tanpa pemisahan antara deklarasi manifest, persetujuan pengguna, dan permintaan
runtime, grant yang rusak atau dimanipulasi bisa memberi akses di luar yang
dideklarasikan.

## 2. Perubahan

| Berkas | Perubahan |
|---|---|
| `js/module-permissions.js` | Modul baru `AM.ModulePermissions`. |
| `test/module-permissions.test.js` | 15 unit test deklarasi, grant, revoke, evaluasi, dan ringkasan. |
| `index.html` | Memuat modul setelah `module-package.js`. |
| `sw.js` | Menambahkan berkas ke precache; versi cache dinaikkan ke `vinyl-v14`. |

Modul ini murni data: tanpa DOM, tanpa `localStorage`/IndexedDB, dan tanpa
permintaan jaringan. Penyimpanan grant dan prompt UI akan memakainya di
langkah berikutnya.

## 3. Model data

Grant adalah objek biasa:

```js
{
  moduleId: "acme.source",
  permissions: {
    "network": { scopes: ["api.example.com"] },
    "player.read": { scopes: [] }
  }
}
```

`normalizeGrants(manifest, raw)` selalu dipanggil sebelum grant dipakai. Ia:

- menolak grant dengan `moduleId` berbeda;
- membuang permission yang tidak dideklarasikan manifest;
- membuang scope jaringan yang tidak dideklarasikan;
- menormalkan host (huruf kecil, tanpa skema/path/userinfo, tanpa titik akhir);
- membuang duplikat.

Dengan begitu, data grant yang rusak atau diedit manual tidak bisa menambah
akses.

## 4. API

| Fungsi | Perilaku |
|---|---|
| `emptyGrants(manifest)` | Grant kosong dengan `moduleId`. |
| `normalizeGrants(manifest, raw)` | Validasi dan bersihkan grant tersimpan. |
| `grant(manifest, grants, name, scopes)` | Menambah persetujuan; mengembalikan objek baru `{ ok, grants, errors }`. |
| `revoke(manifest, grants, name)` | Menghapus satu permission; mengembalikan objek baru. |
| `check(manifest, grants, request)` | `{ allowed, code, reason, scope? }` untuk satu permintaan runtime. |
| `summary(manifest, grants)` | Daftar permission dengan `status` `pending`/`partial`/`granted`. |
| `isComplete(manifest, grants)` | `true` bila semua permission dideklarasikan sudah disetujui penuh. |
| `pendingPermissions(manifest, grants)` | Nama permission yang belum lengkap. |
| `hostOf(value)` | Menormalkan host dari host polos atau URL penuh. |

Kode penolakan: `invalid-request`, `not-declared`, `not-granted`,
`scope-not-declared`, dan `scope-not-granted`. Semua penolakan bersifat
fail-closed.

### Pencocokan domain

Scope dibandingkan persis, termasuk port. `https://API.Example.com/x`
cocok dengan scope `api.example.com`, tetapi `api.example.com:8443` tidak cocok
dengan `api.example.com`. Wildcard belum didukung karena validator manifest juga
menolaknya; subdomain harus dideklarasikan sendiri.

### Status

- `pending`: belum ada scope yang disetujui.
- `partial`: sebagian scope jaringan sudah disetujui.
- `granted`: semua scope yang dideklarasikan sudah disetujui (atau permission
  non-jaringan sudah disetujui).

`isComplete` memakai status `granted`, sehingga modul dengan dua domain tidak
dianggap siap bila baru satu domain disetujui. Modul tanpa permission dianggap
lengkap.

## 5. Batasan

- Belum ada penyimpanan grant, UI prompt, atau pencabutan otomatis saat modul
  dihapus.
- Belum ada signature/trust gate; `publisher.trust` belum mengubah alur
  persetujuan di modul ini.
- Belum ada pemanggil di jalur aplikasi; modul dimuat agar tersedia dan ikut
  cache offline.
- Permission lain seperti `file.userSelected` tetap harus diputuskan pemanggil;
  evaluator hanya memeriksa deklarasi dan grant.

## 6. Verifikasi

```powershell
node --check js/module-permissions.js
node --test test/module-permissions.test.js
node --test test/module-permissions.test.js test/module-package.test.js test/module-manifest.test.js test/sw-shell.test.js
npm test
Get-ChildItem js,api,electron -Recurse -File -Filter *.js | ForEach-Object { node --check $_.FullName }
```

Hasil:

- 15 test permission lulus.
- `node --check` 46 berkas JavaScript: 0 gagal.
- `npm test` lulus (lihat ringkasan commit).

## 7. Langkah berikutnya

1. Simpan grant di penyimpanan terisolasi per modul dan muat ulang lewat
   `normalizeGrants`.
2. Bangun prompt permission yang menampilkan alasan dan cakupan dari
   `summary`.
3. Hubungkan evaluator ke state machine lifecycle sebelum modul dijalankan.
