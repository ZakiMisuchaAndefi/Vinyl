// SPDX-License-Identifier: GPL-3.0-or-later
/* ==========================================================================
   check-size.js — penjaga ukuran build Windows.

   Budget awal (lihat docs/audit/00-audit.md bagian 7):
   - installer NSIS  : maksimal 130 MiB
   - folder unpacked : maksimal 380 MiB

   Jalankan setelah `npm run dist` atau `npm run release`.
   ========================================================================== */

"use strict";

const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const DIST = path.join(ROOT, "dist");
const MIB = 1024 * 1024;
const BUDGETS = {
  installer: 130,
  unpacked: 380
};

function fail(message) {
  console.error("[ukuran] " + message);
  process.exitCode = 1;
}

function directorySize(directory) {
  let total = 0;
  const entries = fs.readdirSync(directory, { withFileTypes: true });

  entries.forEach((entry) => {
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      total += directorySize(target);
      return;
    }
    if (!entry.isFile()) return;
    total += fs.statSync(target).size;
  });

  return total;
}

function findInstaller() {
  const version = require(path.join(ROOT, "package.json")).version;
  const expected = path.join(DIST, "Vinyl-Setup-" + version + ".exe");
  if (fs.existsSync(expected)) return expected;

  // Fallback untuk build lokal dengan nama versi lain: pilih installer
  // terbaru supaya laporan tetap berguna.
  const candidates = fs
    .readdirSync(DIST)
    .filter((name) => /^Vinyl-Setup-.*\.exe$/i.test(name))
    .map((name) => path.join(DIST, name))
    .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);

  return candidates[0] || null;
}

function formatMiB(bytes) {
  return (bytes / MIB).toFixed(2) + " MiB";
}

function check(label, bytes, budget) {
  const value = bytes / MIB;
  const status = value <= budget ? "lulus" : "MELEWATI BATAS";
  console.log(
    "[ukuran] " + label + ": " + formatMiB(bytes) + " / " + budget + " MiB (" + status + ")"
  );
  if (value > budget) {
    fail(label + " " + formatMiB(bytes) + " melewati budget " + budget + " MiB.");
  }
}

if (!fs.existsSync(DIST)) {
  fail("folder dist/ tidak ditemukan. Jalankan build lebih dulu.");
  process.exit();
}

const installer = findInstaller();
if (!installer) {
  fail("installer Vinyl-Setup-*.exe tidak ditemukan di dist/.");
} else {
  check("installer", fs.statSync(installer).size, BUDGETS.installer);
}

const unpacked = path.join(DIST, "win-unpacked");
if (!fs.existsSync(unpacked)) {
  fail("folder dist/win-unpacked tidak ditemukan.");
} else {
  check("win-unpacked", directorySize(unpacked), BUDGETS.unpacked);
}

if (process.exitCode) {
  console.error("[ukuran] build melewati budget. Periksa aset atau locale yang ikut dikemas.");
} else {
  console.log("[ukuran] semua budget terpenuhi.");
}
