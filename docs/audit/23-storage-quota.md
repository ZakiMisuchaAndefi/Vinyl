# T9 — Peringatan saat penyimpanan penuh

Tanggal: 6 Desember 2026
Status: selesai

## 1. Masalah

Saat kuota IndexedDB/localStorage penuh, penulisan lagu, playlist, riwayat,
favorit, atau pengaturan gagal. Sebelumnya kegagalan hanya dicatat ke
`console.warn` atau dibuang dengan `.catch(() => {})`. Pengguna tidak tahu
bahwa perubahan terbaru tidak akan bertahan setelah halaman dimuat ulang,
sehingga data terasa "hilang".

## 2. Perubahan

| Berkas | Perubahan |
|---|---|
| `js/storage-health.js` | Fungsi murni `AM.StorageHealth.isQuotaError(error)` yang mengenali `QuotaExceededError`, `NS_ERROR_DOM_QUOTA_REACHED`, kode 22, dan kode 1014. |
| `js/library.js` | `reportStorageFailure(operation, error)` mencatat peringatan dan memancarkan `storagefull` bila penyebabnya kuota penuh. Dipakai untuk penulisan lagu, playlist, riwayat, favorit, durasi, pengaturan, dan kegagalan impor. |
| `js/app.js` | `bindLibraryEvents()` mendengarkan `storagefull` dan menampilkan toast sekali per sesi berisi saran mencadangkan data lalu mengosongkan ruang. |
| `js/i18n.js` | Teks toast yang sama ditambahkan ke kamus Inggris agar pengguna bahasa Inggris tidak melihat pesan Indonesia (dijaga `test/i18n.test.js`). |
| `js/index.html`, `sw.js` | Memuat `storage-health.js`; precache dan versi cache dinaikkan ke `vinyl-v9`. |
| `test/storage-health.test.js` | 4 test: kuota Chromium, kuota Firefox, kode error, dan error lain/kosong. |

## 3. Perilaku

- Penyimpanan penuh → toast peringatan satu kali, bukan diam-diam gagal.
- Error non-kuota (mis. `AbortError`) tetap hanya dicatat, tidak memicu toast.
- Data yang sudah tersimpan tidak dihapus; peringatan menyarankan ekspor
  cadangan sebelum membersihkan ruang.
- Reset otomatis: `storageFullNotified` hanya hidup selama halaman terbuka;
  memuat ulang memberi kesempatan peringatan muncul lagi bila masih penuh.

## 4. Verifikasi

```powershell
node --check js/storage-health.js js/library.js js/app.js sw.js
node --test test/storage-health.test.js test/sw-shell.test.js
npm test
```

Hasil: 4 test storage + 2 test precache + 3 test i18n lulus; total `npm test` **95 lulus**.
