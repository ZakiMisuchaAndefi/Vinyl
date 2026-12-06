// SPDX-License-Identifier: GPL-3.0-or-later
/* ==========================================================================
   storage-health.js — mengenali kegagalan penyimpanan yang perlu diberitahukan.

   Saat kuota IndexedDB/localStorage penuh, penulisan gagal. Tanpa peringatan,
   pengguna bisa merasa lagu/playlist "hilang" setelah memuat ulang halaman.
   Modul murni ini dipakai library.js untuk memutuskan kapan memancarkan
   peristiwa `storagefull` yang ditampilkan sebagai toast.

   Tidak menyentuh DOM agar bisa diuji dengan node:test.
   ========================================================================== */

(function (AM) {
  "use strict";

  // Nama/berkode error yang berarti "penyimpanan penuh" di berbagai browser:
  // QuotaExceededError (Chrome/Edge/Safari), NS_ERROR_DOM_QUOTA_REACHED
  // (Firefox lama), code 22 (DOMException) dan 1014 (Firefox).
  function isQuotaError(error) {
    if (!error) return false;
    const name = String(error.name || "");
    if (name === "QuotaExceededError" || name === "NS_ERROR_DOM_QUOTA_REACHED") {
      return true;
    }
    return error.code === 22 || error.code === 1014;
  }

  AM.StorageHealth = { isQuotaError };
})(window.AM = window.AM || {});
