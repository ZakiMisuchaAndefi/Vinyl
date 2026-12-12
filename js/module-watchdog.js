// SPDX-License-Identifier: GPL-3.0-or-later
/* ==========================================================================
   module-watchdog.js — pengawas kesalahan runtime modul (Phase 3).

   Modul yang sudah `ready` masih bisa melempar error berulang dari dalam
   sandbox. Watchdog menghitung kesalahan dalam jendela waktu tertentu dan
   memanggil `onTrip` sekali saat ambang tercapai, agar manager bisa
   menghentikan sandbox dan menyimpan record `failed`.

   Modul ini murni: tanpa DOM, timer, atau penyimpanan. Waktu disuntikkan lewat
   `now()` sehingga perilakunya bisa diuji deterministik. ID divalidasi dengan
   aturan yang sama seperti storage; ID asing tidak pernah membuat entri.
   ========================================================================== */

(function (AM) {
  "use strict";

  const DEFAULT_THRESHOLD = 3;
  const MAX_THRESHOLD = 20;
  const DEFAULT_WINDOW_MS = 60000;
  const MAX_WINDOW_MS = 10 * 60 * 1000;
  const DEFAULT_MAX_MODULES = 50;
  const MAX_MODULES_LIMIT = 200;
  const MAX_ID_LENGTH = 64;
  const ID_RE = /^[A-Za-z0-9._-]+$/;
  const MAX_MESSAGE = 300;
  const MAX_CODE = 80;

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

  function numberIn(value, fallback, min, max) {
    const number = Number(value);
    if (!isFinite(number) || number <= 0) return fallback;
    return Math.min(Math.max(Math.floor(number), min), max);
  }

  function moduleIdOf(value) {
    const id = text(value);
    if (!id || id.length > MAX_ID_LENGTH) return "";
    if (!ID_RE.test(id) || id.indexOf("..") >= 0) return "";
    return id;
  }

  function errorOf(value) {
    const error = isPlainObject(value) ? value : {};
    return {
      code: clip(text(error.code), MAX_CODE),
      message: clip(text(error.message) || "Kesalahan runtime modul.", MAX_MESSAGE)
    };
  }

  function create(options) {
    const opts = isPlainObject(options) ? options : {};
    const threshold = numberIn(opts.threshold, DEFAULT_THRESHOLD, 1, MAX_THRESHOLD);
    const windowMs = numberIn(opts.windowMs, DEFAULT_WINDOW_MS, 1, MAX_WINDOW_MS);
    const maxModules = numberIn(opts.maxModules, DEFAULT_MAX_MODULES, 1, MAX_MODULES_LIMIT);
    const clock =
      typeof opts.now === "function"
        ? opts.now
        : function () {
            return Date.now();
          };
    const onTrip = typeof opts.onTrip === "function" ? opts.onTrip : null;
    const records = new Map();

    function now() {
      try {
        const value = Number(clock());
        return isFinite(value) && value >= 0 ? Math.floor(value) : 0;
      } catch (error) {
        return 0;
      }
    }

    function prune(record, at) {
      const cutoff = at - windowMs;
      while (record.times.length && record.times[0] < cutoff) record.times.shift();
    }

    function ensureRecord(id, at) {
      let record = records.get(id);
      if (record) return record;
      if (records.size >= maxModules) {
        const oldest = records.keys().next().value;
        if (oldest !== undefined) records.delete(oldest);
      }
      record = { times: [], lastError: null, lastAt: at };
      records.set(id, record);
      return record;
    }

    function report(moduleId, error) {
      const id = moduleIdOf(moduleId);
      if (!id) {
        return { ok: false, code: "invalid-id", count: 0, tripped: false };
      }
      const at = now();
      const record = ensureRecord(id, at);
      prune(record, at);
      record.times.push(at);
      record.lastError = errorOf(error);
      record.lastAt = at;
      const count = record.times.length;
      if (count < threshold) {
        return {
          ok: true,
          code: "ok",
          count: count,
          threshold: threshold,
          tripped: false,
          error: record.lastError
        };
      }

      // Reset sebelum callback agar kegagalan callback tidak memicu trip
      // berulang pada setiap kesalahan berikutnya tanpa jeda.
      records.delete(id);
      const payload = {
        moduleId: id,
        count: count,
        threshold: threshold,
        error: record.lastError
      };
      if (onTrip) {
        try {
          onTrip(payload);
        } catch (error) {
          /* Callback penghentian tidak boleh membuat watchdog melempar. */
        }
      }
      return {
        ok: true,
        code: "tripped",
        count: count,
        threshold: threshold,
        tripped: true,
        error: record.lastError
      };
    }

    function reset(moduleId) {
      const id = moduleIdOf(moduleId);
      return id ? records.delete(id) : false;
    }

    function forget(moduleId) {
      return reset(moduleId);
    }

    function count(moduleId) {
      const id = moduleIdOf(moduleId);
      const record = id ? records.get(id) : null;
      if (!record) return 0;
      prune(record, now());
      return record.times.length;
    }

    function clear() {
      records.clear();
    }

    return {
      threshold: threshold,
      windowMs: windowMs,
      maxModules: maxModules,
      report: report,
      reset: reset,
      forget: forget,
      count: count,
      clear: clear
    };
  }

  AM.ModuleWatchdog = {
    DEFAULT_THRESHOLD: DEFAULT_THRESHOLD,
    MAX_THRESHOLD: MAX_THRESHOLD,
    DEFAULT_WINDOW_MS: DEFAULT_WINDOW_MS,
    MAX_WINDOW_MS: MAX_WINDOW_MS,
    DEFAULT_MAX_MODULES: DEFAULT_MAX_MODULES,
    MAX_MODULES_LIMIT: MAX_MODULES_LIMIT,
    create: create
  };
})(window.AM = window.AM || {});
