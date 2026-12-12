// SPDX-License-Identifier: GPL-3.0-or-later
/* ==========================================================================
   module-log.js — log ringkas per modul (Phase 2).

   Log ini disimpan di memori dan dibatasi jumlah entri agar modul yang
   mengulang error tidak menghabiskan memori. Sebelum disimpan, detail
   dibersihkan dari kunci sensitif (token, password, cookie, dan sejenisnya)
   serta dipotong kedalaman/ukurannya.

   Bukan crash reporter dan tidak mengunggah apa pun. Pemanggil bisa membaca
   `entries()` untuk halaman diagnosis atau menyambungkannya ke log desktop.

   `loggerFor()` menyimpan satu logger per modul agar host, loader, dan halaman
   diagnosis melihat buffer yang sama. Registry dibatasi 50 modul dan tidak
   pernah menyimpan detail mentah di luar buffer yang sudah disanitasi.
   ========================================================================== */

(function (AM) {
  "use strict";

  const LEVELS = Object.freeze(["debug", "info", "warn", "error"]);
  const WEIGHT = Object.freeze({ debug: 0, info: 1, warn: 2, error: 3 });
  const DEFAULT_MAX_ENTRIES = 200;
  const MAX_ENTRIES_LIMIT = 1000;
  const MAX_LOGGERS = 50;
  const MAX_MESSAGE = 500;
  const MAX_STRING = 300;
  const MAX_KEYS = 30;
  const MAX_ARRAY = 20;
  const MAX_DEPTH = 4;
  const SENSITIVE_KEY =
    /pass(word)?|secret|token|authorization|cookie|api[-_]?key|credential|session/i;
  const SECRET_QUERY =
    /((?:access_token|refresh_token|token|secret|password|api_key|apikey)=)[^&\s]+/gi;

  function isPlainObject(value) {
    return !!value && typeof value === "object" && !Array.isArray(value);
  }

  function text(value) {
    return String(value == null ? "" : value).trim();
  }

  function clip(value, max) {
    const raw = String(value == null ? "" : value);
    return raw.length > max ? raw.slice(0, max) : raw;
  }

  function redactText(value) {
    return clip(value, MAX_STRING).replace(SECRET_QUERY, "$1[redacted]");
  }

  function tagOf(value) {
    return Object.prototype.toString.call(value);
  }

  function sanitize(value, seen, depth) {
    if (value === undefined || value === null) return null;
    if (typeof value === "string") return redactText(value);
    if (typeof value === "number" || typeof value === "boolean") return value;
    if (typeof value === "bigint") return String(value);
    if (typeof value === "function" || typeof value === "symbol") return "[unavailable]";
    const tag = tagOf(value);
    if (tag === "[object Error]") {
      return { name: text(value.name), message: redactText(value.message) };
    }
    if (tag === "[object Date]") {
      const time = value.getTime();
      return isFinite(time) ? value.toISOString() : "";
    }
    if (depth >= MAX_DEPTH) return "[max-depth]";
    if (seen.indexOf(value) >= 0) return "[circular]";
    seen.push(value);

    let result;
    if (Array.isArray(value)) {
      result = value.slice(0, MAX_ARRAY).map(function (item) {
        return sanitize(item, seen, depth + 1);
      });
      if (value.length > MAX_ARRAY) result.push("[truncated]");
    } else {
      result = {};
      const keys = Object.keys(value).slice(0, MAX_KEYS);
      keys.forEach(function (key) {
        if (SENSITIVE_KEY.test(key)) {
          result[key] = "[redacted]";
          return;
        }
        const item = value[key];
        if (typeof item === "function" || typeof item === "symbol") return;
        result[key] = sanitize(item, seen, depth + 1);
      });
      if (Object.keys(value).length > MAX_KEYS) result["[truncated]"] = true;
    }

    seen.pop();
    return result;
  }

  function normalizeMax(value) {
    if (typeof value !== "number" || !isFinite(value)) return DEFAULT_MAX_ENTRIES;
    return Math.min(Math.max(1, Math.floor(value)), MAX_ENTRIES_LIMIT);
  }

  function normalizeLevel(value) {
    const level = text(value).toLowerCase();
    return WEIGHT[level] == null ? "info" : level;
  }

  function createLogger(moduleId, options) {
    const id = text(moduleId);
    if (!id || id.length > 64 || !/^[A-Za-z0-9._-]+$/.test(id) || id.indexOf("..") >= 0) {
      return null;
    }
    const opts = isPlainObject(options) ? options : {};
    const maxEntries = normalizeMax(opts.maxEntries);
    const minLevel = normalizeLevel(opts.minLevel || "debug");
    const clock =
      typeof opts.now === "function"
        ? opts.now
        : function () {
            return Date.now();
          };
    const buffer = [];

    function add(level, message, detail) {
      const normalized = normalizeLevel(level);
      if (WEIGHT[normalized] < WEIGHT[minLevel]) return null;
      let at;
      try {
        at = Number(clock());
      } catch (error) {
        at = 0;
      }
      const entry = {
        at: isFinite(at) && at >= 0 ? Math.floor(at) : 0,
        level: normalized,
        message: clip(
          String(message == null ? "" : message).replace(SECRET_QUERY, "$1[redacted]"),
          MAX_MESSAGE
        ),
        detail: detail === undefined ? null : sanitize(detail, [], 0)
      };
      buffer.push(entry);
      while (buffer.length > maxEntries) buffer.shift();
      return Object.assign({}, entry);
    }

    function entries() {
      return buffer.map(function (entry) {
        return Object.assign({}, entry);
      });
    }

    function recent(limit) {
      const count = typeof limit === "number" && isFinite(limit) && limit > 0
        ? Math.floor(limit)
        : buffer.length;
      return buffer.slice(Math.max(0, buffer.length - count)).map(function (entry) {
        return Object.assign({}, entry);
      });
    }

    function clear() {
      buffer.length = 0;
    }

    return {
      moduleId: id,
      maxEntries: maxEntries,
      minLevel: minLevel,
      debug: function (message, detail) {
        return add("debug", message, detail);
      },
      info: function (message, detail) {
        return add("info", message, detail);
      },
      warn: function (message, detail) {
        return add("warn", message, detail);
      },
      error: function (message, detail) {
        return add("error", message, detail);
      },
      add: add,
      entries: entries,
      recent: recent,
      clear: clear,
      count: function () {
        return buffer.length;
      },
      export: function () {
        return { moduleId: id, entries: entries() };
      }
    };
  }

  const loggers = new Map();

  // Satu logger per modul untuk seluruh sesi. Host dan loader memakai ini agar
  // halaman diagnosis tidak hanya melihat sebagian kejadian.
  function loggerFor(moduleId, options) {
    const id = text(moduleId);
    if (!id) return null;
    const existing = loggers.get(id);
    if (existing) return existing;
    const logger = createLogger(id, options);
    if (!logger) return null;
    if (loggers.size >= MAX_LOGGERS) {
      const oldest = loggers.keys().next().value;
      if (oldest !== undefined) loggers.delete(oldest);
    }
    loggers.set(id, logger);
    return logger;
  }

  // Hanya membaca logger yang sudah ada; membuka halaman detail tidak boleh
  // membuat buffer baru yang tampak seolah modul pernah berjalan.
  function peekLogger(moduleId) {
    return loggers.get(text(moduleId)) || null;
  }

  function resetLoggers() {
    loggers.clear();
  }

  AM.ModuleLog = {
    LEVELS: LEVELS,
    DEFAULT_MAX_ENTRIES: DEFAULT_MAX_ENTRIES,
    MAX_ENTRIES_LIMIT: MAX_ENTRIES_LIMIT,
    MAX_LOGGERS: MAX_LOGGERS,
    redactText: redactText,
    sanitize: function (value) {
      return sanitize(value, [], 0);
    },
    createLogger: createLogger,
    loggerFor: loggerFor,
    peekLogger: peekLogger,
    resetLoggers: resetLoggers
  };
})(window.AM = window.AM || {});
