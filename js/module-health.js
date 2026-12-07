// SPDX-License-Identifier: GPL-3.0-or-later
/* ==========================================================================
   module-health.js — health check dengan timeout (Phase 2).

   Health check modul harus tidak bisa menggantung core. Fungsi di sini
   membungkus satu atau beberapa pemeriksaan dengan batas waktu, menangkap
   error, dan mengembalikan hasil terstruktur. Tidak ada DOM, jaringan, atau
   eksekusi modul; pemanggil menyediakan fungsi pemeriksaan.

   `timers` bisa disuntikkan agar bisa diuji tanpa timer nyata. Bila timer tidak
   tersedia, pemeriksaan tetap dijalankan tanpa batas waktu (hasil tidak bisa
   timeout), bukan melempar.
   ========================================================================== */

(function (AM) {
  "use strict";

  const DEFAULT_TIMEOUT_MS = 5000;
  const MAX_TIMEOUT_MS = 60000;
  const MAX_RESULTS = 100;

  const CODES = Object.freeze({
    OK: "ok",
    UNHEALTHY: "unhealthy",
    TIMEOUT: "timeout",
    ERROR: "error",
    INVALID: "invalid"
  });

  function isPlainObject(value) {
    return !!value && typeof value === "object" && !Array.isArray(value);
  }

  function text(value) {
    return String(value == null ? "" : value).trim();
  }

  function timeoutOf(value) {
    if (typeof value !== "number" || !isFinite(value) || value < 0) {
      return DEFAULT_TIMEOUT_MS;
    }
    return Math.min(Math.floor(value), MAX_TIMEOUT_MS);
  }

  function clockOf(options) {
    return typeof options.now === "function"
      ? options.now
      : function () {
          return Date.now();
        };
  }

  function timersOf(options) {
    const timers = isPlainObject(options.timers) ? options.timers : null;
    if (
      timers &&
      typeof timers.setTimeout === "function" &&
      typeof timers.clearTimeout === "function"
    ) {
      return timers;
    }
    if (typeof setTimeout === "function" && typeof clearTimeout === "function") {
      return { setTimeout: setTimeout, clearTimeout: clearTimeout };
    }
    return null;
  }

  function normalizeValue(value) {
    if (value === false) {
      return { ok: false, code: CODES.UNHEALTHY, reason: "" };
    }
    if (isPlainObject(value) && typeof value.ok === "boolean") {
      return {
        ok: value.ok,
        code: value.ok ? CODES.OK : value.unhealthyCode || CODES.UNHEALTHY,
        reason: text(value.reason)
      };
    }
    return { ok: true, code: CODES.OK, reason: "" };
  }

  function runHealthCheck(check, options) {
    const opts = isPlainObject(options) ? options : {};
    const name = text(opts.name) || text(check && check.name) || "check";
    const timeoutMs = timeoutOf(opts.timeoutMs);
    const clock = clockOf(opts);
    const timers = timersOf(opts);
    const started = Number(clock()) || 0;

    return new Promise(function (resolve) {
      if (typeof check !== "function") {
        resolve({
          name: name,
          ok: false,
          code: CODES.INVALID,
          reason: "Pemeriksaan bukan fungsi.",
          durationMs: 0,
          timedOut: false
        });
        return;
      }

      let settled = false;
      let timer = null;
      function finish(result) {
        if (settled) return;
        settled = true;
        if (timer != null && timers) {
          try {
            timers.clearTimeout(timer);
          } catch (error) {
            /* Abaikan. */
          }
        }
        const ended = Number(clock()) || started;
        resolve(
          Object.assign(
            {
              name: name,
              durationMs: Math.max(0, ended - started),
              timedOut: false
            },
            result
          )
        );
      }

      if (timers) {
        timer = timers.setTimeout(function () {
          finish({
            ok: false,
            code: CODES.TIMEOUT,
            reason: "Health check melewati batas " + timeoutMs + " ms.",
            timedOut: true
          });
        }, timeoutMs);
      }

      let task;
      try {
        task = check();
      } catch (error) {
        finish({
          ok: false,
          code: CODES.ERROR,
          reason: "Health check melempar error.",
          error: {
            name: text(error && error.name),
            message: text(error && error.message)
          }
        });
        return;
      }

      Promise.resolve(task).then(
        function (value) {
          const normalized = normalizeValue(value);
          finish(normalized);
        },
        function (error) {
          finish({
            ok: false,
            code: CODES.ERROR,
            reason: "Health check gagal.",
            error: {
              name: text(error && error.name),
              message: text(error && error.message)
            }
          });
        }
      );
    });
  }

  function checkEntry(entry, index) {
    if (typeof entry === "function") {
      return { name: entry.name || "check-" + (index + 1), check: entry };
    }
    if (isPlainObject(entry) && typeof entry.check === "function") {
      return {
        name: text(entry.name) || entry.check.name || "check-" + (index + 1),
        check: entry.check
      };
    }
    return { name: "check-" + (index + 1), check: null };
  }

  function runHealthChecks(checks, options) {
    const list = Array.isArray(checks) ? checks.slice(0, MAX_RESULTS) : [];
    const opts = isPlainObject(options) ? options : {};
    const stopOnFailure = opts.stopOnFailure !== false;
    const clock = clockOf(opts);
    const started = Number(clock()) || 0;
    const results = [];

    return new Promise(function (resolve) {
      let index = 0;
      function next() {
        if (index >= list.length) {
          const ended = Number(clock()) || started;
          const failed = results.filter(function (result) {
            return !result.ok;
          }).length;
          const empty = results.length === 0;
          resolve({
            ok: !empty && failed === 0,
            code: !empty && failed === 0 ? CODES.OK : CODES.UNHEALTHY,
            results: results,
            passed: results.length - failed,
            failed: failed,
            durationMs: Math.max(0, ended - started)
          });
          return;
        }
        const current = index;
        index += 1;
        const entry = checkEntry(list[current], current);
        runHealthCheck(entry.check, {
          name: entry.name,
          timeoutMs: opts.timeoutMs,
          timers: opts.timers,
          now: opts.now
        }).then(function (result) {
          results.push(result);
          if (stopOnFailure && !result.ok) {
            index = list.length;
          }
          next();
        });
      }
      next();
    });
  }

  AM.ModuleHealth = {
    DEFAULT_TIMEOUT_MS: DEFAULT_TIMEOUT_MS,
    MAX_TIMEOUT_MS: MAX_TIMEOUT_MS,
    CODES: CODES,
    runHealthCheck: runHealthCheck,
    runHealthChecks: runHealthChecks
  };
})(window.AM = window.AM || {});
