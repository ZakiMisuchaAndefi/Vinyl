# Phase 2 — State machine lifecycle modul

Tanggal: 8 Desember 2026
Status: selesai (langkah keempat Phase 2)

## 1. Masalah

Status modul sebelumnya hanya berupa ide di `PLAN.md`. Tanpa tabel transisi
resmi, setiap pemanggil bisa memindahkan modul dari `ready` ke `validating`,
menjalankan modul yang sudah dinonaktifkan, atau menganggap paket yang ditolak
tetap terpasang. Riwayat transisi juga tidak tercatat, sehingga kegagalan sulit
didiagnosis.

## 2. Perubahan

| Berkas | Perubahan |
|---|---|
| `js/module-lifecycle.js` | Modul baru `AM.ModuleLifecycle`. |
| `test/module-lifecycle.test.js` | 15 unit test transisi, terminal state, error, riwayat, dan restore. |
| `index.html` | Memuat modul setelah `module-permissions.js`. |
| `sw.js` | Menambahkan berkas ke precache; versi cache dinaikkan ke `vinyl-v15`. |

Modul ini tidak menjalankan modul, tidak membaca penyimpanan, dan tidak
menyentuh DOM.

## 3. State

| State | Arti |
|---|---|
| `discovered` | Paket ditemukan, belum diperiksa. |
| `validating` | Manifest dan isi paket sedang divalidasi. |
| `permission-pending` | Menunggu persetujuan pengguna. |
| `installed` | Terpasang, belum dijalankan. |
| `starting` | Sedang dinyalakan/health check. |
| `ready` | Berjalan dan siap dipakai. |
| `failed` | Gagal start/health check; bisa dicoba ulang. |
| `disabled` | Dinonaktifkan pengguna. |
| `updating` | Update sedang dipasang. |
| `uninstalled` | Terminal; paket sudah dihapus. |
| `rejected` | Terminal; paket ditolak dan tidak dipasang. |

`starting`, `ready`, dan `updating` dianggap aktif. `installed`, `starting`,
`ready`, `disabled`, `updating`, dan `failed` dianggap terpasang.

## 4. Transisi

| Dari | Boleh ke |
|---|---|
| `discovered` | `validating`, `rejected`, `uninstalled` |
| `validating` | `permission-pending`, `installed`, `rejected`, `failed`, `uninstalled` |
| `permission-pending` | `installed`, `rejected`, `disabled`, `uninstalled` |
| `installed` | `starting`, `disabled`, `updating`, `failed`, `uninstalled` |
| `starting` | `ready`, `failed`, `disabled`, `uninstalled` |
| `ready` | `disabled`, `updating`, `failed`, `uninstalled` |
| `failed` | `starting`, `disabled`, `updating`, `uninstalled` |
| `disabled` | `starting`, `updating`, `uninstalled` |
| `updating` | `installed`, `ready`, `failed`, `disabled` |
| `uninstalled` | — |
| `rejected` | — |

Transisi di luar tabel ditolak dan record asli dikembalikan tanpa perubahan.
`rejected` dan `uninstalled` terminal; untuk memasang ulang, buat record baru.

## 5. Record dan restore

Record berisi `moduleId`, `state`, `createdAt`, `updatedAt`, `since`, `error`,
dan `history`. Setiap transisi menambahkan `{ state, at, note }`; riwayat
dibatasi 50 entri dan `note` maksimum 200 karakter. `error` hanya diisi saat
state `failed` dan dipotong 500 karakter; transisi keluar dari `failed`
membersihkannya.

`restore(raw, { at })` dipakai saat memuat record tersimpan:

- menolak data tanpa `moduleId`;
- state asing jatuh ke `discovered` agar modul tidak otomatis dianggap siap;
- membuang entri riwayat yang tidak valid;
- menambahkan state terakhir bila riwayat tidak berakhir di state saat ini;
- mempertahankan `error` hanya untuk state `failed`.

## 6. Batasan

- Belum ada penyimpanan record, daftar modul, atau pemanggil di aplikasi.
- Health check dan start/stop runtime belum ada; state hanya dicatat.
- `updating` belum menjalankan rollback; kegagalan update harus dipetakan
  pemanggil ke `failed`/state sebelumnya.
- Prompt permission belum terhubung; transisi ke `permission-pending` masih
  dipicu kode pemanggil.

## 7. Verifikasi

```powershell
node --check js/module-lifecycle.js
node --test test/module-lifecycle.test.js
node --test test/module-lifecycle.test.js test/module-permissions.test.js test/module-package.test.js test/module-manifest.test.js test/sw-shell.test.js
npm test
Get-ChildItem js,api,electron -Recurse -File -Filter *.js | ForEach-Object { node --check $_.FullName }
```

Hasil:

- 15 test lifecycle lulus.
- `node --check` 47 berkas JavaScript: 0 gagal.
- `npm test` lulus (lihat ringkasan commit).

## 8. Langkah berikutnya

1. Tambah penyimpanan modul terisolasi dengan kuota per modul.
2. Hubungkan lifecycle, permission, dan validasi paket dalam satu service
   pemasangan.
3. Bangun prompt permission dan halaman kelola modul.
