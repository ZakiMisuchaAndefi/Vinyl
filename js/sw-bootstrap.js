// SPDX-License-Identifier: GPL-3.0-or-later
/* ==========================================================================
   sw-bootstrap.js — penjaga versi berkas aplikasi.

   Dimuat paling awal dan sengaja dipisah dari app.js: saat aplikasi baru
   diperbarui, service worker versi lama masih bisa menyajikan app.js lama
   dari cache. Berkas ini belum ada di cache versi lama, jadi selalu diambil
   dari versi baru dan tetap bisa memuat ulang halaman sekali ketika service
   worker baru mengambil alih. Hasilnya JS/CSS/HTML selalu satu versi.
   ========================================================================== */

(function () {
  if (!("serviceWorker" in navigator)) return;
  if (!navigator.serviceWorker.controller) return; // pemasangan pertama

  var reloading = false;
  navigator.serviceWorker.addEventListener("controllerchange", function () {
    if (reloading) return;
    reloading = true;
    window.location.reload();
  });
})();
