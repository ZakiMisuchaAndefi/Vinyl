// SPDX-License-Identifier: GPL-3.0-or-later
/* ==========================================================================
   dev-server.js — server pengembangan lokal.

   Menyalakan server yang sama dengan aplikasi desktop (`electron/server.js`)
   sehingga rute `/api/*`, whitelist berkas statis, validasi Host, dan header
   keamanan identik dengan build. Dulu `server.ps1` menduplikasi seluruh
   logika resolver dan bisa berbeda perilaku dari `api/*`; sekarang keduanya
   memakai satu sumber.

   Pakai:
     node scripts/dev-server.js            (port 4173, root repo)
     node scripts/dev-server.js --port 5000
     node scripts/dev-server.js --root "E:\\Web Streaming"
   ========================================================================== */

"use strict";

const path = require("node:path");
const { startServer } = require("../electron/server");

function argValue(name, fallback) {
  const args = process.argv.slice(2);
  const index = args.indexOf(name);
  if (index !== -1 && args[index + 1]) return args[index + 1];
  const prefixed = args.find(function (item) {
    return item.startsWith(name + "=");
  });
  if (prefixed) return prefixed.slice(name.length + 1);
  return fallback;
}

const port = Number(argValue("--port", "4173")) || 4173;
const root = path.resolve(argValue("--root", path.join(__dirname, "..")));

startServer({ port: port, root: root })
  .then(function (info) {
    console.log("[vinyl] server dev berjalan di " + info.url);
    console.log("[vinyl] tekan Ctrl+C untuk berhenti.");
  })
  .catch(function (error) {
    if (error && error.code === "EADDRINUSE") {
      console.error(
        "[vinyl] port " + port + " sudah dipakai. Pilih port lain dengan -Port."
      );
    } else {
      console.error("[vinyl] gagal menyalakan server:", error);
    }
    process.exitCode = 1;
  });
