// SPDX-License-Identifier: GPL-3.0-or-later
/* ==========================================================================
   module-runtime-manager.js — pemilik runtime modul untuk satu sesi (Phase 3).

   Sebelumnya halaman `/modules` menyimpan runtime di dalam controller-nya
   sendiri. Itu membuat modul mati setiap kali pengguna pindah rute, dan tidak
   ada cara menjalankan modul saat aplikasi dibuka. Manager ini memisahkan
   kepemilikan runtime dari halaman:

   - satu Map runtime per sesi, dipakai halaman maupun auto-start;
   - batas jumlah modul aktif agar sandbox tidak menumpuk;
   - pemulihan record `ready`/`starting` yang tertinggal setelah muat ulang;
   - auto-start hanya untuk modul yang dipilih pengguna (`autoStart`);
   - pemeriksaan kesehatan berkala untuk iframe yang membeku tanpa error;
   - record lifecycle selalu dipersistensikan setelah start/stop.

   Manager tidak membuat DOM sendiri dan tidak menjalankan kode di konteks
   aplikasi; eksekusi tetap lewat `AM.ModuleRuntime` + iframe sandbox.
   ========================================================================== */

(function (AM) {
  "use strict";

  const VERSION = 1;
  const DEFAULT_MAX_ACTIVE = 3;
  const HARD_MAX_ACTIVE = 5;
  const DEFAULT_HEALTH_INTERVAL_MS = 30000;
  const MAX_HEALTH_INTERVAL_MS = 5 * 60 * 1000;
  const DEFAULT_HEALTH_TIMEOUT_MS = 5000;
  const MAX_HEALTH_TIMEOUT_MS = 60000;
  const DEFAULT_HEALTH_FAILURE_LIMIT = 2;
  const MAX_HEALTH_FAILURE_LIMIT = 10;
  const STARTABLE = Object.freeze(["installed", "disabled", "failed"]);
  const RECOVERABLE = Object.freeze(["ready", "starting"]);

  const CODES = Object.freeze({
    OK: "ok",
    UNAVAILABLE: "unavailable",
    INVALID_OPTIONS: "invalid-options",
    NOT_FOUND: "not-found",
    BUSY: "busy",
    LIMIT: "limit",
    INVALID_STATE: "invalid-state",
    START_FAILED: "start-failed",
    STORAGE_FAILED: "storage-failed",
    WATCHDOG: "watchdog",
    HEALTH: "health-timeout"
  });

  function isPlainObject(value) {
    return !!value && typeof value === "object" && !Array.isArray(value);
  }

  function text(value) {
    return String(value == null ? "" : value).trim();
  }

  function limitOf(value) {
    const number = Number(value);
    if (!isFinite(number) || number <= 0) return DEFAULT_MAX_ACTIVE;
    return Math.min(Math.max(Math.floor(number), 1), HARD_MAX_ACTIVE);
  }

  function intervalOf(value) {
    if (typeof value !== "number" || !isFinite(value) || value < 0) {
      return DEFAULT_HEALTH_INTERVAL_MS;
    }
    return Math.min(Math.floor(value), MAX_HEALTH_INTERVAL_MS);
  }

  function healthTimeoutOf(value) {
    if (typeof value !== "number" || !isFinite(value) || value <= 0) {
      return DEFAULT_HEALTH_TIMEOUT_MS;
    }
    return Math.min(Math.floor(value), MAX_HEALTH_TIMEOUT_MS);
  }

  function failureLimitOf(value) {
    const number = Number(value);
    if (!isFinite(number) || number <= 0) return DEFAULT_HEALTH_FAILURE_LIMIT;
    return Math.min(Math.max(Math.floor(number), 1), MAX_HEALTH_FAILURE_LIMIT);
  }

  // Timer hanya dipakai bila disuntikkan (test) atau berjalan di dokumen
  // peramban. Ini mencegah timer latar belakang hidup di lingkungan tanpa DOM.
  function timersOf(options) {
    const injected = isPlainObject(options.timers) ? options.timers : null;
    if (
      injected &&
      typeof injected.setTimeout === "function" &&
      typeof injected.clearTimeout === "function"
    ) {
      return injected;
    }
    if (
      typeof document === "undefined" ||
      !document ||
      typeof document.createElement !== "function"
    ) {
      return null;
    }
    if (typeof setTimeout !== "function" || typeof clearTimeout !== "function") {
      return null;
    }
    // Jangan panggil timer sebagai method objek lain: di browser `this` yang
    // salah memicu "Illegal invocation".
    return {
      setTimeout: function (callback, delay) {
        return setTimeout(callback, delay);
      },
      clearTimeout: function (id) {
        return clearTimeout(id);
      }
    };
  }

  function failure(code, reason) {
    return { ok: false, code: code, reason: text(reason), message: text(reason), module: null, runtime: null, record: null };
  }

  function create(options) {
    const opts = isPlainObject(options) ? options : {};
    const registry = opts.registry || (AM.ModuleRegistry && AM.ModuleRegistry.create());
    const lifecycle = AM.ModuleLifecycle;
    const runtimeFactory =
      typeof opts.runtimeFactory === "function"
        ? opts.runtimeFactory
        : AM.ModuleRuntime && typeof AM.ModuleRuntime.create === "function"
          ? AM.ModuleRuntime.create
          : null;
    const backend =
      opts.backend !== undefined
        ? opts.backend
        : typeof window !== "undefined"
          ? window.localStorage
          : null;
    if (!registry || !lifecycle || !runtimeFactory) return null;

    const maxActive = limitOf(opts.maxActive);
    const healthIntervalMs = intervalOf(opts.healthIntervalMs);
    const healthTimeoutMs = healthTimeoutOf(opts.healthTimeoutMs);
    const healthFailureLimit = failureLimitOf(opts.healthFailureLimit);
    const timers = timersOf(opts);
    const isHidden =
      typeof opts.isHidden === "function"
        ? opts.isHidden
        : function () {
            try {
              return (
                typeof document !== "undefined" &&
                document &&
                document.visibilityState === "hidden"
              );
            } catch (error) {
              return false;
            }
          };
    const notify =
      typeof opts.notify === "function" ? opts.notify : function () {};
    const watchdogFactory =
      typeof opts.watchdogFactory === "function"
        ? opts.watchdogFactory
        : AM.ModuleWatchdog && typeof AM.ModuleWatchdog.create === "function"
          ? AM.ModuleWatchdog.create
          : null;
    const watchdog = opts.watchdog
      ? opts.watchdog
      : watchdogFactory
        ? watchdogFactory({
            threshold: opts.watchdogThreshold,
            windowMs: opts.watchdogWindowMs,
            maxModules: opts.watchdogMaxModules,
            now: opts.now,
            onTrip: function (info) {
              watchdogTrip(info).catch(function () {
                /* Penghentian best-effort; kegagalan simpan ditangani di dalam. */
              });
            }
          })
        : null;

    const runtimes = new Map();
    const pending = new Set();
    const listeners = new Set();
    const healthFailures = new Map();
    let healthTimer = null;

    function activeIds() {
      const ids = new Set();
      runtimes.forEach(function (runtime, id) {
        if (runtime) ids.add(id);
      });
      return ids;
    }

    function count() {
      return runtimes.size;
    }

    function isActive(id) {
      return runtimes.has(text(id));
    }

    function getRuntime(id) {
      return runtimes.get(text(id)) || null;
    }

    function emit() {
      const ids = activeIds();
      listeners.forEach(function (listener) {
        try {
          listener(ids);
        } catch (error) {
          /* Listener UI tidak boleh menghentikan manager. */
        }
      });
    }

    function subscribe(listener) {
      if (typeof listener !== "function") return function () {};
      listeners.add(listener);
      return function () {
        listeners.delete(listener);
      };
    }

    // Runtime dihentikan karena alasan apa pun (watchdog atau pemeriksaan
    // kesehatan) selalu berakhir `failed` dengan penyebab yang bisa dibaca
    // pengguna. Record disimpan eksplisit sebelum notifikasi.
    async function stopFailed(id, code, reason, note) {
      const runtime = runtimes.get(id);
      if (!runtime) {
        if (watchdog) watchdog.forget(id);
        healthFailures.delete(id);
        if (runtimes.size === 0) stopHealthTimer();
        return null;
      }
      runtimes.delete(id);
      healthFailures.delete(id);
      let record = null;
      try {
        if (typeof runtime.fail === "function") {
          const outcome = runtime.fail(code, reason, note);
          record = outcome && outcome.record ? outcome.record : runtime.record;
        } else {
          const current = runtime.record;
          const failed = lifecycle.transition(current, lifecycle.STATES.FAILED, {
            error: reason,
            note: note
          });
          if (failed.ok) record = failed.record;
        }
      } catch (error) {
        record = runtime.record || null;
      }
      if (record) {
        try {
          await persist(record);
        } catch (error) {
          /* Status tetap dilaporkan lewat toast meski penyimpanan gagal. */
        }
      }
      if (watchdog) watchdog.forget(id);
      if (runtimes.size === 0) stopHealthTimer();
      emit();
      return { ok: true, code: CODES.OK, moduleId: id, record: record };
    }

    // Dipanggil watchdog setelah ambang kesalahan runtime tercapai.
    async function watchdogTrip(info) {
      const id = text(info && info.moduleId);
      if (!id) return null;
      const count = Number(info && info.count) || 0;
      const detail = text(info && info.error && info.error.message);
      const reason =
        "Dihentikan otomatis setelah " +
        count +
        " kesalahan runtime" +
        (detail ? ": " + detail : ".");
      const outcome = await stopFailed(id, CODES.WATCHDOG, reason, "watchdog");
      if (!outcome) return null;
      notify("Modul " + id + " dihentikan otomatis setelah gagal berulang.", {
        type: "error"
      });
      return outcome;
    }

    function reportError(id, error) {
      if (!watchdog) {
        return { ok: false, code: CODES.UNAVAILABLE, count: 0, tripped: false };
      }
      const moduleId = text(id);
      if (!moduleId || !runtimes.has(moduleId)) {
        return { ok: false, code: CODES.NOT_FOUND, count: 0, tripped: false };
      }
      return watchdog.report(moduleId, error);
    }

    function stopHealthTimer() {
      if (healthTimer != null && timers) {
        try {
          timers.clearTimeout(healthTimer);
        } catch (error) {
          /* Abaikan. */
        }
      }
      healthTimer = null;
    }

    function scheduleHealth() {
      if (healthTimer != null || !timers || !healthIntervalMs || !runtimes.size) {
        return;
      }
      healthTimer = timers.setTimeout(function () {
        healthTimer = null;
        checkHealth().catch(function () {
          /* Pemeriksaan berikutnya tetap dijadwalkan. */
        }).then(function () {
          if (runtimes.size) scheduleHealth();
        });
      }, healthIntervalMs);
    }

    // Satu putaran pemeriksaan. Kegagalan dihitung berurutan; setelah ambang
    // tercapai runtime dihentikan dengan status `failed`, bukan di-restart.
    // Saat tab tersembunyi pemeriksaan dilewati agar timer iframe yang
    // di-throttle peramban tidak dianggap beku.
    async function checkHealth() {
      if (isHidden()) {
        return {
          ok: true,
          code: CODES.OK,
          skipped: "hidden",
          checked: 0,
          failed: []
        };
      }
      const entries = Array.from(runtimes.entries());
      const failed = [];
      for (let index = 0; index < entries.length; index += 1) {
        const id = entries[index][0];
        const runtime = entries[index][1];
        if (!runtimes.has(id)) continue;
        let outcome = { ok: true, code: CODES.OK, message: "" };
        if (runtime && typeof runtime.health === "function") {
          try {
            outcome = await runtime.health(healthTimeoutMs);
          } catch (error) {
            outcome = {
              ok: false,
              code: CODES.HEALTH,
              message: text(error && error.message) || "Pemeriksaan kesehatan gagal."
            };
          }
        }
        if (outcome && outcome.ok) {
          healthFailures.delete(id);
          continue;
        }
        const count = (healthFailures.get(id) || 0) + 1;
        healthFailures.set(id, count);
        const message =
          text(outcome && (outcome.message || outcome.reason)) ||
          "Modul tidak merespons pemeriksaan kesehatan.";
        failed.push({ id: id, count: count, message: message });
        if (count >= healthFailureLimit) {
          const reason =
            "Dihentikan otomatis setelah " +
            count +
            " pemeriksaan kesehatan gagal: " +
            message;
          await stopFailed(id, CODES.HEALTH, reason, "health");
          notify("Modul " + id + " dihentikan otomatis karena tidak merespons.", {
            type: "error"
          });
        }
      }
      return {
        ok: failed.length === 0,
        code: failed.length ? CODES.HEALTH : CODES.OK,
        checked: entries.length,
        failed: failed
      };
    }

    async function persist(record) {
      if (!record) return { ok: false, code: CODES.INVALID_STATE, reason: "Record kosong." };
      try {
        return await registry.updateRecord(record);
      } catch (error) {
        return {
          ok: false,
          code: CODES.STORAGE_FAILED,
          reason: text(error && error.message) || "Gagal menyimpan status modul."
        };
      }
    }

    async function loadModule(id) {
      try {
        return await registry.get(id);
      } catch (error) {
        return {
          ok: false,
          code: CODES.STORAGE_FAILED,
          reason: text(error && error.message) || "Gagal membaca modul."
        };
      }
    }

    async function start(input) {
      const id = text(
        typeof input === "string"
          ? input
          : input && (input.id || (input.manifest && input.manifest.id))
      );
      if (!id) return failure(CODES.INVALID_OPTIONS, "ID modul wajib diisi.");

      const existing = runtimes.get(id);
      if (existing) {
        return {
          ok: true,
          code: CODES.OK,
          reason: "",
          message: "",
          module: null,
          runtime: existing,
          record: existing.record,
          already: true
        };
      }
      if (pending.has(id)) {
        return failure(CODES.BUSY, "Modul sedang dijalankan.");
      }
      if (runtimes.size >= maxActive) {
        return failure(
          CODES.LIMIT,
          "Maksimum " + maxActive + " modul bisa berjalan bersamaan."
        );
      }

      if (watchdog) watchdog.reset(id);
      pending.add(id);
      try {
        const loaded = await loadModule(id);
        if (!loaded || !loaded.ok) {
          return failure(
            (loaded && loaded.code) || CODES.NOT_FOUND,
            (loaded && loaded.reason) || "Modul tidak ditemukan."
          );
        }
        const module = loaded.module;
        let record = module.record;

        if (STARTABLE.indexOf(record.state) < 0) {
          if (RECOVERABLE.indexOf(record.state) < 0) {
            return failure(
              CODES.INVALID_STATE,
              "State modul tidak bisa dijalankan: " + text(record.state) + "."
            );
          }
          const moved = lifecycle.transition(record, lifecycle.STATES.DISABLED, {
            note: "pemulihan sesi"
          });
          if (!moved.ok) {
            return failure(CODES.INVALID_STATE, moved.reason || "State modul tidak bisa dipulihkan.");
          }
          record = moved.record;
          const saved = await persist(record);
          if (!saved || !saved.ok) {
            return failure(
              (saved && saved.code) || CODES.STORAGE_FAILED,
              (saved && saved.reason) || "Gagal memulihkan status modul."
            );
          }
        }

        let runtime;
        try {
          runtime = runtimeFactory({
            manifest: module.manifest,
            record: record,
            source: module.source,
            grants: module.grants,
            backend: backend,
            onChange: function (next) {
              persist(next).catch(function () {});
            },
            onRuntimeError: function (error) {
              reportError(id, error);
            }
          });
        } catch (error) {
          runtime = null;
        }
        if (!runtime) return failure(CODES.UNAVAILABLE, "Runtime modul tidak bisa dibuat.");

        let started;
        try {
          started = await runtime.start();
        } catch (error) {
          started = { ok: false, message: text(error && error.message) };
        }
        if (!started || !started.ok) {
          // Simpan state failed secara eksplisit; onChange runtime bersifat
          // fire-and-forget dan tidak dijamin selesai sebelum halaman lanjut.
          const failedRecord = started && started.record ? started.record : runtime.record;
          if (failedRecord && failedRecord.state === lifecycle.STATES.FAILED) {
            await persist(failedRecord);
          }
          notify("Modul gagal dijalankan.", { type: "error" });
          return {
            ok: false,
            code: CODES.START_FAILED,
            reason:
              (started && (started.message || started.reason)) ||
              (started && started.record && started.record.error) ||
              "Modul gagal dijalankan.",
            message: (started && (started.message || started.reason)) || "Modul gagal dijalankan.",
            module: module,
            runtime: null,
            record: failedRecord || record
          };
        }

        runtimes.set(id, runtime);
        scheduleHealth();
        emit();
        return {
          ok: true,
          code: CODES.OK,
          reason: "",
          message: "",
          module: module,
          runtime: runtime,
          record: runtime.record
        };
      } finally {
        pending.delete(id);
      }
    }

    async function stop(id) {
      const moduleId = text(id);
      if (!moduleId) return failure(CODES.INVALID_OPTIONS, "ID modul wajib diisi.");
      if (watchdog) watchdog.reset(moduleId);
      healthFailures.delete(moduleId);

      const runtime = runtimes.get(moduleId);
      if (runtime) {
        let outcome = null;
        try {
          outcome = runtime.stop();
        } catch (error) {
          outcome = null;
        }
        runtimes.delete(moduleId);
        if (runtimes.size === 0) stopHealthTimer();
        const record = (outcome && outcome.record) || runtime.record || null;
        const saved = record ? await persist(record) : null;
        emit();
        if (saved && !saved.ok) {
          return failure(
            (saved && saved.code) || CODES.STORAGE_FAILED,
            (saved && saved.reason) || "Gagal menyimpan status modul."
          );
        }
        return { ok: true, code: CODES.OK, reason: "", message: "", record: record, runtime: null };
      }

      // Tidak ada runtime di sesi ini: rapikan record yang tertinggal.
      if (runtimes.size === 0) stopHealthTimer();
      const loaded = await loadModule(moduleId);
      if (!loaded || !loaded.ok) {
        return failure(
          (loaded && loaded.code) || CODES.NOT_FOUND,
          (loaded && loaded.reason) || "Modul tidak ditemukan."
        );
      }
      const record = loaded.module.record;
      if (RECOVERABLE.indexOf(record.state) >= 0) {
        const moved = lifecycle.transition(record, lifecycle.STATES.DISABLED, {
          note: "tanpa runtime"
        });
        if (moved.ok) {
          const saved = await persist(moved.record);
          if (!saved || !saved.ok) {
            return failure(
              (saved && saved.code) || CODES.STORAGE_FAILED,
              (saved && saved.reason) || "Gagal menyimpan status modul."
            );
          }
          return { ok: true, code: CODES.OK, reason: "", message: "", record: moved.record, runtime: null };
        }
      }
      return {
        ok: true,
        code: CODES.OK,
        reason: "",
        message: "",
        record: record,
        runtime: null,
        already: true
      };
    }

    async function stopAll() {
      const ids = Array.from(runtimes.keys());
      for (let index = 0; index < ids.length; index += 1) {
        await stop(ids[index]);
      }
      return { ok: true, code: CODES.OK, stopped: ids };
    }

    async function recover() {
      let listed;
      try {
        listed = await registry.list();
      } catch (error) {
        return failure(CODES.STORAGE_FAILED, "Gagal membaca daftar modul.");
      }
      if (!listed || !listed.ok) {
        return failure(
          (listed && listed.code) || CODES.STORAGE_FAILED,
          (listed && listed.reason) || "Gagal membaca daftar modul."
        );
      }
      const fixed = [];
      const modules = Array.isArray(listed.modules) ? listed.modules : [];
      for (let index = 0; index < modules.length; index += 1) {
        const module = modules[index];
        const record = module.record;
        if (RECOVERABLE.indexOf(record.state) < 0) continue;
        if (runtimes.has(module.id)) continue;
        const moved = lifecycle.transition(record, lifecycle.STATES.DISABLED, {
          note: "pemulihan setelah muat ulang"
        });
        if (!moved.ok) continue;
        const saved = await persist(moved.record);
        if (saved && saved.ok) fixed.push(module.id);
      }
      return { ok: true, code: CODES.OK, fixed: fixed };
    }

    async function autoStart() {
      let listed;
      try {
        listed = await registry.list();
      } catch (error) {
        return failure(CODES.STORAGE_FAILED, "Gagal membaca daftar modul.");
      }
      if (!listed || !listed.ok) {
        return failure(
          (listed && listed.code) || CODES.STORAGE_FAILED,
          (listed && listed.reason) || "Gagal membaca daftar modul."
        );
      }
      const started = [];
      const failed = [];
      const skipped = [];
      const modules = (Array.isArray(listed.modules) ? listed.modules : []).filter(
        function (module) {
          return module.autoStart === true;
        }
      );
      for (let index = 0; index < modules.length; index += 1) {
        const module = modules[index];
        if (module.record.state === lifecycle.STATES.PERMISSION_PENDING) {
          skipped.push({ id: module.id, reason: "permission" });
          continue;
        }
        if (
          STARTABLE.indexOf(module.record.state) < 0 &&
          RECOVERABLE.indexOf(module.record.state) < 0
        ) {
          skipped.push({ id: module.id, reason: "state" });
          continue;
        }
        if (runtimes.size >= maxActive) {
          skipped.push({ id: module.id, reason: "limit" });
          continue;
        }
        const outcome = await start(module.id);
        if (outcome.ok) {
          started.push(module.id);
        } else {
          failed.push({ id: module.id, reason: outcome.reason || outcome.message || "" });
        }
      }
      return { ok: true, code: CODES.OK, started: started, failed: failed, skipped: skipped };
    }

    async function setAutoStart(id, enabled) {
      if (!registry || typeof registry.setAutoStart !== "function") {
        return failure(CODES.UNAVAILABLE, "Preferensi modul tidak didukung.");
      }
      try {
        return await registry.setAutoStart(text(id), enabled === true);
      } catch (error) {
        return failure(
          CODES.STORAGE_FAILED,
          text(error && error.message) || "Gagal menyimpan preferensi modul."
        );
      }
    }

    async function destroy() {
      await stopAll();
      stopHealthTimer();
      healthFailures.clear();
      if (watchdog && typeof watchdog.clear === "function") watchdog.clear();
      listeners.clear();
      pending.clear();
    }

    return {
      VERSION: VERSION,
      CODES: CODES,
      MAX_ACTIVE: maxActive,
      HARD_MAX_ACTIVE: HARD_MAX_ACTIVE,
      count: count,
      isActive: isActive,
      activeIds: activeIds,
      getRuntime: getRuntime,
      subscribe: subscribe,
      start: start,
      stop: stop,
      stopAll: stopAll,
      recover: recover,
      autoStart: autoStart,
      setAutoStart: setAutoStart,
      reportError: reportError,
      checkHealth: checkHealth,
      destroy: destroy,
      runtimes: runtimes,
      watchdog: watchdog
    };
  }

  let shared = null;

  function sharedManager(options) {
    if (!shared) shared = create(options);
    return shared;
  }

  function resetShared() {
    shared = null;
  }

  AM.ModuleRuntimeManager = {
    VERSION: VERSION,
    DEFAULT_MAX_ACTIVE: DEFAULT_MAX_ACTIVE,
    HARD_MAX_ACTIVE: HARD_MAX_ACTIVE,
    DEFAULT_HEALTH_INTERVAL_MS: DEFAULT_HEALTH_INTERVAL_MS,
    MAX_HEALTH_INTERVAL_MS: MAX_HEALTH_INTERVAL_MS,
    DEFAULT_HEALTH_TIMEOUT_MS: DEFAULT_HEALTH_TIMEOUT_MS,
    DEFAULT_HEALTH_FAILURE_LIMIT: DEFAULT_HEALTH_FAILURE_LIMIT,
    CODES: CODES,
    create: create,
    shared: sharedManager,
    resetShared: resetShared
  };
})(window.AM = window.AM || {});
