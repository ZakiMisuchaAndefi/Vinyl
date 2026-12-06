// SPDX-License-Identifier: GPL-3.0-or-later
/* ==========================================================================
   playback-policy.js — kapan sebuah pemutaran dianggap benar-benar terjadi.

   Dipakai pemutar untuk riwayat dan jumlah putar ("Sering Diputar") agar
   keduanya konsisten: lagu dihitung setelah 30 detik diputar, atau saat
   benar-benar selesai (penting untuk lagu yang lebih pendek dari ambang).
   Dengan begitu skip beberapa detik tidak menggelembungkan statistik.

   Fungsi murni tanpa DOM supaya bisa diuji dengan node:test.
   ========================================================================== */

(function (AM) {
  "use strict";

  const COUNT_AFTER_SECONDS = 30;

  // `ended` benar saat elemen audio menyelesaikan lagu. Untuk lagu pendek
  // (< 30 detik) ambang waktu tidak akan pernah tercapai, jadi akhir lagu
  // menjadi penanda yang sah.
  function shouldCountPlay(position, ended) {
    if (ended) return true;
    const value = Number(position);
    return Number.isFinite(value) && value >= COUNT_AFTER_SECONDS;
  }

  AM.PlaybackPolicy = {
    COUNT_AFTER_SECONDS,
    shouldCountPlay
  };
})(window.AM = window.AM || {});
