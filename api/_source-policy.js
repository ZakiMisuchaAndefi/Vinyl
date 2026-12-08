// SPDX-License-Identifier: GPL-3.0-or-later
/* ==========================================================================
   _source-policy.js — kebijakan sumber audio.

   Keputusan pemilik (8 Desember 2026): web memakai pemutar resmi YouTube
   (iframe) sebagai default. Ekstraksi stream lewat proxy sendiri atau instance
   Invidious hanya diizinkan bila pemilik menyalakannya secara eksplisit lewat
   environment `VINYL_ALLOW_UNVERIFIED_STREAMING=true`.

   Desktop dan server lokal tetap memakai proxy audio sendiri karena pengguna
   menjalankan server di perangkatnya; tanggung jawab penggunaan ada pada
   pengguna. Kebijakan ini tidak mengubah cara pencarian metadata.

   Semua fungsi membaca environment saat dipanggil supaya test bisa mengatur
   nilai tanpa memuat ulang modul.
   ========================================================================== */

const TRUE_VALUES = new Set(["1", "true", "yes", "on"]);

function flagEnabled() {
  return TRUE_VALUES.has(
    String(process.env.VINYL_ALLOW_UNVERIFIED_STREAMING || "").trim().toLowerCase()
  );
}

function isServerless() {
  return process.env.VERCEL === "1";
}

// Di serverless (web), ekstraksi stream ditolak kecuali flag dinyalakan.
function allowUnverifiedStreaming() {
  return !isServerless() || flagEnabled();
}

function canUseStreamEndpoint() {
  return allowUnverifiedStreaming();
}

function canDownload() {
  return allowUnverifiedStreaming();
}

function policyName() {
  return allowUnverifiedStreaming() ? "unverified-allowed" : "official-only";
}

// Mesin audio yang benar-benar boleh dipakai klien. `iframe` selalu tersedia
// karena itu pemutar resmi. Proxy dan Invidious mengikuti kebijakan sumber.
function engines() {
  const allowed = allowUnverifiedStreaming();
  return {
    iframe: true,
    invidious: allowed,
    proxy: allowed
  };
}

module.exports = {
  flagEnabled,
  isServerless,
  allowUnverifiedStreaming,
  canUseStreamEndpoint,
  canDownload,
  policyName,
  engines
};
