// SPDX-License-Identifier: GPL-3.0-or-later
/* ==========================================================================
   diagnostics.js — log lokal untuk mendiagnosis crash.

   Ditulis ke `userData/logs/vinyl.log` (Windows: %APPDATA%\vinyl\logs).
   Hanya mencatat kejadian penting (mulai aplikasi, proses renderer/child
   berhenti tak normal, unhandled rejection). Tidak ada data yang dikirim ke
   jaringan dan tidak mengubah perilaku pemutaran.

   Berkas dibatasi ~512 KB; saat penuh, berkas lama dipindah ke `vinyl.log.1`
   (satu arsip) lalu log baru dimulai.
   ========================================================================== */

"use strict";

const fs = require("fs");
const path = require("path");

const MAX_BYTES = 512 * 1024;
let installed = false;

function formatLine(level, message, detail, date) {
  const stamp = (date instanceof Date ? date : new Date()).toISOString();
  let extra = "";
  if (detail !== undefined && detail !== null) {
    let text;
    try {
      text = typeof detail === "string" ? detail : JSON.stringify(detail);
    } catch (error) {
      // Detail melingkar atau tidak bisa diserialisasi: tetap catat bentuk teks.
      text = String(detail);
    }
    if (text) extra = " " + text;
  }
  return (
    "[" +
    stamp +
    "] " +
    String(level || "info").toUpperCase() +
    " " +
    String(message || "") +
    extra
  );
}

function serializeError(value) {
  if (value instanceof Error) {
    return { name: value.name, message: value.message, stack: value.stack };
  }
  if (value && typeof value === "object") {
    try {
      return JSON.parse(JSON.stringify(value));
    } catch (error) {
      return String(value);
    }
  }
  return String(value);
}

// Menambahkan satu baris; rotasi dilakukan sebelum menulis bila berkas sudah
// melewati batas. Gagal menulis log tidak boleh mengganggu aplikasi.
function appendLine(file, line) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    try {
      const stat = fs.statSync(file);
      if (stat.size >= MAX_BYTES) {
        fs.rmSync(file + ".1", { force: true });
        fs.renameSync(file, file + ".1");
      }
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    fs.appendFileSync(file, String(line) + "\n");
    return true;
  } catch (error) {
    return false;
  }
}

function install(app) {
  if (installed) return null;
  installed = true;

  const dir = path.join(app.getPath("userData"), "logs");
  const file = path.join(dir, "vinyl.log");

  function log(level, message, detail) {
    return appendLine(file, formatLine(level, message, detail));
  }

  log("info", "aplikasi dimulai", {
    version: app.getVersion(),
    platform: process.platform,
    arch: process.arch,
    electron: process.versions.electron
  });

  process.on("unhandledRejection", function (reason) {
    log("error", "unhandledRejection", serializeError(reason));
  });

  app.on("render-process-gone", function (event, contents, details) {
    log("error", "render-process-gone", {
      reason: details && details.reason,
      exitCode: details && details.exitCode,
      url: contents && typeof contents.getURL === "function" ? contents.getURL() : ""
    });
  });

  app.on("child-process-gone", function (event, details) {
    log("error", "child-process-gone", {
      type: details && details.type,
      reason: details && details.reason,
      exitCode: details && details.exitCode
    });
  });

  return { dir: dir, file: file, log: log };
}

module.exports = {
  MAX_BYTES,
  formatLine,
  serializeError,
  appendLine,
  install
};
