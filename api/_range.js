// SPDX-License-Identifier: GPL-3.0-or-later
/* ==========================================================================
   _range.js — perhitungan byte-range untuk /api/stream.

   Dipisah dari handler agar bisa diuji tanpa jaringan. Setiap respons
   dibatasi 1 MB karena Google Video menolak byte-range yang jauh lebih
   besar untuk URL InnerTube. Browser akan meminta potongan berikutnya.
   ========================================================================== */

"use strict";

const CHUNK = 1024 * 1024;

// Mengembalikan { range } untuk diteruskan ke upstream, atau { invalid: true }
// bila rentang awal melewati ukuran berkas (handler menjawab 416).
function buildRange(header, total) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(String(header || ""));
  const hasTotal = Number.isSafeInteger(total) && total > 0;

  // Suffix range: "bytes=-N" meminta N byte terakhir.
  if (match && match[1] === "" && match[2] !== "") {
    const requested = Number(match[2]);
    if (hasTotal && Number.isSafeInteger(requested) && requested > 0) {
      const length = Math.min(requested, CHUNK, total);
      return {
        range: "bytes=" + (total - length) + "-" + (total - 1),
        start: total - length,
        end: total - 1
      };
    }
    return { range: "bytes=-" + match[2] };
  }

  const start = match && match[1] ? parseInt(match[1], 10) : 0;
  const asked = match && match[2] ? parseInt(match[2], 10) : Infinity;
  if (hasTotal && start >= total) {
    return { invalid: true, total: total };
  }
  const end = Math.min(asked, start + CHUNK - 1, hasTotal ? total - 1 : Infinity);
  return { range: "bytes=" + start + "-" + end, start: start, end: end };
}

module.exports = { CHUNK, buildRange };
