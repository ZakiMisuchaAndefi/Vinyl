// SPDX-License-Identifier: GPL-3.0-or-later
/* ==========================================================================
   module-page.js — halaman pengelolaan modul komunitas (Phase 3).

   Halaman ini menyatukan lapisan yang sudah ada:

   - `AM.ModuleRegistry`  : daftar modul, grant, dan record lifecycle;
   - `AM.ModulePrompt`    : persetujuan izin;
   - `AM.ModuleRuntimeManager` : pemilik runtime sandbox satu sesi;
   - `AM.ModuleInstaller` : rencana pemasangan paket;
   - `AM.ModulePackage`   : validasi isi paket sebelum disimpan;
   - `AM.ModuleArchive`   : pembaca ZIP dan GitHub tanpa dependency.

   Pemasangan menerima folder lokal, berkas ZIP, atau repositori GitHub publik.
   Semua sumber melewati validasi manifest, daftar berkas, dan izin yang sama
   sebelum record disimpan. Teks dari manifest di-escape sebelum masuk HTML.
   ========================================================================== */

(function (AM) {
  "use strict";

  const MAX_INSTALL_FILES = 200;
  const MAX_INSTALL_BYTES = 10 * 1024 * 1024;
  const MAX_ZIP_BYTES = 16 * 1024 * 1024;
  const MAX_SOURCE_CHARS = 5 * 1024 * 1024;

  function isPlainObject(value) {
    return !!value && typeof value === "object" && !Array.isArray(value);
  }

  function text(value) {
    return String(value == null ? "" : value).trim();
  }

  function esc(value) {
    const raw = String(value == null ? "" : value);
    if (AM.Utils && typeof AM.Utils.esc === "function") return AM.Utils.esc(raw);
    return raw
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatBytes(value) {
    const bytes = Number(value) || 0;
    if (bytes < 1024) return bytes + " B";
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KiB";
    return (bytes / (1024 * 1024)).toFixed(1) + " MiB";
  }

  function formatDate(value) {
    const time = Number(value) || 0;
    if (!time) return "";
    try {
      return new Date(time).toLocaleDateString("id-ID", {
        day: "numeric",
        month: "short",
        year: "numeric"
      });
    } catch (error) {
      return "";
    }
  }

  function formatTime(value) {
    const time = Number(value) || 0;
    if (!time) return "";
    try {
      return new Date(time).toLocaleTimeString("id-ID", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit"
      });
    } catch (error) {
      return "";
    }
  }

  // Label state lifecycle dipakai di riwayat. Teksnya sengaja bahasa Indonesia
  // dan tidak bergantung pada i18n agar riwayat diagnosis tetap terbaca.
  const STATE_LABELS = Object.freeze({
    discovered: "Ditemukan",
    validating: "Validasi",
    "permission-pending": "Menunggu izin",
    installed: "Terpasang",
    starting: "Memulai",
    ready: "Siap",
    failed: "Gagal",
    disabled: "Nonaktif",
    updating: "Memperbarui",
    uninstalled: "Dicopot",
    rejected: "Ditolak"
  });

  function stateLabel(state) {
    const key = text(state);
    return STATE_LABELS[key] || key || "Tidak dikenal";
  }

  function stateTone(state) {
    const key = text(state);
    if (key === "failed" || key === "rejected" || key === "uninstalled") return "error";
    if (key === "starting" || key === "validating" || key === "permission-pending") {
      return "pending";
    }
    if (key === "ready" || key === "updating") return "ready";
    return "idle";
  }

  function historyOf(record) {
    const history = record && Array.isArray(record.history) ? record.history : [];
    return history.filter(function (entry) {
      return isPlainObject(entry) && text(entry.state);
    });
  }

  function historyHTML(record) {
    const entries = historyOf(record);
    if (!entries.length) {
      return '<p class="module-detail__empty">Belum ada riwayat transisi.</p>';
    }
    // Tampilkan yang terbaru lebih dulu; sisanya cukup dihitung agar panel
    // tetap ringkas meski record menyimpan hingga 50 transisi.
    const visible = entries.slice(-8).reverse();
    const more = entries.length - visible.length;
    return (
      '<ol class="module-history" aria-label="Riwayat transisi modul">' +
      visible
        .map(function (entry) {
          const state = text(entry.state);
          const note = text(entry.note);
          return (
            '<li class="module-history__item">' +
            '<span class="module-history__time">' +
            esc(formatTime(entry.at)) +
            "</span>" +
            '<span class="module-history__state module-history__state--' +
            esc(stateTone(state)) +
            '">' +
            esc(stateLabel(state)) +
            "</span>" +
            '<span class="module-history__note">' +
            esc(note) +
            "</span>" +
            "</li>"
          );
        })
        .join("") +
      "</ol>" +
      (more > 0
        ? '<p class="module-detail__empty">' + esc(String(more)) + " transisi lebih lama tidak ditampilkan.</p>"
        : "")
    );
  }

  function packageText(module) {
    const manifest = (module && module.manifest) || {};
    const entry = text(manifest.entry);
    const size = Number(module && module.sourceSize);
    const parts = [];
    if (entry) parts.push(entry);
    if (isFinite(size) && size > 0) parts.push(formatBytes(size));
    return parts.length ? parts.join(" · ") : "Entry point tidak diketahui.";
  }

  const SIGNATURE_LABELS = Object.freeze({
    "ecdsa-p256-sha256": "ECDSA P-256",
    "rsa-pss-sha256": "RSA-PSS",
    ed25519: "Ed25519"
  });

  function signatureLabel(algorithm) {
    const key = text(algorithm);
    return SIGNATURE_LABELS[key] || key || "Tanda tangan";
  }

  function signatureInfo(module, trustApi) {
    const manifest = (module && module.manifest) || {};
    const signature = manifest.signature;
    if (!isPlainObject(signature)) {
      return {
        present: false,
        algorithmLabel: "",
        keyId: "",
        publisherId: "",
        trusted: false,
        pinned: false,
        mismatch: false
      };
    }
    const publisher = isPlainObject(manifest.publisher) ? manifest.publisher : {};
    const publisherId = text(publisher.id);
    const pin =
      trustApi && typeof trustApi.lookup === "function" ? trustApi.lookup(publisherId) : null;
    const pinned = !!pin;
    const trusted = pinned && pin.publicKey === signature.publicKey;
    return {
      present: true,
      algorithmLabel: signatureLabel(signature.algorithm),
      keyId: text(signature.keyId),
      publisherId: publisherId,
      publisherName: text(publisher.name) || publisherId,
      trusted: trusted,
      pinned: pinned,
      mismatch: pinned && !trusted
    };
  }

  function signatureText(info) {
    if (!info || info.present !== true) return "Tanpa tanda tangan (modul lama).";
    const parts = [info.algorithmLabel || "Tanda tangan"];
    if (info.keyId) parts.push("kunci " + info.keyId);
    if (info.trusted) parts.push("kunci dipercaya");
    else if (info.mismatch) parts.push("kunci berbeda dari pin");
    else parts.push("kunci belum dipercaya");
    return parts.join(" · ");
  }

  // Encoder UTF-8 kecil agar checksum tidak bergantung pada TextEncoder dan
  // tetap sama di peramban maupun lingkungan uji.
  function utf8Bytes(value) {
    const raw = String(value == null ? "" : value);
    const bytes = [];
    for (let index = 0; index < raw.length; index += 1) {
      const code = raw.charCodeAt(index);
      if (code < 0x80) {
        bytes.push(code);
      } else if (code < 0x800) {
        bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
      } else if (code >= 0xd800 && code <= 0xdbff && index + 1 < raw.length) {
        const next = raw.charCodeAt(index + 1);
        if (next >= 0xdc00 && next <= 0xdfff) {
          const point = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
          bytes.push(
            0xf0 | (point >> 18),
            0x80 | ((point >> 12) & 0x3f),
            0x80 | ((point >> 6) & 0x3f),
            0x80 | (point & 0x3f)
          );
          index += 1;
        } else {
          bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
        }
      } else {
        bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
      }
    }
    return new Uint8Array(bytes);
  }

  // Registry hanya menyimpan satu berkas entry point. Impor relatif atau paket
  // akan gagal di sandbox, jadi ditolak lebih awal dengan pesan yang jelas.
  // Bundel (esbuild/rollup) menghasilkan kode tanpa impor dan tetap didukung.
  function stripComments(sourceText) {
    const source = String(sourceText == null ? "" : sourceText);
    let out = "";
    let quote = "";
    let index = 0;
    while (index < source.length) {
      const char = source.charAt(index);
      const next = source.charAt(index + 1);
      if (quote) {
        out += char;
        if (char === "\\") {
          index += 1;
          if (index < source.length) out += source.charAt(index);
        } else if (char === quote) {
          quote = "";
        }
        index += 1;
        continue;
      }
      if (char === "'" || char === '"' || char === "`") {
        quote = char;
        out += char;
        index += 1;
        continue;
      }
      if (char === "/" && next === "/") {
        while (index < source.length && source.charAt(index) !== "\n") index += 1;
        continue;
      }
      if (char === "/" && next === "*") {
        index += 2;
        while (
          index < source.length &&
          !(source.charAt(index) === "*" && source.charAt(index + 1) === "/")
        ) {
          index += 1;
        }
        index += 2;
        continue;
      }
      out += char;
      index += 1;
    }
    return out;
  }

  function externalImportOf(sourceText) {
    const source = stripComments(sourceText);
    const patterns = [
      /(?:^|[^\w$.])import\s+(?:[^;'"()]*?\s+from\s+)?["']([^"']+)["']/g,
      /(?:^|[^\w$.])export\s+(?:[^;'"()]*?\s+from\s+)["']([^"']+)["']/g,
      /(?:^|[^\w$.])import\s*\(\s*["']([^"']+)["']\s*\)/g
    ];
    for (let index = 0; index < patterns.length; index += 1) {
      const matcher = patterns[index];
      let match;
      while ((match = matcher.exec(source))) {
        const specifier = text(match[1]);
        if (!specifier || /^(?:data|blob):/i.test(specifier)) continue;
        return specifier;
      }
    }
    return "";
  }

  function cryptoObject() {
    if (typeof crypto !== "undefined" && crypto) return crypto;
    if (typeof window !== "undefined" && window && window.crypto) return window.crypto;
    return null;
  }

  // Checksum manifest adalah checksum byte entry point yang disimpan (UTF-8).
  // Bila WebCrypto tidak tersedia, verifikasi gagal tertutup, bukan dilewati.
  async function verifySourceChecksum(manifest, sourceText) {
    const checksum = manifest && manifest.checksum;
    if (!checksum) return { ok: true, skipped: true };
    const algorithm = text(checksum.algorithm).toLowerCase();
    const expected = text(checksum.value).toLowerCase();
    if (algorithm !== "sha256" && algorithm !== "sha512") {
      return { ok: false, error: "Algoritma checksum manifest tidak didukung." };
    }
    const object = cryptoObject();
    if (!object || !object.subtle || typeof object.subtle.digest !== "function") {
      return {
        ok: false,
        error: "Verifikasi checksum tidak tersedia di peramban ini. Modul tidak dipasang."
      };
    }
    let digest;
    try {
      digest = await object.subtle.digest(
        algorithm === "sha512" ? "SHA-512" : "SHA-256",
        utf8Bytes(sourceText)
      );
    } catch (error) {
      return { ok: false, error: "Checksum entry point gagal dihitung." };
    }
    const view = new Uint8Array(digest);
    let hex = "";
    for (let index = 0; index < view.length; index += 1) {
      hex += view[index].toString(16).padStart(2, "0");
    }
    if (hex !== expected) {
      return {
        ok: false,
        error:
          "Checksum entry point tidak cocok. Paket mungkin berubah atau manifest tidak sesuai."
      };
    }
    return { ok: true };
  }

  // Kesehatan di sini bukan tebakan: runtime yang aktif harus berada pada fase
  // `ready` (ping sandbox sudah dijawab). State `failed` selalu menang agar
  // error terakhir tetap terlihat meski runtime sudah dibersihkan.
  function healthOf(module, runtime) {
    const record = (module && module.record) || {};
    if (text(record.state) === "failed") {
      return {
        tone: "error",
        label: "Bermasalah",
        detail: text(record.error) || "Modul gagal dijalankan."
      };
    }
    if (runtime) {
      const phase = text(runtime.phase);
      if (phase === "ready") {
        return {
          tone: "ready",
          label: "Sehat",
          detail: "Runtime menjawab ping sandbox."
        };
      }
      if (phase === "starting") {
        return {
          tone: "pending",
          label: "Memulai",
          detail: "Menunggu ping sandbox."
        };
      }
      return {
        tone: "error",
        label: "Bermasalah",
        detail: "Runtime tidak berada pada fase siap."
      };
    }
    if (text(record.state) === "permission-pending") {
      return {
        tone: "pending",
        label: "Menunggu izin",
        detail: "Kesehatan diuji setelah izin lengkap."
      };
    }
    return {
      tone: "idle",
      label: "Tidak berjalan",
      detail: "Aktifkan modul untuk menguji kesehatan runtime."
    };
  }

  function storageInfo(moduleId, backend) {
    const api = AM.ModuleStorage;
    if (!api || typeof api.createStore !== "function" || !backend) return null;
    const store = api.createStore({ moduleId: moduleId, backend: backend });
    if (!store) return null;
    const keys = store.keys();
    return {
      keys: keys.length,
      usage: store.usage(),
      quota: store.quota
    };
  }

  function logsOf(moduleId) {
    const api = AM.ModuleLog;
    const logger =
      api && typeof api.peekLogger === "function" ? api.peekLogger(moduleId) : null;
    if (!logger) return { available: false, total: 0, entries: [] };
    return {
      available: true,
      total: logger.count(),
      entries: logger.recent(20)
    };
  }

  function logListHTML(logs) {
    if (!logs || !logs.available) {
      return '<p class="module-detail__empty">Belum ada log. Jalankan modul untuk mulai mencatat.</p>';
    }
    if (!logs.entries || !logs.entries.length) {
      return '<p class="module-detail__empty">Belum ada entri log pada sesi ini.</p>';
    }
    return (
      '<ol class="module-log" aria-label="Log modul">' +
      logs.entries
        .map(function (entry) {
          return (
            '<li class="module-log__item module-log__item--' +
            esc(entry.level) +
            '">' +
            '<span class="module-log__time">' +
            esc(formatTime(entry.at)) +
            "</span>" +
            '<span class="module-log__level">' +
            esc(entry.level) +
            "</span>" +
            '<span class="module-log__message">' +
            esc(entry.message) +
            "</span>" +
            "</li>"
          );
        })
        .join("") +
      "</ol>"
    );
  }

  function detailHTML(module, details) {
    const id = text(module && module.id);
    const data = details || {};
    const health = data.health || {
      tone: "idle",
      label: "Tidak diketahui",
      detail: "Aktifkan modul untuk menguji kesehatan runtime."
    };
    const storage = data.storage;
    const logs = data.logs || { available: false, total: 0, entries: [] };
    const signature = data.signature || signatureInfo(module, null);
    const storageText = storage
      ? storage.keys + " kunci · " + formatBytes(storage.usage) + " / " + formatBytes(storage.quota)
      : "Penyimpanan modul tidak tersedia.";
    return (
      '<section class="module-detail" data-module-detail="' +
      esc(id) +
      '" aria-label="Detail modul">' +
      '<div class="module-detail__grid">' +
      '<div class="module-detail__block">' +
      "<h3>Kesehatan</h3>" +
      '<p><span class="module-status module-status--' +
      esc(health.tone) +
      '">' +
      esc(health.label) +
      "</span></p>" +
      '<p class="module-detail__text">' +
      esc(health.detail) +
      "</p>" +
      "</div>" +
      '<div class="module-detail__block">' +
      "<h3>Penyimpanan</h3>" +
      '<p class="module-detail__text" data-module-storage>' +
      esc(storageText) +
      "</p>" +
      actionButton("Bersihkan data", "clear-storage", id, {
        disabled: !storage || !storage.keys
      }) +
      "</div>" +
      '<div class="module-detail__block">' +
      "<h3>Paket</h3>" +
      '<p class="module-detail__text" data-module-package>' +
      esc(packageText(module)) +
      "</p>" +
      '<p class="module-detail__text" data-module-signature>' +
      esc(signatureText(signature)) +
      "</p>" +
      (signature.pinned
        ? actionButton("Lupakan kunci", "forget-trust", id, {})
        : "") +
      "</div>" +
      "</div>" +
      '<div class="module-detail__block">' +
      '<div class="module-detail__head">' +
      "<h3>Riwayat</h3>" +
      '<span class="module-detail__count">' +
      esc(String(historyOf(module && module.record).length)) +
      " transisi</span>" +
      "</div>" +
      historyHTML(module && module.record) +
      "</div>" +
      '<div class="module-detail__block">' +
      '<div class="module-detail__head">' +
      "<h3>Log sesi</h3>" +
      actionButton("Bersihkan log", "clear-log", id, {
        disabled: !logs.available || !logs.total
      }) +
      "</div>" +
      logListHTML(logs) +
      "</div>" +
      '<div class="module-detail__actions">' +
      actionButton("Ekspor diagnosis", "export-diagnosis", id, {}) +
      "</div>" +
      '<p class="module-detail__note">Log dan data di atas hanya ada di perangkat ini. ' +
      "Tidak ada log yang diunggah. Ekspor diagnosis membuat berkas teks lokal " +
      "yang bisa kamu periksa sendiri.</p>" +
      "</section>"
    );
  }

  // --------------------------------------------------------------------------
  // Ekspor diagnosis
  //
  // Panel detail hanya bisa dibaca di layar. Saat pengguna melaporkan bug, ia
  // perlu berkas teks yang bisa diperiksa dan dikirim sendiri. Teks disusun di
  // sini sebagai fungsi murni agar bisa diuji tanpa DOM; penulisan berkas
  // diserahkan ke `defaultSaveFile` atau fungsi yang disuntikkan.
  // --------------------------------------------------------------------------

  const MAX_DIAGNOSIS_CHARS = 128 * 1024;

  function lineSafe(value) {
    return String(value == null ? "" : value)
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  // Pesan log bisa memuat beberapa baris (mis. stack trace). Baris baru
  // dipertahankan, karakter kontrol lain dibuang, dan indentasi diterapkan
  // hanya pada baris lanjutan oleh pemanggil.
  function blockSafe(value) {
    return String(value == null ? "" : value)
      .replace(/\r\n?/g, "\n")
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ")
      .replace(/[ \t]+$/gm, "");
  }

  function padRight(value, size) {
    let out = String(value == null ? "" : value);
    while (out.length < size) out += " ";
    return out;
  }

  function stampOf(value) {
    const time = Number(value) || 0;
    if (!time) return "-";
    try {
      return new Date(time).toLocaleString("id-ID", {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit"
      });
    } catch (error) {
      return new Date(time).toISOString();
    }
  }

  function twoDigit(value) {
    return value < 10 ? "0" + value : String(value);
  }

  function diagnosisFilename(module, now) {
    const id =
      text(module && module.id)
        .toLowerCase()
        .replace(/[^a-z0-9._-]+/g, "-")
        .replace(/^-+|-+$/g, "") || "modul";
    const date = new Date(Number(now) || Date.now());
    const stamp =
      date.getFullYear() +
      twoDigit(date.getMonth() + 1) +
      twoDigit(date.getDate()) +
      "-" +
      twoDigit(date.getHours()) +
      twoDigit(date.getMinutes()) +
      twoDigit(date.getSeconds());
    return "vinyl-diagnosis-" + id + "-" + stamp + ".txt";
  }

  function diagnosisText(module, details, now) {
    const data = details || {};
    const manifest = (module && module.manifest) || {};
    const record = (module && module.record) || {};
    const publisher = isPlainObject(manifest.publisher) ? manifest.publisher : {};
    const health = data.health || {
      tone: "idle",
      label: "Tidak diketahui",
      detail: ""
    };
    const status = data.status || statusOf(record, data.active === true);
    const signature = data.signature || signatureInfo(module, data.trust || null);
    const storage = data.storage;
    const logs = data.logs || { available: false, total: 0, entries: [] };
    const size = Number(module && module.sourceSize);
    const lines = [];

    lines.push("Vinyl — Diagnosis Modul");
    lines.push("Dibuat     : " + stampOf(now || Date.now()));
    lines.push("");
    lines.push("Modul      : " + (lineSafe(manifest.id || (module && module.id)) || "-"));
    lines.push("Nama       : " + (lineSafe(manifest.name) || "-"));
    lines.push("Versi      : " + (lineSafe(manifest.version) || "-"));
    lines.push(
      "Publisher  : " +
        (lineSafe(publisher.name) || "-") +
        " (" +
        (lineSafe(publisher.id) || "-") +
        ")"
    );
    lines.push(
      "Platform   : " +
        (Array.isArray(manifest.platforms) && manifest.platforms.length
          ? manifest.platforms.map(lineSafe).join(", ")
          : "-")
    );
    lines.push(
      "Izin       : " +
        (permissionNames(module)
          .map(function (entry) {
            return entry.name;
          })
          .join(", ") || "-")
    );
    lines.push("Entry      : " + (lineSafe(manifest.entry) || "-"));
    lines.push("Ukuran     : " + (isFinite(size) && size > 0 ? formatBytes(size) : "-"));
    lines.push(
      "Status     : " +
        lineSafe(status.label) +
        (lineSafe(status.detail) ? " — " + lineSafe(status.detail) : "")
    );
    lines.push(
      "Kesehatan  : " +
        lineSafe(health.label) +
        (lineSafe(health.detail) ? " — " + lineSafe(health.detail) : "")
    );
    lines.push(
      "Penyimpanan: " +
        (storage
          ? storage.keys + " kunci · " + formatBytes(storage.usage) + " / " + formatBytes(storage.quota)
          : "tidak tersedia")
    );
    lines.push("Tanda tangan: " + signatureText(signature));

    const history = historyOf(record);
    lines.push("");
    lines.push("Riwayat (" + history.length + " transisi, 50 terakhir):");
    if (!history.length) {
      lines.push("  (belum ada)");
    } else {
      history.slice(-50).forEach(function (entry) {
        const note = lineSafe(entry.note);
        lines.push(
          "  " +
            stampOf(entry.at) +
            "  " +
            stateLabel(entry.state) +
            (note ? " — " + note : "")
        );
      });
    }

    lines.push("");
    lines.push(
      "Log sesi (" +
        (logs.available ? logs.total : 0) +
        " entri tersimpan, 20 terakhir):"
    );
    if (!logs.available) {
      lines.push("  (log tidak tersedia)");
    } else if (!logs.entries.length) {
      lines.push("  (belum ada entri)");
    } else {
      logs.entries.forEach(function (entry) {
        const message = blockSafe(entry.message).split("\n").join("\n      ");
        lines.push(
          "  " + stampOf(entry.at) + "  " + padRight(lineSafe(entry.level), 5) + "  " + message
        );
      });
    }

    lines.push("");
    lines.push("Catatan: berkas ini dibuat di perangkat ini dan tidak diunggah.");
    lines.push("Isinya bisa memuat judul trek atau URL dari log; periksa sebelum dibagikan.");

    let output = lines.join("\n") + "\n";
    if (output.length > MAX_DIAGNOSIS_CHARS) {
      output = output.slice(0, MAX_DIAGNOSIS_CHARS) + "\n... (dipotong)\n";
    }
    return output;
  }

  // Blob + anchor adalah cara paling luas didukung untuk mengunduh berkas dari
  // halaman tanpa server. Kegagalan apa pun dikembalikan sebagai `false` agar
  // pemanggil bisa memberi pesan, bukan melempar error ke event handler.
  function defaultSaveFile(name, content) {
    if (
      typeof document === "undefined" ||
      typeof Blob === "undefined" ||
      typeof URL === "undefined" ||
      typeof URL.createObjectURL !== "function"
    ) {
      return false;
    }
    try {
      const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = name;
      anchor.rel = "noopener";
      anchor.style.display = "none";
      (document.body || document.documentElement).appendChild(anchor);
      anchor.click();
      if (typeof anchor.remove === "function") anchor.remove();
      else if (anchor.parentNode) anchor.parentNode.removeChild(anchor);
      if (typeof setTimeout === "function") {
        setTimeout(function () {
          URL.revokeObjectURL(url);
        }, 1000);
      } else {
        URL.revokeObjectURL(url);
      }
      return true;
    } catch (error) {
      return false;
    }
  }

  function statusOf(record, active) {
    const state = text(record && record.state);
    if (active) {
      return { tone: "ready", label: "Aktif", detail: "Berjalan di sandbox." };
    }
    if (state === "permission-pending") {
      return {
        tone: "pending",
        label: "Menunggu izin",
        detail: "Setujui izin agar modul bisa diaktifkan."
      };
    }
    if (state === "failed") {
      return {
        tone: "error",
        label: "Gagal",
        detail: text(record && record.error) || "Modul gagal dijalankan."
      };
    }
    if (state === "disabled") {
      return { tone: "idle", label: "Nonaktif", detail: "Modul tidak sedang berjalan." };
    }
    if (state === "ready") {
      return {
        tone: "idle",
        label: "Siap diaktifkan",
        detail: "Modul berhenti saat halaman dimuat ulang."
      };
    }
    if (state === "installed") {
      return { tone: "idle", label: "Terpasang", detail: "Belum dijalankan pada sesi ini." };
    }
    if (!state) {
      return { tone: "error", label: "Data rusak", detail: "Record modul tidak dikenal." };
    }
    return { tone: "idle", label: state, detail: "" };
  }

  function permissionNames(module) {
    const manifest = module && module.manifest;
    if (!manifest) return [];
    if (AM.ModulePrompt && typeof AM.ModulePrompt.describe === "function") {
      const described = AM.ModulePrompt.describe(manifest, module.grants);
      if (described) {
        return described.permissions.map(function (entry) {
          return { name: entry.name, label: entry.label, risk: entry.risk };
        });
      }
    }
    return (Array.isArray(manifest.permissions) ? manifest.permissions : []).map(function (entry) {
      return { name: text(entry.name), label: text(entry.name), risk: "medium" };
    });
  }

  function permissionChipsHTML(module) {
    const permissions = permissionNames(module);
    if (!permissions.length) {
      return '<p class="module-card__no-perm">Tanpa izin tambahan.</p>';
    }
    return (
      '<ul class="module-chips" aria-label="Izin modul">' +
      permissions
        .map(function (permission) {
          return (
            '<li class="module-chip module-chip--' +
            esc(permission.risk) +
            '">' +
            esc(permission.label) +
            "</li>"
          );
        })
        .join("") +
      "</ul>"
    );
  }

  function actionButton(label, action, moduleId, options) {
    const opts = options || {};
    return (
      '<button class="btn btn--small ' +
      (opts.primary ? "btn--primary" : "btn--secondary") +
      '" type="button" data-module-action="' +
      esc(action) +
      '" data-module-id="' +
      esc(moduleId) +
      '"' +
      (opts.disabled ? " disabled" : "") +
      "><span>" +
      esc(label) +
      "</span></button>"
    );
  }

  function autoStartButton(moduleId, enabled, busy) {
    return (
      '<button class="module-auto" type="button" data-module-action="autostart" data-module-id="' +
      esc(moduleId) +
      '" aria-pressed="' +
      (enabled ? "true" : "false") +
      '"' +
      (busy ? " disabled" : "") +
      ' title="Jalankan otomatis saat Vinyl dibuka">' +
      '<span class="module-auto__dot" aria-hidden="true"></span>' +
      "<span>Mulai otomatis</span>" +
      "</button>"
    );
  }

  function cardHTML(module, options) {
    const opts = options || {};
    const manifest = (module && module.manifest) || {};
    const publisher = isPlainObject(manifest.publisher) ? manifest.publisher : {};
    const status = statusOf(module && module.record, !!opts.active);
    const busy = !!opts.busy;
    const name = text(manifest.name) || text(manifest.id) || "Modul";
    const id = text(module && module.id) || text(manifest.id);
    const details = [];
    if (publisher.name) details.push(text(publisher.name));
    if (manifest.license) details.push(text(manifest.license));
    if (module && module.installedAt) {
      const when = formatDate(module.installedAt);
      if (when) details.push("dipasang " + when);
    }

    return (
      '<article class="module-card" data-module-card="' +
      esc(id) +
      '">' +
      '<div class="module-card__head">' +
      '<div class="module-card__title">' +
      "<h2 data-i18n-skip>" +
      esc(name) +
      (manifest.version ? ' <span class="module-card__version">v' + esc(manifest.version) + "</span>" : "") +
      "</h2>" +
      '<p class="module-card__meta" data-i18n-skip>' +
      esc(details.join(" · ")) +
      "</p>" +
      "</div>" +
      '<span class="module-status module-status--' +
      esc(status.tone) +
      '">' +
      esc(status.label) +
      "</span>" +
      "</div>" +
      (status.detail
        ? '<p class="module-card__detail">' + esc(status.detail) + "</p>"
        : "") +
      permissionChipsHTML(module) +
      '<div class="module-card__foot">' +
      '<span class="module-card__entry" data-i18n-skip>' +
      esc(manifest.entry || "") +
      "</span>" +
      '<div class="module-card__actions">' +
      autoStartButton(id, !!(module && module.autoStart), busy) +
      actionButton(opts.active ? "Nonaktifkan" : "Aktifkan", opts.active ? "disable" : "enable", id, {
        primary: !opts.active,
        disabled: busy
      }) +
      actionButton(opts.expanded ? "Tutup" : "Detail", "detail", id, {}) +
      actionButton("Izin", "permissions", id, { disabled: busy }) +
      actionButton("Hapus", "remove", id, { disabled: busy }) +
      "</div>" +
      "</div>" +
      (opts.details ? detailHTML(module, opts.details) : "") +
      "</article>"
    );
  }

  function emptyHTML() {
    return (
      '<div class="empty module-empty">' +
      '<span class="empty__icon" aria-hidden="true">' +
      '<svg class="icon"><use href="#i-grid"></use></svg>' +
      "</span>" +
      "<h2>Belum ada modul</h2>" +
      "<p>Pasang modul komunitas dari folder, berkas ZIP, atau repositori GitHub " +
      "publik yang berisi <code>manifest.json</code> dan entry point. Modul berjalan " +
      "di sandbox tanpa akses DOM, cookie, atau berkas selain yang kamu izinkan.</p>" +
      "</div>"
    );
  }

  function listHTML(state, options) {
    const opts = options || {};
    const modules = Array.isArray(state && state.modules) ? state.modules : [];
    const busy = opts.busy || new Set();
    let body = "";
    if (state && state.loading) {
      body = '<p class="module-loading">Memuat modul…</p>';
    } else if (state && state.error) {
      body =
        '<div class="module-alert module-alert--error" role="alert">' +
        esc(state.error) +
        "</div>";
    } else if (!modules.length) {
      body = emptyHTML();
    } else {
      body =
        '<div class="module-list">' +
        modules
          .map(function (module) {
            return cardHTML(module, {
              active: opts.activeIds ? opts.activeIds.has(module.id) : false,
              busy: busy.has(module.id),
              expanded: opts.expandedIds ? opts.expandedIds.has(module.id) : false,
              details: opts.details ? opts.details.get(module.id) : null
            });
          })
          .join("") +
        "</div>";
    }

    return (
      '<div class="module-panel">' +
      '<div class="module-toolbar">' +
      "<div>" +
      '<p class="module-toolbar__eyebrow eyebrow">Modul komunitas</p>' +
      '<h2 class="module-toolbar__title">Perluas Vinyl dengan hati-hati</h2>' +
      '<p class="module-toolbar__text">Modul berjalan di iframe terisolasi. ' +
      "Izin diberikan per modul dan bisa dicabut kapan saja. " +
      "Hingga 3 modul aktif dalam satu waktu.</p>" +
      "</div>" +
      '<div class="module-toolbar__actions">' +
      '<button class="btn btn--secondary btn--small" type="button" data-module-action="refresh">Muat ulang</button>' +
      '<button class="btn btn--secondary btn--small" type="button" data-module-action="install-zip">Pasang ZIP</button>' +
      '<button class="btn btn--secondary btn--small" type="button" data-module-action="install-github">Pasang GitHub</button>' +
      '<button class="btn btn--primary btn--small" type="button" data-module-action="install">Pasang folder</button>' +
      "</div>" +
      "</div>" +
      '<p class="module-alert" data-module-message role="status"' +
      (state && state.message ? "" : " hidden") +
      ">" +
      esc(state && state.message ? state.message : "") +
      "</p>" +
      body +
      (state && state.invalid
        ? '<p class="module-note">' + esc(String(state.invalid)) + " data modul rusak dilewati.</p>"
        : "") +
      '<p class="module-note">Folder, ZIP, dan GitHub memakai validasi manifest, ' +
      "isi paket, dan izin yang sama. Paket modul baru wajib bertanda tangan; " +
      "kunci penanda tangan yang belum dikenal harus kamu percayai saat pemasangan. " +
      "Entry point harus berupa satu berkas mandiri " +
      "(bundel); impor relatif atau paket ditolak saat pemasangan. GitHub hanya " +
      "untuk repositori publik tanpa token; batas permintaan GitHub tetap berlaku. " +
      "Modul tidak bisa membaca berkas lain di perangkatmu.</p>" +
      '<input type="file" data-module-install multiple webkitdirectory hidden>' +
      '<input type="file" data-module-zip accept=".zip,application/zip" hidden>' +
      "</div>"
    );
  }

  function readManifestFile(entries) {
    const list = Array.isArray(entries) ? entries : [];
    const candidates = list.filter(function (entry) {
      const path = text(entry && entry.path).toLowerCase();
      return path === "manifest.json" || path.endsWith("/manifest.json");
    });
    if (!candidates.length) {
      return { ok: false, error: "Folder tidak berisi manifest.json." };
    }
    candidates.sort(function (left, right) {
      return left.path.length - right.path.length;
    });
    return { ok: true, file: candidates[0] };
  }

  function rootOf(path) {
    const value = text(path);
    const index = value.lastIndexOf("/");
    return index >= 0 ? value.slice(0, index) : "";
  }

  function relativePath(path, root) {
    const value = text(path);
    if (!root) return value;
    const prefix = root + "/";
    return value.indexOf(prefix) === 0 ? value.slice(prefix.length) : value;
  }

  // Folder lokal dibungkus menjadi sumber paket yang bentuknya sama dengan
  // hasil `AM.ModuleArchive`, sehingga jalur validasi/pemasangan hanya satu.
  function folderSource(fileList) {
    const files = Array.prototype.slice.call(fileList || []);
    const byPath = new Map();
    const entries = files.map(function (file) {
      const path = text(file.webkitRelativePath || file.name).replace(/\\/g, "/");
      if (!byPath.has(path)) byPath.set(path, file);
      return { path: path, size: Number(file.size) || 0 };
    });
    const first = entries.length ? entries[0].path : "";
    const rootName = first.indexOf("/") > 0 ? first.split("/")[0] : "";
    return {
      files: entries,
      origin: {
        type: "folder",
        label: rootName ? "Folder · " + rootName : "Folder lokal"
      },
      readText: async function (path) {
        const file = byPath.get(text(path));
        if (!file) throw new Error("Berkas tidak ditemukan: " + text(path));
        return file.text();
      }
    };
  }

  function packagePreview(plan, files, origin) {
    const list = (Array.isArray(files) ? files : [])
      .filter(function (entry) {
        return entry.kind !== "directory";
      })
      .map(function (entry) {
        return entry.path;
      });
    const total = plan && plan.package ? Number(plan.package.totalBytes) || 0 : 0;
    return {
      origin: (origin && origin.label) || "Paket lokal",
      meta: list.length + " berkas · " + formatBytes(total),
      files: list.slice(0, 8),
      more: Math.max(0, list.length - 8)
    };
  }

  function create(options) {
    const opts = isPlainObject(options) ? options : {};
    const registry = opts.registry || (AM.ModuleRegistry && AM.ModuleRegistry.create());
    if (!registry) return null;
    const lifecycle = AM.ModuleLifecycle;
    const prompt = opts.prompt || AM.ModulePrompt;
    const runtimeFactory =
      opts.runtimeFactory ||
      (AM.ModuleRuntime && typeof AM.ModuleRuntime.create === "function"
        ? AM.ModuleRuntime.create
        : null);
    const backend =
      opts.backend !== undefined
        ? opts.backend
        : typeof window !== "undefined"
          ? window.localStorage
          : null;
    const signatureApi = opts.signatureApi || AM.ModuleSignature || null;
    const saveFile = typeof opts.saveFile === "function" ? opts.saveFile : defaultSaveFile;
    // Pin kunci disimpan di backend halaman. Bila backend tidak tersedia,
    // pemasangan baru gagal tertutup karena kepercayaan tidak bisa diingat.
    const trust =
      opts.trust !== undefined
        ? opts.trust
        : AM.ModuleTrust && typeof AM.ModuleTrust.create === "function"
          ? AM.ModuleTrust.create({ backend: backend })
          : null;
    const notify =
      typeof opts.toast === "function"
        ? opts.toast
        : AM.UI && typeof AM.UI.toast === "function"
          ? function (message, settings) {
              return AM.UI.toast(message, settings);
            }
          : function () {};
    const archive = opts.archive || AM.ModuleArchive || null;
    const managerFactory =
      AM.ModuleRuntimeManager && typeof AM.ModuleRuntimeManager.create === "function"
        ? AM.ModuleRuntimeManager.create
        : null;
    if (!managerFactory) return null;
    // Halaman memakai manager sesi yang sama dengan auto-start, kecuali
    // pemanggil menyuntikkan registry/runtime/manager khusus (mis. test).
    const useShared =
      !opts.manager &&
      opts.registry === undefined &&
      opts.runtimeFactory === undefined &&
      typeof AM.ModuleRuntimeManager.shared === "function";
    const manager = opts.manager
      ? opts.manager
      : useShared
        ? AM.ModuleRuntimeManager.shared({
            registry: registry,
            runtimeFactory: runtimeFactory,
            backend: backend,
            notify: notify,
            maxActive: opts.maxActive
          })
        : managerFactory({
            registry: registry,
            runtimeFactory: runtimeFactory,
            backend: backend,
            notify: notify,
            maxActive: opts.maxActive
          });
    if (!manager) return null;

    const state = { modules: [], invalid: 0, loading: true, error: "", message: "" };
    const busy = new Set();
    const expanded = new Set();
    let root = null;
    let unsubscribe = null;

    function activeIds() {
      return manager.activeIds();
    }

    function detailsFor(module) {
      const id = text(module && module.id);
      return {
        health: healthOf(module, manager.getRuntime(id)),
        storage: storageInfo(id, backend),
        logs: logsOf(id),
        signature: signatureInfo(module, trust)
      };
    }

    function detailsMap() {
      const map = new Map();
      if (!expanded.size) return map;
      expanded.forEach(function (id) {
        const module = state.modules.find(function (item) {
          return item.id === id;
        });
        if (!module) return;
        map.set(id, detailsFor(module));
      });
      return map;
    }

    function render() {
      if (!root) return;
      const focused = document.activeElement;
      const focusId =
        focused && root.contains(focused)
          ? focused.getAttribute("data-module-action") || ""
          : "";
      root.innerHTML = listHTML(state, {
        busy: busy,
        activeIds: activeIds(),
        expandedIds: expanded,
        details: detailsMap()
      });
      if (focusId) {
        const next = root.querySelector('[data-module-action="' + focusId + '"]');
        if (next && typeof next.focus === "function") next.focus();
      }
    }

    async function refresh() {
      const result = await registry.list();
      state.loading = false;
      if (!result || !result.ok) {
        state.error = (result && result.reason) || "Gagal memuat modul.";
        state.modules = [];
        render();
        return result;
      }
      state.modules = result.modules || [];
      state.invalid = Number(result.invalid) || 0;
      state.error = "";
      const ids = new Set(
        state.modules.map(function (module) {
          return module.id;
        })
      );
      expanded.forEach(function (id) {
        if (!ids.has(id)) expanded.delete(id);
      });
      render();
      return result;
    }

    function setMessage(message) {
      state.message = text(message);
      render();
    }

    function toggleDetail(id) {
      if (expanded.has(id)) expanded.delete(id);
      else expanded.add(id);
      render();
    }

    function clearLog(id) {
      const api = AM.ModuleLog;
      const logger =
        api && typeof api.peekLogger === "function" ? api.peekLogger(id) : null;
      if (logger && typeof logger.clear === "function") logger.clear();
      render();
    }

    async function clearStorage(id) {
      if (busy.has(id)) return;
      const module = await loadModule(id).catch(function () {
        return null;
      });
      if (!module) return;
      const name = module.manifest.name || id;
      let confirmed = true;
      if (typeof opts.confirm === "function") {
        confirmed = await opts.confirm(module);
      } else if (AM.UI && typeof AM.UI.confirm === "function") {
        confirmed = await AM.UI.confirm({
          title: "Bersihkan data modul?",
          message:
            "Data kecil milik " +
            name +
            " akan dihapus dari perangkat ini. Modul yang sedang aktif " +
            "bisa menulis data baru setelah ini.",
          confirmLabel: "Bersihkan data",
          danger: true
        });
      }
      if (!confirmed) return;

      busy.add(id);
      try {
        const info = storageInfo(id, backend);
        if (!info) throw new Error("Penyimpanan modul tidak tersedia.");
        if (!backend || !AM.ModuleStorage || typeof AM.ModuleStorage.createStore !== "function") {
          throw new Error("Penyimpanan modul tidak tersedia.");
        }
        const store = AM.ModuleStorage.createStore({ moduleId: id, backend: backend });
        if (!store || typeof store.clear !== "function") {
          throw new Error("Penyimpanan modul tidak tersedia.");
        }
        store.clear();
        notify("Data modul dibersihkan.", { icon: "check" });
      } catch (error) {
        notify((error && error.message) || "Gagal membersihkan data modul.", {
          type: "error"
        });
      } finally {
        busy.delete(id);
        await refresh();
      }
    }

    async function loadModule(id) {
      const result = await registry.get(id);
      if (!result || !result.ok) {
        throw new Error((result && result.reason) || "Modul tidak ditemukan.");
      }
      return result.module;
    }

    async function forgetTrust(id) {
      if (busy.has(id)) return;
      const module = await loadModule(id).catch(function () {
        return null;
      });
      if (!module) return;
      const publisher = isPlainObject(module.manifest && module.manifest.publisher)
        ? module.manifest.publisher
        : {};
      const publisherId = text(publisher.id);
      const publisherName = text(publisher.name) || publisherId;
      if (!publisherId) {
        notify("Publisher modul tidak dikenal.", { type: "error" });
        return;
      }
      if (!trust || typeof trust.forget !== "function") {
        notify("Penyimpanan kepercayaan modul tidak tersedia.", { type: "error" });
        return;
      }
      let confirmed = true;
      if (typeof opts.confirm === "function") {
        confirmed = await opts.confirm(module);
      } else if (AM.UI && typeof AM.UI.confirm === "function") {
        confirmed = await AM.UI.confirm({
          title: "Lupakan kunci penanda tangan?",
          message:
            "Kunci publik publisher " +
            publisherName +
            " akan dilupakan. Modul yang sudah terpasang tetap berjalan, tetapi " +
            "pemasangan berikutnya dari publisher ini akan meminta kepercayaan lagi. " +
            "Lakukan hanya jika rotasi kunci memang disengaja.",
          confirmLabel: "Lupakan kunci",
          danger: true
        });
      }
      if (!confirmed) return;

      busy.add(id);
      try {
        if (!trust.forget(publisherId)) {
          throw new Error("Gagal melupakan kunci penanda tangan.");
        }
        notify("Kunci penanda tangan dilupakan.", { icon: "check" });
      } catch (error) {
        notify((error && error.message) || "Gagal melupakan kunci penanda tangan.", {
          type: "error"
        });
      } finally {
        busy.delete(id);
        await refresh();
      }
    }

    // Ekspor tidak mengubah data apa pun. Bila penulisan berkas tidak tersedia
    // atau ditolak, pengguna mendapat pesan dan tidak ada state yang tersisa.
    async function exportDiagnosis(id) {
      if (busy.has(id)) return;
      busy.add(id);
      try {
        const module = await loadModule(id);
        const details = detailsFor(module);
        const active = activeIds();
        details.active = typeof active.has === "function" ? active.has(id) : false;
        const now = Date.now();
        const text = diagnosisText(module, details, now);
        const name = diagnosisFilename(module, now);
        if (!saveFile(name, text)) {
          throw new Error("Ekspor diagnosis tidak didukung di lingkungan ini.");
        }
        notify("Diagnosis modul diekspor.", { icon: "check" });
      } catch (error) {
        notify((error && error.message) || "Gagal mengekspor diagnosis.", {
          type: "error"
        });
      } finally {
        busy.delete(id);
      }
    }

    async function stopRuntime(id) {
      const result = await manager.stop(id);
      if (result && result.ok === false) {
        throw new Error(result.reason || result.message || "Gagal menonaktifkan modul.");
      }
      return result;
    }

    async function ensurePermissions(module) {
      const permissions = AM.ModulePermissions;
      if (!permissions) throw new Error("Evaluator permission tidak tersedia.");
      if (permissions.isComplete(module.manifest, module.grants)) return module;
      if (!prompt || typeof prompt.open !== "function") {
        throw new Error("Dialog izin tidak tersedia.");
      }
      const decision = await prompt.open({
        manifest: module.manifest,
        grants: module.grants
      });
      if (!decision || !decision.confirmed) return null;
      const saved = await registry.setGrants(module.id, decision.grants);
      if (!saved || !saved.ok) {
        throw new Error((saved && saved.reason) || "Gagal menyimpan izin modul.");
      }
      const fresh = await loadModule(module.id);
      if (!permissions.isComplete(fresh.manifest, fresh.grants)) {
        setMessage("Izin belum lengkap. Aktifkan lagi setelah menyetujui semua izin.");
        return null;
      }
      return fresh;
    }

    async function enable(id) {
      if (busy.has(id)) return;
      busy.add(id);
      setMessage("");
      try {
        let module = await loadModule(id);
        module = await ensurePermissions(module);
        if (!module) return;
        const started = await manager.start(module.id);
        if (!started || !started.ok) {
          throw new Error(
            (started && (started.reason || started.message)) || "Modul gagal dijalankan."
          );
        }
        setMessage(
          "Modul " + ((module.manifest.name || module.id) + " aktif.")
        );
      } catch (error) {
        notify((error && error.message) || "Modul gagal diaktifkan.", { type: "error" });
      } finally {
        busy.delete(id);
        await refresh();
      }
    }

    async function disable(id) {
      if (busy.has(id)) return;
      busy.add(id);
      setMessage("");
      try {
        const module = await loadModule(id);
        await stopRuntime(id);
        setMessage("Modul " + ((module.manifest.name || id) + " dinonaktifkan."));
        notify("Modul dinonaktifkan.", { icon: "check" });
      } catch (error) {
        notify((error && error.message) || "Gagal menonaktifkan modul.", { type: "error" });
      } finally {
        busy.delete(id);
        await refresh();
      }
    }

    async function toggleAutoStart(id) {
      if (busy.has(id)) return;
      busy.add(id);
      setMessage("");
      try {
        const module = await loadModule(id);
        const next = !(module.autoStart === true);
        const saved = await manager.setAutoStart(id, next);
        if (!saved || !saved.ok) {
          throw new Error((saved && (saved.reason || saved.message)) || "Gagal menyimpan preferensi modul.");
        }
        setMessage(
          next
            ? "Modul " + (module.manifest.name || id) + " akan berjalan otomatis saat Vinyl dibuka."
            : "Modul " + (module.manifest.name || id) + " tidak lagi berjalan otomatis."
        );
      } catch (error) {
        notify((error && error.message) || "Gagal mengubah preferensi modul.", { type: "error" });
      } finally {
        busy.delete(id);
        await refresh();
      }
    }

    async function editPermissions(id) {
      if (busy.has(id)) return;
      busy.add(id);
      try {
        const module = await loadModule(id);
        if (manager.isActive(id)) await stopRuntime(id);
        if (!prompt || typeof prompt.open !== "function") {
          throw new Error("Dialog izin tidak tersedia.");
        }
        const decision = await prompt.open({
          manifest: module.manifest,
          grants: module.grants
        });
        if (!decision || !decision.confirmed) return;
        const saved = await registry.setGrants(id, decision.grants);
        if (!saved || !saved.ok) {
          throw new Error((saved && saved.reason) || "Gagal menyimpan izin modul.");
        }
        notify("Izin modul diperbarui.", { icon: "check" });
      } catch (error) {
        notify((error && error.message) || "Gagal mengubah izin modul.", { type: "error" });
      } finally {
        busy.delete(id);
        await refresh();
      }
    }

    async function removeModule(id) {
      if (busy.has(id)) return;
      const module = await loadModule(id).catch(function () {
        return null;
      });
      if (!module) return;
      const UI = typeof opts.confirm === "function" ? null : AM.UI;
      const name = module.manifest.name || id;
      let confirmed = true;
      if (typeof opts.confirm === "function") {
        confirmed = await opts.confirm(module);
      } else if (UI && typeof UI.confirm === "function") {
        confirmed = await UI.confirm({
          title: "Hapus modul?",
          message:
            "Modul " +
            name +
            " akan dicopot dan data kecilnya di perangkat ini dihapus. Tindakan ini tidak bisa dibatalkan.",
          confirmLabel: "Hapus modul",
          danger: true
        });
      }
      if (!confirmed) return;

      busy.add(id);
      try {
        const latest = await loadModule(id).catch(function () {
          return module;
        });
        if (latest && manager.isActive(id)) {
          await manager.stop(id).catch(function () {});
        }
        const result = await registry.remove(id);
        if (!result || !result.ok) {
          throw new Error((result && result.reason) || "Gagal menghapus modul.");
        }
        if (AM.ModuleStorage && typeof AM.ModuleStorage.createStore === "function" && backend) {
          const store = AM.ModuleStorage.createStore({ moduleId: id, backend: backend });
          if (store && typeof store.clear === "function") store.clear();
        }
        notify("Modul dihapus.", { icon: "check" });
      } catch (error) {
        notify((error && error.message) || "Gagal menghapus modul.", { type: "error" });
      } finally {
        busy.delete(id);
        await refresh();
      }
    }

    function fail(message) {
      state.loading = false;
      state.error = "";
      state.message = text(message);
      render();
    }

    async function installFromSource(source) {
      state.message = "";
      const files = Array.isArray(source && source.files) ? source.files : [];
      if (!files.length) {
        fail("Paket tidak berisi berkas.");
        return;
      }
      const fileEntries = files.filter(function (entry) {
        return entry.kind !== "directory";
      });
      if (!fileEntries.length) {
        fail("Paket tidak berisi berkas.");
        return;
      }
      if (fileEntries.length > MAX_INSTALL_FILES) {
        fail("Terlalu banyak berkas (maksimum " + MAX_INSTALL_FILES + ").");
        return;
      }
      let total = 0;
      for (let index = 0; index < fileEntries.length; index += 1) {
        total += Number(fileEntries[index].size) || 0;
      }
      if (total > MAX_INSTALL_BYTES) {
        fail("Ukuran paket melebihi " + formatBytes(MAX_INSTALL_BYTES) + ".");
        return;
      }

      const found = readManifestFile(files);
      if (!found.ok) {
        fail(found.error);
        return;
      }
      let parsed;
      try {
        parsed = JSON.parse(await source.readText(found.file.path));
      } catch (error) {
        fail("manifest.json bukan JSON yang valid.");
        return;
      }
      const manifestApi = AM.ModuleManifest;
      const manifestResult = manifestApi && manifestApi.validateManifest(parsed);
      if (!manifestResult || !manifestResult.valid) {
        const first = manifestResult && manifestResult.errors && manifestResult.errors[0];
        fail("Manifest tidak valid: " + (first ? first.message : "periksa kembali manifest.json."));
        return;
      }
      const manifest = manifestResult.manifest;
      if (!AM.ModuleInstaller || !AM.ModulePackage) {
        fail("Lapisan pemasangan modul tidak tersedia.");
        return;
      }

      const rootPath = rootOf(found.file.path);
      const inRoot = files.filter(function (entry) {
        return entry.path === found.file.path || !rootPath || entry.path.indexOf(rootPath + "/") === 0;
      });
      const packageFiles = inRoot.map(function (entry) {
        return {
          path: relativePath(entry.path, rootPath),
          kind: entry.kind === "directory" ? "directory" : "file",
          size: entry.size,
          compressedSize: entry.compressedSize
        };
      });
      const entryPath = text(manifest.entry).replace(/^\.\//, "");
      const entryFile = inRoot.find(function (entry) {
        return (
          entry.kind !== "directory" &&
          relativePath(entry.path, rootPath) === entryPath
        );
      });
      if (!entryFile) {
        fail("Entry point tidak ada di paket: " + manifest.entry + ".");
        return;
      }
      let sourceText;
      try {
        sourceText = await source.readText(entryFile.path);
      } catch (error) {
        fail((error && error.message) || "Entry point tidak bisa dibaca.");
        return;
      }
      if (!sourceText) {
        fail("Entry point modul kosong.");
        return;
      }
      if (sourceText.length > MAX_SOURCE_CHARS) {
        fail("Entry point melebihi " + formatBytes(MAX_SOURCE_CHARS) + ".");
        return;
      }
      const checksum = await verifySourceChecksum(manifest, sourceText);
      if (!checksum.ok) {
        fail(checksum.error);
        return;
      }
      const imported = externalImportOf(sourceText);
      if (imported) {
        fail(
          (imported.charAt(0) === "."
            ? "Entry point mengimpor berkas relatif (\"" + imported + "\")."
            : "Entry point mengimpor paket lain (\"" + imported + "\").") +
            " Sandbox hanya memuat satu berkas; bundel modul menjadi satu berkas sebelum dipasang."
        );
        return;
      }

      const existing = await registry.get(manifest.id);
      if (existing && existing.ok) {
        fail("Modul " + manifest.id + " sudah terpasang. Copot dulu sebelum memasang ulang.");
        return;
      }

      // Kebijakan wajib tanda tangan. Verifikasi mengikat manifest yang sudah
      // dinormalisasi dan byte entry point; kunci yang belum dikenal harus
      // disetujui pengguna sebelum paket disimpan.
      if (!signatureApi || typeof signatureApi.verify !== "function") {
        fail("Verifikasi tanda tangan modul tidak tersedia. Paket tidak dipasang.");
        return;
      }
      const verified = await signatureApi.verify(manifest, sourceText);
      if (!verified || !verified.ok) {
        fail((verified && verified.reason) || "Tanda tangan paket tidak valid.");
        return;
      }
      if (!trust || typeof trust.lookup !== "function" || typeof trust.pin !== "function") {
        fail("Penyimpanan kepercayaan modul tidak tersedia. Paket tidak dipasang.");
        return;
      }
      const publisher = isPlainObject(manifest.publisher) ? manifest.publisher : {};
      const publisherId = text(publisher.id);
      const pinned = trust.lookup(publisherId);
      if (pinned && pinned.publicKey !== verified.publicKey) {
        fail(
          "Kunci penanda tangan berbeda dari kunci yang kamu percayai untuk " +
            publisherId +
            ". Paket ditolak. Lupakan kunci lama di detail modul hanya jika rotasi kunci memang disengaja."
        );
        return;
      }
      const signatureData = {
        present: true,
        algorithm: verified.algorithm,
        algorithmLabel: signatureLabel(verified.algorithm),
        keyId: verified.keyId,
        publicKey: verified.publicKey,
        fingerprint: verified.fingerprint,
        publisherId: publisherId,
        publisherName: text(publisher.name) || publisherId,
        trusted: !!pinned && pinned.publicKey === verified.publicKey,
        pinned: !!pinned,
        mismatch: false
      };

      const plan = AM.ModuleInstaller.planInstall({
        manifest: parsed,
        files: packageFiles,
        limits: {
          maxFiles: MAX_INSTALL_FILES,
          maxTotalBytes: MAX_INSTALL_BYTES,
          maxFileBytes: MAX_INSTALL_BYTES
        },
        grants: AM.ModulePermissions
          ? AM.ModulePermissions.emptyGrants(manifestResult.manifest)
          : {}
      });
      if (!plan || (!plan.ok && plan.code !== "permission-pending")) {
        const message =
          plan && plan.errors && plan.errors.length
            ? plan.errors[0]
            : "Paket modul tidak valid.";
        fail(message);
        return;
      }
      if (!plan.manifest) {
        fail("Manifest hasil perencanaan tidak tersedia.");
        return;
      }

      if (!prompt || typeof prompt.open !== "function") {
        fail("Dialog izin tidak tersedia.");
        return;
      }
      const decision = await prompt.open({
        manifest: plan.manifest,
        grants:
          AM.ModulePermissions && AM.ModulePermissions.emptyGrants
            ? AM.ModulePermissions.emptyGrants(plan.manifest)
            : {},
        package: packagePreview(plan, packageFiles, source.origin),
        signature: signatureData
      });
      if (!decision || !decision.confirmed) return;

      if (!signatureData.trusted) {
        if (decision.trustKey !== true) {
          fail("Kunci penanda tangan belum dipercaya. Paket tidak dipasang.");
          return;
        }
        const pinnedOk = trust.pin(publisherId, {
          keyId: signatureData.keyId,
          publicKey: signatureData.publicKey,
          fingerprint: signatureData.fingerprint
        });
        if (!pinnedOk) {
          fail("Gagal menyimpan kunci penanda tangan tepercaya. Paket tidak dipasang.");
          return;
        }
      }

      let record = plan.record;
      if (
        record &&
        record.state === "permission-pending" &&
        AM.ModulePermissions &&
        AM.ModulePermissions.isComplete(plan.manifest, decision.grants) &&
        lifecycle
      ) {
        const moved = lifecycle.transition(record, lifecycle.STATES.INSTALLED, {
          note: "izin lengkap saat pemasangan"
        });
        if (moved.ok) record = moved.record;
      }

      const saved = await registry.save({
        manifest: plan.manifest,
        record: record,
        source: sourceText,
        grants: decision.grants
      });
      if (!saved || !saved.ok) {
        fail((saved && saved.reason) || "Gagal menyimpan modul.");
        return;
      }
      notify("Modul " + (plan.manifest.name || plan.manifest.id) + " dipasang.", {
        icon: "check"
      });
      await refresh();
    }

    async function handleInstall(fileList) {
      const files = Array.prototype.slice.call(fileList || []);
      if (!files.length) return;
      if (files.length > MAX_INSTALL_FILES) {
        fail("Terlalu banyak berkas (maksimum " + MAX_INSTALL_FILES + ").");
        return;
      }
      await installFromSource(folderSource(files));
    }

    async function handleZip(file) {
      if (!file) return;
      state.message = "";
      if (!archive || typeof archive.readZip !== "function") {
        fail("Pembaca ZIP tidak tersedia.");
        return;
      }
      if ((Number(file.size) || 0) > MAX_ZIP_BYTES) {
        fail("Berkas ZIP melebihi " + formatBytes(MAX_ZIP_BYTES) + ".");
        return;
      }
      state.message = "Membaca paket ZIP…";
      render();
      try {
        const buffer = await file.arrayBuffer();
        const result = await archive.readZip(buffer, {
          name: file.name,
          limits: {
            maxFiles: MAX_INSTALL_FILES,
            maxTotalBytes: MAX_INSTALL_BYTES,
            maxFileBytes: MAX_INSTALL_BYTES,
            maxTextBytes: MAX_SOURCE_CHARS
          }
        });
        if (!result || !result.ok) {
          fail((result && result.errors && result.errors[0] && result.errors[0].message) || "ZIP tidak bisa dibaca.");
          return;
        }
        await installFromSource(result);
      } catch (error) {
        fail((error && error.message) || "ZIP gagal dibaca.");
      }
    }

    async function handleGitHub(value) {
      state.message = "";
      if (!archive || typeof archive.readGitHub !== "function") {
        fail("Pembaca GitHub tidak tersedia.");
        return;
      }
      state.message = "Mengunduh paket dari GitHub…";
      render();
      try {
        const result = await archive.readGitHub(value, {
          limits: {
            maxFiles: MAX_INSTALL_FILES,
            maxTotalBytes: MAX_INSTALL_BYTES,
            maxFileBytes: MAX_INSTALL_BYTES,
            maxTextBytes: MAX_SOURCE_CHARS
          }
        });
        if (!result || !result.ok) {
          fail((result && result.errors && result.errors[0] && result.errors[0].message) || "Paket GitHub tidak bisa diunduh.");
          return;
        }
        await installFromSource(result);
      } catch (error) {
        fail((error && error.message) || "Paket GitHub gagal diunduh.");
      }
    }

    async function askGitHub() {
      if (!AM.UI || typeof AM.UI.prompt !== "function") {
        fail("Dialog GitHub tidak tersedia.");
        return;
      }
      const value = await AM.UI.prompt({
        title: "Pasang dari GitHub",
        label: "URL repositori",
        placeholder: "https://github.com/pemilik/repo",
        hint: "Repositori publik tanpa token. URL folder /tree/<cabang>/<folder> juga didukung.",
        confirmLabel: "Unduh"
      });
      if (!value) return;
      await handleGitHub(value);
    }

    async function onAction(action, id) {
      if (action === "refresh") {
        await refresh();
        return;
      }
      if (action === "install") {
        const input = root && root.querySelector("[data-module-install]");
        if (input) input.click();
        return;
      }
      if (action === "install-zip") {
        const input = root && root.querySelector("[data-module-zip]");
        if (input) input.click();
        return;
      }
      if (action === "install-github") {
        await askGitHub();
        return;
      }
      if (!id) return;
      if (action === "enable") await enable(id);
      else if (action === "disable") await disable(id);
      else if (action === "autostart") await toggleAutoStart(id);
      else if (action === "detail") toggleDetail(id);
      else if (action === "clear-log") clearLog(id);
      else if (action === "clear-storage") await clearStorage(id);
      else if (action === "forget-trust") await forgetTrust(id);
      else if (action === "export-diagnosis") await exportDiagnosis(id);
      else if (action === "permissions") await editPermissions(id);
      else if (action === "remove") await removeModule(id);
    }

    function onClick(event) {
      const target = event.target && event.target.closest
        ? event.target.closest("[data-module-action]")
        : null;
      if (!target || !root || !root.contains(target)) return;
      const action = target.getAttribute("data-module-action");
      const id = target.getAttribute("data-module-id") || "";
      onAction(action, id).catch(function (error) {
        notify((error && error.message) || "Aksi modul gagal.", { type: "error" });
      });
    }

    function onChange(event) {
      const input = event.target;
      if (!input || !input.matches) return;
      if (input.matches("[data-module-install]")) {
        // FileList bersifat live: salin dulu sebelum input dikosongkan.
        const files = Array.prototype.slice.call(input.files || []);
        input.value = "";
        handleInstall(files).catch(function (error) {
          fail((error && error.message) || "Pemasangan modul gagal.");
        });
        return;
      }
      if (input.matches("[data-module-zip]")) {
        const file = input.files && input.files[0] ? input.files[0] : null;
        input.value = "";
        handleZip(file).catch(function (error) {
          fail((error && error.message) || "Pemasangan ZIP gagal.");
        });
      }
    }

    function attach(nextRoot) {
      if (root === nextRoot) {
        refresh();
        return;
      }
      detach();
      root = nextRoot || null;
      if (!root) return;
      root.addEventListener("click", onClick);
      root.addEventListener("change", onChange);
      unsubscribe = manager.subscribe(function () {
        // State di registry berubah setelah start/stop; muat ulang agar detail
        // status (termasuk error) ikut akurat, bukan hanya badge aktif.
        refresh().catch(function () {
          if (root) render();
        });
      });
      refresh();
    }

    function detach() {
      if (unsubscribe) {
        unsubscribe();
        unsubscribe = null;
      }
      if (!root) return;
      root.removeEventListener("click", onClick);
      root.removeEventListener("change", onChange);
      root = null;
    }

    // Runtime sengaja tidak dihentikan saat pengguna pindah rute: sandbox
    // hidup di document.body lewat manager sesi, dan modul auto-start harus
    // tetap berjalan. Penghentian hanya lewat tombol Nonaktifkan, Hapus, atau
    // penutupan aplikasi.
    function shutdown() {
      detach();
    }

    return {
      state: state,
      attach: attach,
      detach: detach,
      shutdown: shutdown,
      refresh: refresh,
      enable: enable,
      disable: disable,
      toggleAutoStart: toggleAutoStart,
      toggleDetail: toggleDetail,
      clearLog: clearLog,
      clearStorage: clearStorage,
      forgetTrust: forgetTrust,
      exportDiagnosis: exportDiagnosis,
      editPermissions: editPermissions,
      remove: removeModule,
      handleInstall: handleInstall,
      handleZip: handleZip,
      handleGitHub: handleGitHub,
      manager: manager
    };
  }

  let singleton = null;

  function mount(root, options) {
    if (!root) return null;
    if (!singleton) singleton = create(options);
    if (!singleton) {
      root.innerHTML =
        '<div class="module-alert module-alert--error" role="alert">' +
        "Layanan modul tidak tersedia. Muat ulang halaman lalu coba lagi." +
        "</div>";
      return null;
    }
    singleton.attach(root);
    return singleton;
  }

  function unmount() {
    if (!singleton) return;
    singleton.shutdown();
  }

  AM.ModulePage = {
    MAX_INSTALL_FILES: MAX_INSTALL_FILES,
    MAX_INSTALL_BYTES: MAX_INSTALL_BYTES,
    statusOf: statusOf,
    healthOf: healthOf,
    stateLabel: stateLabel,
    historyHTML: historyHTML,
    signatureInfo: signatureInfo,
    signatureText: signatureText,
    diagnosisText: diagnosisText,
    diagnosisFilename: diagnosisFilename,
    MAX_DIAGNOSIS_CHARS: MAX_DIAGNOSIS_CHARS,
    externalImportOf: externalImportOf,
    verifySourceChecksum: verifySourceChecksum,
    detailHTML: detailHTML,
    cardHTML: cardHTML,
    listHTML: listHTML,
    create: create,
    mount: mount,
    unmount: unmount
  };
})(window.AM = window.AM || {});
