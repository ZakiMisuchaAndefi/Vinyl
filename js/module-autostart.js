// SPDX-License-Identifier: GPL-3.0-or-later
/* ==========================================================================
   module-autostart.js — menjalankan modul pilihan saat Vinyl dibuka.

   Alur boot:

   1. `recover()` merapikan record `ready`/`starting` yang tertinggal dari sesi
      sebelumnya menjadi `disabled`, sehingga status di UI tidak berbohong;
   2. `autoStart()` menjalankan modul yang ditandai `autoStart` oleh pengguna,
      berurutan, dengan batas jumlah modul aktif dari manager;
   3. hasilnya dilaporkan lewat toast ringkas, tanpa menghalangi boot aplikasi.

   Tidak ada modul yang dijalankan tanpa persetujuan eksplisit pengguna, dan
   semua eksekusi tetap melalui runtime sandbox.
   ========================================================================== */

(function (AM) {
  "use strict";

  const VERSION = 1;

  function isPlainObject(value) {
    return !!value && typeof value === "object" && !Array.isArray(value);
  }

  function text(value) {
    return String(value == null ? "" : value).trim();
  }

  function managerOf(options) {
    const opts = isPlainObject(options) ? options : {};
    if (opts.manager) return opts.manager;
    if (!AM.ModuleRuntimeManager || typeof AM.ModuleRuntimeManager.shared !== "function") {
      return null;
    }
    const managerOptions = isPlainObject(opts.managerOptions) ? opts.managerOptions : {};
    return AM.ModuleRuntimeManager.shared({
      backend:
        managerOptions.backend !== undefined
          ? managerOptions.backend
          : typeof window !== "undefined"
            ? window.localStorage
            : null,
      maxActive: managerOptions.maxActive
    });
  }

  async function run(options) {
    const opts = isPlainObject(options) ? options : {};
    const manager = managerOf(opts);
    if (!manager) {
      return {
        ok: false,
        code: "unavailable",
        recovered: null,
        started: null,
        reason: "Manager runtime modul tidak tersedia."
      };
    }

    const recovered = await manager.recover().catch(function (error) {
      return {
        ok: false,
        code: "recover-failed",
        reason: text(error && error.message) || "Pemulihan modul gagal."
      };
    });
    const started = await manager.autoStart().catch(function (error) {
      return {
        ok: false,
        code: "autostart-failed",
        fixed: [],
        started: [],
        failed: [],
        skipped: [],
        reason: text(error && error.message) || "Auto-start modul gagal."
      };
    });

    const running = Array.isArray(started && started.started) ? started.started : [];
    const failed = Array.isArray(started && started.failed) ? started.failed : [];

    if (running.length && opts.quiet !== true) {
      const notify =
        typeof opts.notify === "function"
          ? opts.notify
          : AM.UI && typeof AM.UI.toast === "function"
            ? function (message, settings) {
                return AM.UI.toast(message, settings);
              }
            : null;
      if (notify) {
        notify(
          running.length === 1
            ? "1 modul dijalankan otomatis."
            : "Beberapa modul dijalankan otomatis.",
          { icon: "grid" }
        );
      }
    }
    if (failed.length && typeof console !== "undefined" && console.warn) {
      console.warn(
        "[modul] auto-start gagal: " +
          failed
            .map(function (entry) {
              return entry.id + " (" + (entry.reason || "tanpa alasan") + ")";
            })
            .join(", ")
      );
    }

    return { ok: true, code: "ok", recovered: recovered, started: started };
  }

  let bootPromise = null;

  function start(options) {
    const opts = isPlainObject(options) ? options : {};
    if (opts.manager) return run(opts);
    if (!bootPromise) {
      bootPromise = run(opts).catch(function (error) {
        bootPromise = null;
        return {
          ok: false,
          code: "autostart-failed",
          reason: text(error && error.message) || "Auto-start modul gagal."
        };
      });
    }
    return bootPromise;
  }

  function reset() {
    bootPromise = null;
    if (AM.ModuleRuntimeManager && typeof AM.ModuleRuntimeManager.resetShared === "function") {
      AM.ModuleRuntimeManager.resetShared();
    }
  }

  AM.ModuleAutoStart = {
    VERSION: VERSION,
    start: start,
    reset: reset
  };
})(window.AM = window.AM || {});
