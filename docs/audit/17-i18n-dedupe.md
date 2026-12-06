# P1-13 — Test dan pembersihan kamus i18n (F8)

Tanggal: 6 Desember 2026
Status: selesai dan terverifikasi dengan test otomatis

## 1. Masalah

`js/i18n.js` adalah salah satu berkas terbesar dan tidak punya test. Kamus `DICT` adalah objek JavaScript: bila ada kunci duplikat, entri terakhir diam-diam menimpa entri sebelumnya, sehingga terjemahan bisa berubah tanpa terlihat di diff.

## 2. Temuan

Test baru langsung menemukan **15 baris duplikat** untuk 14 kunci:

`Impor musik`, `Tidak ada yang diputar`, `Hapus dari suka`, `Putar`, `Belum tidur`, `Lainnya`, `Diperbarui`, `Datar`, `tersimpan di browser.`, `Maksimal`, `Mendeteksi…`, `Lagu ini`, `Nama panggilan` (3x), `Format audio:`.

Semua duplikat memiliki nilai Inggris yang **identik**, jadi penghapusan tidak mengubah perilaku. Yang dihapus adalah salinan posterior; kemunculan pertama dipertahankan.

## 3. Perubahan

| Berkas | Perubahan |
|---|---|
| `js/i18n.js` | 15 baris duplikat dihapus (hanya penghapusan, tanpa perubahan nilai). |
| `test/i18n.test.js` | 3 test: tidak ada kunci duplikat, tidak ada nilai kosong pada baris yang sama, dan pemetaan inti (`Pengaturan` → `Settings`, dll.) lewat `node:vm`. |

## 4. Verifikasi

```powershell
node --check js/i18n.js
node --test test/i18n.test.js
npm test
```

Hasil: 3 test i18n lulus; total `npm test` **57 test lulus**. `git diff` menunjukkan 15 penghapusan dan 0 penambahan pada `js/i18n.js`.

## 5. Risiko residual

- Test memakai pencocokan baris untuk kunci (`^"..."\s*:`). Kunci yang sengaja ditulis dengan cara eksotis (mis. konkatenasi) tidak tercakup; saat ini tidak ada pola seperti itu.
- Test tidak memvalidasi kualitas terjemahan, hanya integritas struktur kamus.
- Cakupan string yang dirender dinamis oleh `RULES` tetap tidak diuji satu per satu.
