# Phase 2 — Log modul dan health check

Tanggal: 8 Desember 2026
Status: selesai (langkah ketujuh Phase 2)

## 1. Masalah

Dua kebutuhan diagnosis belum punya implementasi:

- modul yang mengulang error bisa membanjiri memori/konsol, dan detail log bisa
  memuat token atau URL bertanda tangan;
- pemeriksaan kesehatan modul bisa menggantung tanpa batas dan menahan proses
  pemasangan atau start.

## 2. Perubahan

| Berkas | Perubahan |
|---|---|
| `js/module-log.js` | Modul baru `AM.ModuleLog` — log ring buffer per modul dengan redaksi. |
| `js/module-health.js` | Modul baru `AM.ModuleHealth` — health check dengan timeout. |
| `test/module-log.test.js` | 13 unit test level, kuota entri, redaksi, dan sanitasi. |
| `test/module-health.test.js` | 12 unit test hasil, error, timeout, dan agregasi. |
| `index.html` | Memuat kedua modul setelah `module-installer.js`. |
| `sw.js` | Menambahkan kedua berkas ke precache; versi cache dinaikkan ke `vinyl-v18`. |

Keduanya tidak mengunggah data, tidak menjalankan modul, dan tidak memakai
DOM. Timer health check bisa disuntikkan agar bisa diuji.

## 3. `AM.ModuleLog`

`createLogger(moduleId, { maxEntries, minLevel, now })` mengembalikan logger
dengan metode `debug`, `info`, `warn`, `error`, `add`, `entries`, `recent`,
`clear`, `count`, dan `export`.

- `moduleId` wajib 1–64 karakter `[A-Za-z0-9._-]`, tanpa `..`.
- Level: `debug < info < warn < error`. Entri di bawah `minLevel` diabaikan.
- Ring buffer bawaan 200 entri, maksimum 1.000. Entri tertua dibuang.
- `message` dipotong 500 karakter; `detail` disanitasi.
- `entries()` mengembalikan salinan sehingga buffer tidak bisa diubah pemanggil.

### Redaksi

Kunci yang cocok dengan `password`, `secret`, `token`, `authorization`,
`cookie`, `api_key`/`apiKey`, `credential`, atau `session` diganti
`"[redacted]"`. Nilai string yang memuat query `access_token=`, `token=`,
`password=`, dan sejenisnya juga diredaksi.

Sanitasi detail:

| Kasus | Hasil |
|---|---|
| Objek melingkar | `"[circular]"` |
| Kedalaman > 4 | `"[max-depth]"` |
| Array > 20 item | 20 item + `"[truncated]"` |
| Lebih dari 30 kunci | 30 kunci + `"[truncated]"` |
| `undefined` | `null` |
| Fungsi/symbol | Dibuang dari objek, `"[unavailable]"` di array |
| `bigint` | String |
| `Error` | `{ name, message }` tanpa stack |
| `Date` | String ISO |

Log ini bukan crash reporter. Untuk crash proses desktop, `electron/diagnostics.js`
tetap dipakai.

## 4. `AM.ModuleHealth`

`runHealthCheck(check, options)` mengembalikan Promise dengan hasil:

```js
{
  name, ok, code, reason, durationMs, timedOut,
  error?: { name, message }
}
```

Kode: `ok`, `unhealthy`, `timeout`, `error`, `invalid`.

- `check` boleh sinkron atau mengembalikan Promise.
- `true`/`undefined`/nilai biasa dianggap sehat; `false` tidak sehat; objek
  dengan `ok: false` dianggap tidak sehat dan boleh membawa `reason` serta
  `unhealthyCode`.
- Error sinkron, Promise reject, dan timeout ditangkap menjadi hasil, bukan
  dilempar ke pemanggil.
- Timeout bawaan 5.000 ms, maksimum 60.000 ms. Timer dibersihkan setelah hasil
  didapat.
- Bila timer tidak tersedia (mis. lingkungan uji tanpa timer), pemeriksaan
  tetap dijalankan tanpa batas waktu; hasil tidak bisa `timeout`.

`runHealthChecks(checks, options)` menjalankan daftar pemeriksaan secara
berurutan. Entri boleh berupa fungsi atau `{ name, check }`. Bawaannya berhenti
di kegagalan pertama (`stopOnFailure: false` untuk menjalankan semua). Hasil
agregat: `{ ok, code, results, passed, failed, durationMs }`. Daftar kosong
tidak dianggap sehat.

## 5. Batasan

- Log disimpan di memori dan hilang saat halaman ditutup; belum ada unduhan
  atau pengiriman ke log desktop.
- Belum ada UI diagnosis modul.
- Health check belum terhubung ke lifecycle; pemanggil memakai hasilnya untuk
  `start` → `ready`/`fail`.
- Belum ada pemeriksaan jaringan atau filesystem nyata; itu tugas fungsi
  pemeriksaan yang disediakan pemanggil.

## 6. Verifikasi

```powershell
node --check js/module-log.js
node --check js/module-health.js
node --test test/module-log.test.js test/module-health.test.js
node --test test/module-log.test.js test/module-health.test.js test/module-installer.test.js test/module-lifecycle.test.js test/module-permissions.test.js test/module-package.test.js test/module-manifest.test.js test/sw-shell.test.js
npm test
Get-ChildItem js,api,electron -Recurse -File -Filter *.js | ForEach-Object { node --check $_.FullName }
```

Hasil:

- 25 test log + health lulus.
- `node --check` 51 berkas JavaScript: 0 gagal.
- `npm test` lulus (lihat ringkasan commit).

## 7. Langkah berikutnya

1. Hubungkan `runHealthCheck` ke `AM.ModuleInstaller.start` dan lifecycle.
2. Tampilkan `AM.ModuleLog.entries()` di halaman diagnosis modul.
3. Lanjut ke pembaca ZIP, prompt permission, dan halaman kelola modul.
