# Phase 2 — Skema dan validator manifest modul

Tanggal: 8 Desember 2026
Status: selesai (langkah pertama Phase 2)

## 1. Masalah

`PLAN.md` Phase 2 meminta paket modul punya manifest yang tervalidasi sebelum
kode modul dijalankan. Sebelum langkah ini belum ada bentuk data resmi untuk
manifest, sehingga:

- tidak ada cara menolak paket dengan path entry berbahaya (`..`, path absolut);
- permission dan cakupan domain belum punya daftar tertutup;
- checksum belum punya format yang bisa diperiksa;
- kompatibilitas Module API belum bisa dihitung dari rentang semver.

Validasi manifest sengaja dikerjakan lebih dulu, terpisah dari lifecycle,
permission broker, dan sandbox runtime, agar tiap langkah bisa diuji sendiri.

## 2. Perubahan

| Berkas | Perubahan |
|---|---|
| `js/module-manifest.js` | Modul baru `AM.ModuleManifest` tanpa DOM dan tanpa API Electron. |
| `test/module-manifest.test.js` | 16 unit test untuk skema, permission, checksum, semver, dan kompatibilitas. |
| `index.html` | Memuat `js/module-manifest.js` setelah `contracts.js`. |
| `sw.js` | Menambahkan berkas ke precache; versi cache dinaikkan ke `vinyl-v12`. |
| `docs/audit/00-audit.md` | Jumlah berkas `node --check` diperbarui. |

Tidak ada dependency baru, tidak ada permintaan jaringan, dan belum ada kode
modul yang dijalankan.

## 3. Isi manifest

Validator hanya mengembalikan field yang dikenal (whitelist). Field asing
diabaikan, bukan diteruskan ke runtime, supaya manifest versi lebih baru tidak
membuat validator lama melempar.

| Field | Aturan |
|---|---|
| `schemaVersion` | Harus `1`. |
| `id` | 3–64 karakter `[a-z0-9._-]`, diawali/diakhiri huruf atau angka, tanpa `..`. |
| `name` | Wajib, maksimum 80 karakter. |
| `version` | Semver penuh, misalnya `1.2.3` atau `1.2.3-beta.1+build.5`. |
| `apiVersion` | Rentang semver: `*`, versi persis, `^`, `~`, comparator, dan `||`. |
| `publisher` | `id`, `name`, dan `trust` (`official`/`verified`/`community`). |
| `type` | Satu atau lebih dari `source`, `importer`, `lyrics`, `metadata`, `artwork`, `visualizer`, `integration`. |
| `entry` | Path relatif di dalam paket; menolak path absolut, `\`, `..`, segmen kosong, dan NUL. |
| `capabilities` | Nama berpola `domain.aksi`, misalnya `search.online`. |
| `permissions` | Objek `{ name, scopes?, reason }`; `reason` wajib. |
| `platforms` | Satu atau lebih dari `web`, `desktop`. |
| `license` | Wajib, maksimum 80 karakter. |
| `repository` | Opsional; hanya URL `http`/`https`. |
| `checksum` | Opsional; `sha256` (64 heksadesimal) atau `sha512` (128 heksadesimal). |

### Permission

Daftar permission sama dengan `PLAN.md`: `network`, `library.read`,
`playlist.read`, `playlist.write`, `player.read`, `queue.write`, `lyrics.read`,
`lyrics.provide`, `metadata.provide`, `artwork.provide`, `storage.module`, dan
`file.userSelected`.

Hanya `network` yang memakai `scopes`. Setiap scope harus berupa host tanpa
skema/path, boleh membawa port (`api.example.com:8443`), maksimum 20 domain,
dan duplikat dibuang. Permission non-jaringan yang membawa `scopes` ditolak
agar maksud manifest tidak ambigu. Permission ganda dan nama tak dikenal
ditolak.

### Semver

`parseSemver`, `compareSemver`, `isValidRange`, dan `satisfies` tersedia
sebagai bagian dari kontrak. `compareSemver` mengikuti aturan prerelease semver
(numerik lebih kecil dari alfanumerik, `alpha < alpha.1 < beta < rc < rilis`).

Rentang parsial/wildcard seperti `1.x` dan hyphen range belum didukung dan
dianggap tidak valid. Ini disengaja agar manifest tidak lolos dengan rentang
yang tidak bisa dihitung secara deterministik.

`isCompatible(manifest, hostVersion)` memakai `AM.ModuleManifest.HOST_API_VERSION`
(`1.0.0`) bila versi host tidak diberikan.

## 4. Batasan

- Ini baru validator data. Belum ada pembacaan ZIP, verifikasi checksum
  terhadap artefak, signature, lifecycle, atau eksekusi modul.
- Belum ada penyimpanan manifest di `localStorage`/IndexedDB.
- `index.html` memuat modul agar tersedia untuk langkah Phase 2 berikutnya dan
  ikut precache offline; belum ada pemanggil di jalur aplikasi.
- Ekstraksi paket, izin runtime, dan sandbox tetap menjadi pekerjaan terpisah
  sesuai `PLAN.md`.

## 5. Verifikasi

```powershell
node --check js/module-manifest.js
node --test test/module-manifest.test.js
node --test test/module-manifest.test.js test/contracts.test.js test/sw-shell.test.js
npm test
Get-ChildItem js,api,electron -Recurse -File -Filter *.js | ForEach-Object { node --check $_.FullName }
```

Hasil:

- 16 test manifest lulus.
- `node --check` 44 berkas JavaScript: 0 gagal.
- `npm test` lulus (lihat ringkasan commit).

## 6. Langkah berikutnya

1. Tambah pembacaan paket (ZIP) dan pemeriksaan path traversal/archive bomb
   sebelum manifest diterima.
2. Hubungkan `validateManifest` dengan state `Discovered → Validating`.
3. Bangun permission broker dan state machine lifecycle di atas permission yang
   sudah tervalidasi.
