// SPDX-License-Identifier: GPL-3.0-or-later
/* ==========================================================================
   module-package.js — validasi daftar isi paket modul (Phase 2).

   Modul ini memeriksa daftar berkas hasil pembacaan arsip SEBELUM arsip
   diekstrak atau kode modul dijalankan. Yang diperiksa:
   - path relatif yang aman (tanpa `..`, path absolut, backslash, atau NUL);
   - duplikat dan benturan nama yang hanya beda huruf besar/kecil;
   - batas jumlah berkas, ukuran per berkas, total ukuran, dan rasio kompresi;
   - keberadaan entry point manifest di dalam daftar berkas;
   - manifest yang valid lewat `AM.ModuleManifest`.

   Tidak membaca ZIP, tidak menyentuh filesystem, dan tidak mengekstrak apa pun.
   Pembaca arsip tetap bertanggung jawab menyediakan daftar yang jujur; validator
   ini menolak daftar yang tidak masuk akal dan menjadi lapisan kedua sebelum
   ekstraksi.
   ========================================================================== */

(function (AM) {
  "use strict";

  const LIMITS = Object.freeze({
    maxFiles: 2000,
    maxTotalBytes: 50 * 1024 * 1024,
    maxFileBytes: 10 * 1024 * 1024,
    maxCompressionRatio: 200,
    maxPathLength: 200,
    maxDepth: 12
  });

  const KIND_FILE = "file";
  const KIND_DIRECTORY = "directory";
  const KIND_SYMLINK = "symlink";

  function isPlainObject(value) {
    return !!value && typeof value === "object" && !Array.isArray(value);
  }

  function text(value) {
    return String(value == null ? "" : value).trim();
  }

  function limitOptions(overrides) {
    const out = Object.assign({}, LIMITS);
    if (!isPlainObject(overrides)) return out;
    Object.keys(LIMITS).forEach(function (key) {
      const value = overrides[key];
      if (typeof value === "number" && isFinite(value) && value >= 0) {
        out[key] = Math.floor(value);
      }
    });
    return out;
  }

  // Path paket selalu memakai `/`. Segmen kosong, `.`, `..`, backslash, NUL,
  // titik dua (drive Windows/ADS), dan karakter kontrol ditolak.
  function safePath(value, limits) {
    const raw = String(value == null ? "" : value);
    if (!raw) return { ok: false, reason: "path kosong" };
    if (raw.length > limits.maxPathLength) {
      return { ok: false, reason: "path terlalu panjang" };
    }
    if (raw.indexOf("\\") >= 0) return { ok: false, reason: "path memakai backslash" };
    if (raw.indexOf("\0") >= 0) return { ok: false, reason: "path memuat NUL" };
    if (raw.indexOf(":") >= 0) return { ok: false, reason: "path memuat titik dua" };
    if (/[\u0000-\u001f\u007f]/.test(raw)) {
      return { ok: false, reason: "path memuat karakter kontrol" };
    }
    if (raw.charAt(0) === "/") return { ok: false, reason: "path absolut" };
    if (/^[A-Za-z]:/.test(raw)) return { ok: false, reason: "path absolut" };

    const isDirectory = raw.charAt(raw.length - 1) === "/";
    const body = isDirectory ? raw.slice(0, -1) : raw;
    const segments = body.split("/");
    if (segments.some(function (segment) {
      return !segment || segment === "." || segment === "..";
    })) {
      return { ok: false, reason: "segmen path tidak aman" };
    }
    if (segments.some(function (segment) {
      return /[. ]$/.test(segment);
    })) {
      return { ok: false, reason: "segmen diakhiri titik atau spasi" };
    }
    const reserved = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i;
    if (segments.some(function (segment) {
      return reserved.test(segment);
    })) {
      return { ok: false, reason: "nama berkas dicadangkan Windows" };
    }
    if (segments.length > limits.maxDepth) {
      return { ok: false, reason: "path terlalu dalam" };
    }
    if (!/^[A-Za-z0-9._@+() /-]+$/.test(body)) {
      return { ok: false, reason: "path memuat karakter asing" };
    }
    return { ok: true, path: body, directory: isDirectory };
  }

  function normalizePath(value) {
    const raw = String(value == null ? "" : value);
    return typeof raw.normalize === "function" ? raw.normalize("NFC") : raw;
  }

  function normalizeEntry(entry) {
    if (!isPlainObject(entry)) return null;
    const path = String(entry.path == null ? "" : entry.path);
    const kind = text(entry.kind || entry.type || KIND_FILE).toLowerCase();
    const size = entry.size == null ? 0 : Number(entry.size);
    const compressedSize =
      entry.compressedSize == null ? null : Number(entry.compressedSize);
    return {
      path: path,
      kind: kind,
      size: size,
      compressedSize: compressedSize,
      link: entry.link == null ? "" : String(entry.link)
    };
  }

  function validatePackage(input) {
    const errors = [];
    const add = function (field, message) {
      errors.push({ field: field, message: message });
    };

    if (!isPlainObject(input)) {
      add("", "Paket wajib berupa objek.");
      return { valid: false, errors: errors, package: null };
    }

    const limits = limitOptions(input.limits);
    const rawFiles = input.files;
    if (!Array.isArray(rawFiles) || !rawFiles.length) {
      add("files", "Daftar berkas paket wajib berisi minimal satu berkas.");
      return { valid: false, errors: errors, package: null };
    }
    if (rawFiles.length > limits.maxFiles) {
      add("files", "Jumlah berkas melebihi batas " + limits.maxFiles + ".");
    }

    const files = [];
    const exact = new Set();
    const folded = new Map();
    let totalBytes = 0;
    let fileCount = 0;
    let directoryCount = 0;

    rawFiles.forEach(function (raw, index) {
      const field = "files[" + index + "]";
      const entry = normalizeEntry(raw);
      if (!entry) {
        add(field, "Entri paket wajib berupa objek.");
        return;
      }
      if (entry.kind === KIND_SYMLINK || entry.link) {
        add(field + ".link", "Symlink dan hardlink tidak diizinkan.");
        return;
      }
      if (entry.kind !== KIND_FILE && entry.kind !== KIND_DIRECTORY) {
        add(field + ".kind", "Jenis entri tidak didukung: " + entry.kind + ".");
        return;
      }

      const safe = safePath(entry.path, limits);
      if (!safe.ok) {
        add(field + ".path", "Path tidak aman: " + (safe.reason || "tidak valid") + ".");
        return;
      }
      const path = safe.path;
      const isDirectory = entry.kind === KIND_DIRECTORY || safe.directory;
      if (isDirectory && entry.size !== 0) {
        add(field + ".size", "Direktori tidak boleh menyimpan ukuran berkas.");
        return;
      }

      const key = normalizePath(path);
      if (exact.has(key)) {
        add(field + ".path", "Path ganda: " + path + ".");
        return;
      }
      const foldedKey = key.toLowerCase();
      if (folded.has(foldedKey)) {
        add(field + ".path", "Nama bentrok tanpa membedakan huruf besar/kecil: " + path + ".");
        return;
      }
      exact.add(key);
      folded.set(foldedKey, path);

      if (isDirectory) {
        directoryCount += 1;
        files.push({ path: path, kind: KIND_DIRECTORY, size: 0 });
        return;
      }

      if (!isFinite(entry.size) || entry.size < 0 || Math.floor(entry.size) !== entry.size) {
        add(field + ".size", "Ukuran berkas harus bilangan bulat tidak negatif.");
        return;
      }
      if (entry.size > limits.maxFileBytes) {
        add(field + ".size", "Berkas melebihi batas " + limits.maxFileBytes + " byte.");
        return;
      }
      if (entry.compressedSize != null) {
        if (
          !isFinite(entry.compressedSize) ||
          entry.compressedSize < 0 ||
          Math.floor(entry.compressedSize) !== entry.compressedSize
        ) {
          add(field + ".compressedSize", "Ukuran terkompresi harus bilangan bulat tidak negatif.");
          return;
        }
        if (entry.compressedSize === 0 && entry.size > 0) {
          add(field + ".compressedSize", "Rasio kompresi tidak masuk akal.");
          return;
        }
        if (entry.compressedSize > 0 && entry.size / entry.compressedSize > limits.maxCompressionRatio) {
          add(field + ".size", "Rasio kompresi melebihi batas " + limits.maxCompressionRatio + ".");
          return;
        }
      }

      totalBytes += entry.size;
      fileCount += 1;
      files.push({
        path: path,
        kind: KIND_FILE,
        size: Math.floor(entry.size),
        compressedSize:
          entry.compressedSize == null ? null : Math.floor(entry.compressedSize)
      });
    });

    if (totalBytes > limits.maxTotalBytes) {
      add("files", "Total ukuran paket melebihi batas " + limits.maxTotalBytes + " byte.");
    }

    const manifestApi = AM.ModuleManifest;
    let manifest = null;
    if (!manifestApi || typeof manifestApi.validateManifest !== "function") {
      add("manifest", "Validator manifest tidak tersedia.");
    } else {
      const result = manifestApi.validateManifest(input.manifest);
      if (!result.valid) {
        add("manifest", "Manifest tidak valid.");
        result.errors.forEach(function (error) {
          add("manifest." + (error.field || ""), error.message);
        });
      } else {
        manifest = result.manifest;
      }
    }

    if (manifest) {
      const entryPath = normalizePath(manifest.entry);
      const found = files.some(function (file) {
        return file.kind === KIND_FILE && normalizePath(file.path) === entryPath;
      });
      if (!found) {
        add("manifest.entry", "Entry point tidak ada di dalam paket: " + manifest.entry + ".");
      }
      if (manifest.checksum == null) {
        add("manifest.checksum", "Paket manual wajib menyertakan checksum sha256 atau sha512.");
      }
    }

    if (errors.length) {
      return { valid: false, errors: errors, package: null };
    }

    return {
      valid: true,
      errors: [],
      package: {
        manifest: manifest,
        files: files,
        fileCount: fileCount,
        directoryCount: directoryCount,
        totalBytes: totalBytes,
        entry: manifest.entry
      }
    };
  }

  AM.ModulePackage = {
    LIMITS: LIMITS,
    KIND_FILE: KIND_FILE,
    KIND_DIRECTORY: KIND_DIRECTORY,
    KIND_SYMLINK: KIND_SYMLINK,
    safePath: function (value) {
      return safePath(value, LIMITS);
    },
    validatePackage: validatePackage
  };
})(window.AM = window.AM || {});
