# Phase 3 — Dialog permission modul

Tanggal: 10 Desember 2026
Status: selesai (komponen UI; kini dipakai halaman modul di `48-module-page.md`)

## 1. Masalah

`AM.ModulePermissions.summary` sudah bisa menghitung status izin, tetapi belum
ada cara bagi pengguna untuk melihat dan menyetujuinya. Tanpa dialog yang
jelas, halaman pemasangan harus menampilkan daftar mentah dari manifest, dan
pengguna tidak tahu izin mana yang berisiko atau domain mana yang diminta.

Langkah ini menambahkan satu komponen UI:

- `js/module-prompt.js` — `AM.ModulePrompt` yang mengubah ringkasan permission
  menjadi dialog, menghitung grant dari pilihan pengguna, dan mengembalikan
  hasil ke pemanggil.

Komponen tidak menyimpan grant, tidak memasang modul, dan tidak menjalankan
kode modul. Penyimpanan tetap menjadi tugas `AM.ModuleRegistry.setGrants`.

## 2. Perubahan

| Berkas | Perubahan |
|---|---|
| `js/module-prompt.js` (baru) | `describe()`, `grantsFor()`, dan `open()`; label, deskripsi, tingkat risiko, domain, serta dialog persetujuan. |
| `css/overlays.css` | Gaya daftar permission, checkbox kustom, badge risiko, dan catatan dialog. |
| `test/module-prompt.test.js` (baru) | 10 test ringkasan, grant selektif, domain deklarasi, dan alur setuju/batal dengan UI tiruan. |
| `test/e2e/module-prompt.spec.js` (baru) | E2E Chromium: dialog nyata, badge risiko, domain terlihat, satu izin dilepas, grant hasil sesuai. |
| `index.html` | Memuat `module-prompt.js` setelah `module-registry.js`. |
| `sw.js` | Precaching `module-prompt.js`; versi cache naik ke `vinyl-v31`. |

Tidak ada dependency baru dan tidak ada perubahan skema data.

## 3. Ringkasan permission

`describe(manifest, grants)` mengembalikan:

```js
{
  module: { id, name, version, publisher, license },
  permissions: [{
    name, label, description, reason,
    scopes, grantedScopes, status,
    risk, riskLabel
  }],
  pending: ["network", "..."],
  highRisk: ["network", "playlist.write", "..."],
  complete: false
}
```

- `status` berasal dari `AM.ModulePermissions.summary`: `granted`, `partial`,
  atau `pending`.
- Setiap permission punya label dan deskripsi bahasa Indonesia. Permission
  yang belum dikenal tetap ditampilkan dengan nama yang dirapikan.
- Risiko: `high` untuk `network`, `playlist.write`, `queue.write`, dan
  `file.userSelected`; `low` untuk `storage.module` serta `*.provide`;
  sisanya `medium`.
- Domain `network` ditampilkan dari deklarasi manifest, bukan dari grant.
- `describe` mengembalikan `null` bila manifest tidak punya `id`.

## 4. Grant dari pilihan pengguna

`grantsFor(manifest, selected)`:

1. Mulai dari grant kosong lewat `AM.ModulePermissions.emptyGrants`.
2. Untuk setiap permission yang dipilih, panggil `AM.ModulePermissions.grant`
   dengan scope dari deklarasi manifest.
3. Permission yang tidak dipilih tidak masuk grant (dianggap ditolak).
4. Nama asing yang tidak dideklarasikan diabaikan; tidak ada cara menambah
   domain di luar manifest lewat parameter ini.

Hasilnya adalah objek grant siap dikirim ke `AM.ModuleRegistry.setGrants`.
Modul dengan izin sebagian tetap bisa disimpan; pemanggil dapat memakai
`AM.ModulePermissions.isComplete` untuk memutuskan boleh dijalankan atau
tidak.

## 5. Dialog

`open({ manifest, grants, UI, Utils, title, sub, confirmLabel })`:

- Menampilkan nama, versi, dan publisher modul.
- Menampilkan satu baris per permission: checkbox, label, badge risiko,
  deskripsi, alasan dari manifest, dan domain untuk `network`.
- Semua izin awalnya tercentang agar pengguna melihat permintaan penuh;
  pengguna harus secara sadar melepas izin yang tidak diberikan. Host tetap
  menolak metode tanpa grant, jadi tidak ada akses implisit.
- Tombol **Batal** menutup dialog dan mengembalikan grant lama tanpa perubahan.
- Tombol **Setujui & pasang** menghitung grant dari checkbox yang tersisa.
- Menutup dialog lewat tombol silang, scrim, atau Escape dianggap batal.
- Promise selalu selesai dengan
  `{ confirmed, grants, permissions }`; tidak pernah melempar error ke UI.
- Bila `AM.UI` tidak tersedia, hasilnya batal dengan `grants: null`, sehingga
  pemanggil tidak bisa menganggap persetujuan terjadi tanpa dialog.

Modul tanpa permission menampilkan catatan bahwa modul tetap berjalan di
sandbox tanpa akses data pengguna.

## 6. Keamanan dan batas

- Dialog hanya menampilkan deklarasi manifest; tidak ada input bebas untuk
  menambah domain atau permission.
- Grant dihitung ulang oleh `AM.ModulePermissions`, sehingga aturan domain dan
  permission non-domain tetap berlaku.
- Tidak ada grant yang disimpan otomatis. Pemanggil wajib menyimpan lewat
  registry setelah `confirmed: true`.
- Tidak ada kode modul yang dijalankan atau dimuat oleh prompt.
- Label dan alasan di-escape sebelum masuk HTML.
- Komponen belum terhubung ke halaman pengelolaan modul; sampai saat itu ia
  belum bisa dijangkau pengguna biasa.

## 7. Verifikasi

```powershell
node --check js/module-prompt.js
node --test test/module-prompt.test.js
npm test
npm run test:e2e
npm run smoke:playback
npm run smoke:desktop
npm run check:size
```

Hasil (10 Desember 2026):

- `node --test test/module-prompt.test.js` **10 lulus**, 0 gagal.
- `npm test` **396 lulus**, 0 gagal.
- `node --check` pada seluruh berkas JS proyek: **115 berkas, 0 gagal**.
- `npm run test:e2e` **8 lulus**, termasuk dialog permission nyata di
  Chromium.
- `npm run smoke:playback` dan `npm run smoke:desktop` ok.
- `npm run check:size` lulus (installer 109,26 MiB / 130 MiB; win-unpacked
  313,23 MiB / 380 MiB).

E2E membuktikan:

- dialog menampilkan nama modul, label izin, badge **Perlu perhatian**, dan
  domain `api.example.com`;
- melepas centang `storage.module` benar-benar menghapus izin itu dari hasil;
- `library.read` dan `network` tetap diberikan dengan domain persis seperti
  deklarasi;
- dialog tertutup dan layer modal dibersihkan.

## 8. Yang belum dikerjakan

1. Halaman pengelolaan modul: daftar, pasang, aktif/nonaktif, cabut permission,
   dan hapus, yang memanggil `AM.ModulePrompt.open` lalu
   `AM.ModuleRegistry.setGrants`.
2. Alur ZIP/GitHub yang memvalidasi `AM.ModulePackage` dan
   `AM.ModuleInstaller` sebelum menampilkan prompt.
3. Pemulihan otomatis saat aplikasi dibuka dan aturan auto-start.
4. Batas resource tambahan: jumlah modul aktif, watchdog, dan penghentian
   otomatis modul yang berulang gagal.
