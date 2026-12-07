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
  // Saat sumber audio gagal di tengah lagu dan pemutar mencoba format/engine
  // lain, mulai sedikit sebelum posisi terakhir. Menghindari mengulang dari
  // awal dan menghindari langsung mengenai titik yang sama yang gagal.
  const RESUME_ROLLBACK_SECONDS = 1;

  // `ended` benar saat elemen audio menyelesaikan lagu. Untuk lagu pendek
  // (< 30 detik) ambang waktu tidak akan pernah tercapai, jadi akhir lagu
  // menjadi penanda yang sah.
  function shouldCountPlay(position, ended) {
    if (ended) return true;
    const value = Number(position);
    return Number.isFinite(value) && value >= COUNT_AFTER_SECONDS;
  }

  // Posisi untuk melanjutkan setelah error. Nilai kecil atau posisi yang
  // sudah di ujung lagu tidak perlu di-seek ulang.
  function resumePosition(position, duration) {
    const value = Number(position);
    if (!Number.isFinite(value) || value < 2) return 0;
    const total = Number(duration);
    if (Number.isFinite(total) && total > 0 && value >= total - 0.5) return 0;
    return Math.round((value - RESUME_ROLLBACK_SECONDS) * 10) / 10;
  }

  AM.PlaybackPolicy = {
    COUNT_AFTER_SECONDS,
    RESUME_ROLLBACK_SECONDS,
    shouldCountPlay,
    resumePosition
  };
})(window.AM = window.AM || {});
