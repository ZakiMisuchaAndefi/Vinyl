// SPDX-License-Identifier: GPL-3.0-or-later
/* ==========================================================================
   module-runtime.js — penghubung lifecycle, jembatan RPC, dan sandbox modul
   (Phase 3).

   Runtime adalah satu-satunya tempat yang mengubah state modul menjadi
   `starting`, `ready`, `failed`, atau `disabled` sambil mengelola sumber daya
   sandbox:

   1. transisi record lifecycle ke `starting`;
   2. buat `AM.ModuleBridge` (handler RPC) dan `AM.ModuleLoader` (iframe);
   3. tunggu `loader.ready`, lalu uji kanal dengan `ping`;
   4. transisi ke `ready` hanya bila keduanya berhasil;
   5. jawab health check manager lewat ping ke sandbox;
   6. hancurkan loader/jembatan saat gagal atau dihentikan.

   Runtime tidak memilih modul, tidak meminta permission, dan tidak menyimpan
   record. Pemanggil memberi record hasil installer dan menerima record baru
   lewat `onChange` untuk dipersistensikan.
   ========================================================================== */

(function (AM) {
  "use strict";

  const VERSION = 1;
  const DEFAULT_PING_ID = "runtime-ping";
  const STARTABLE = Object.freeze(["installed", "disabled", "failed"]);

  const CODES = Object.freeze({
    OK: "ok",
    INVALID_OPTIONS: "invalid-options",
    INVALID_STATE: "invalid-state",
    UNAVAILABLE: "unavailable",
    MODULE_ERROR: "module-error",
    PING_FAILED: "ping-failed",
    WATCHDOG: "watchdog",
    STOPPED: "stopped"
  });

  function isPlainObject(value) {
    return !!value && typeof value === "object" && !Array.isArray(value);
  }

  function text(value) {
    return String(value == null ? "" : value).trim();
  }

  function clip(value, max) {
    const raw = text(value);
    return raw.length > max ? raw.slice(0, max) : raw;
  }

  function errorOf(code, message) {
    const error = new Error(clip(message, 300) || "Modul gagal dijalankan.");
    error.code = clip(code, 80) || CODES.MODULE_ERROR;
    return error;
  }

  function defaultBackend(sourceWindow) {
    try {
      const storage = sourceWindow && sourceWindow.localStorage;
      if (
        storage &&
        typeof storage.getItem === "function" &&
        typeof storage.setItem === "function" &&
        typeof storage.removeItem === "function"
      ) {
        return storage;
      }
    } catch (error) {
      /* Akses localStorage bisa diblokir; modul berjalan tanpa penyimpanan. */
    }
    return null;
  }

  function create(options) {
    const opts = isPlainObject(options) ? options : {};
    const lifecycle = AM.ModuleLifecycle;
    const loaderFactory = typeof opts.loaderFactory === "function"
      ? opts.loaderFactory
      : AM.ModuleLoader && typeof AM.ModuleLoader.create === "function"
        ? AM.ModuleLoader.create
        : null;
    const bridgeFactory = typeof opts.bridgeFactory === "function"
      ? opts.bridgeFactory
      : AM.ModuleBridge && typeof AM.ModuleBridge.create === "function"
        ? AM.ModuleBridge.create
        : null;

    const manifest = isPlainObject(opts.manifest) ? opts.manifest : null;
    const source = typeof opts.source === "string" ? opts.source : "";
    const sourceDocument =
      opts.document || (typeof document !== "undefined" ? document : null);
    const sourceWindow = opts.window || (typeof window !== "undefined" ? window : null);

    if (!lifecycle || !loaderFactory || !bridgeFactory) return null;
    if (!manifest || !text(manifest.id)) return null;
    if (!source) return null;

    const moduleId = text(manifest.id);
    let record = opts.record
      ? lifecycle.restore(opts.record)
      : null;
    if (!record || text(record.moduleId) !== moduleId) return null;
    if (STARTABLE.indexOf(record.state) < 0) return null;

    const backend =
      opts.backend !== undefined ? opts.backend : defaultBackend(sourceWindow);
    const onChange =
      typeof opts.onChange === "function" ? opts.onChange : function () {};

    let phase = "idle";
    let stopped = false;
    let loader = null;
    let bridge = null;

    function notify() {
      try {
        onChange(record);
      } catch (error) {
        /* Callback penyimpanan tidak boleh menghentikan runtime. */
      }
    }

    function move(next, meta) {
      const outcome = lifecycle.transition(record, next, meta);
      if (!outcome.ok) return outcome;
      record = outcome.record;
      notify();
      return outcome;
    }

    function cleanup() {
      if (loader && typeof loader.destroy === "function") {
        try {
          loader.destroy();
        } catch (error) {
          /* Abaikan. */
        }
      }
      loader = null;
      if (bridge && typeof bridge.destroy === "function") {
        try {
          bridge.destroy();
        } catch (error) {
          /* Abaikan. */
        }
      }
      bridge = null;
    }

    function failWith(code, message) {
      const failure = errorOf(code, message);
      if (!stopped && record.state === lifecycle.STATES.STARTING) {
        move(lifecycle.STATES.FAILED, {
          error: failure.message,
          note: failure.code
        });
      }
      phase = stopped ? "stopped" : "failed";
      cleanup();
      return {
        ok: false,
        code: failure.code,
        message: failure.message,
        record: record
      };
    }

    async function verifyPing(readyResult) {
      const host = readyResult && readyResult.host ? readyResult.host : null;
      const iframe = readyResult && readyResult.iframe ? readyResult.iframe : null;
      const target = iframe && iframe.contentWindow ? iframe.contentWindow : null;
      if (!host || typeof host.handleEvent !== "function" || !target) {
        return { ok: false, code: CODES.UNAVAILABLE, message: "Kanal RPC tidak siap." };
      }
      let outcome;
      try {
        outcome = await host.handleEvent({
          source: target,
          data: {
            version: 1,
            type: "request",
            id: DEFAULT_PING_ID,
            method: "ping",
            params: {},
            token: loader && loader.token
          }
        });
      } catch (error) {
        return {
          ok: false,
          code: CODES.PING_FAILED,
          message: clip(error && error.message, 200) || "Ping modul gagal."
        };
      }
      if (!outcome || !outcome.handled || !outcome.ok) {
        return {
          ok: false,
          code: CODES.PING_FAILED,
          message: "Kanal RPC modul tidak menjawab ping."
        };
      }
      return { ok: true, code: CODES.OK, message: "" };
    }

    async function start() {
      if (phase !== "idle" || stopped) {
        return {
          ok: false,
          code: CODES.INVALID_STATE,
          message: "Modul sudah dijalankan atau dihentikan.",
          record: record
        };
      }

      const started = move(lifecycle.STATES.STARTING, { note: "runtime" });
      if (!started.ok) {
        phase = "failed";
        return {
          ok: false,
          code: CODES.INVALID_STATE,
          message: started.reason,
          record: record
        };
      }
      phase = "starting";

      bridge = bridgeFactory({
        manifest: manifest,
        backend: backend,
        quotaBytes: opts.quotaBytes,
        fetchImpl: opts.fetchImpl
      });
      if (!bridge || !bridge.handlers) {
        return failWith(CODES.UNAVAILABLE, "Jembatan modul tidak tersedia.");
      }

      loader = loaderFactory({
        manifest: manifest,
        grants: opts.grants,
        source: source,
        handlers: bridge.handlers,
        document: sourceDocument,
        window: sourceWindow,
        mount: opts.mount,
        timers: opts.timers,
        readyTimeoutMs: opts.readyTimeoutMs,
        timeoutMs: opts.timeoutMs,
        origin: opts.origin,
        targetOrigin: opts.targetOrigin,
        logger: opts.logger,
        onRuntimeError: function (error) {
          if (typeof opts.onRuntimeError !== "function") return;
          try {
            opts.onRuntimeError(error);
          } catch (callbackError) {
            /* Watchdog tidak boleh menghentikan loader. */
          }
        }
      });
      if (!loader || typeof loader.ready !== "object") {
        return failWith(CODES.UNAVAILABLE, "Loader sandbox tidak tersedia.");
      }

      let readyResult;
      try {
        readyResult = await loader.ready;
      } catch (error) {
        if (stopped) {
          return {
            ok: false,
            code: CODES.STOPPED,
            message: "Modul dihentikan saat mulai.",
            record: record
          };
        }
        return failWith(
          clip(error && error.code, 80) || CODES.MODULE_ERROR,
          (error && error.message) || "Modul gagal dimuat."
        );
      }

      if (stopped) {
        return {
          ok: false,
          code: CODES.STOPPED,
          message: "Modul dihentikan saat mulai.",
          record: record
        };
      }

      const ping = await verifyPing(readyResult);
      if (stopped) {
        return {
          ok: false,
          code: CODES.STOPPED,
          message: "Modul dihentikan saat mulai.",
          record: record
        };
      }
      if (!ping.ok) {
        return failWith(ping.code, ping.message);
      }

      const ready = move(lifecycle.STATES.READY, { note: "ping" });
      if (!ready.ok) {
        return failWith(CODES.INVALID_STATE, ready.reason);
      }
      phase = "ready";
      return { ok: true, code: CODES.OK, message: "", record: record };
    }

    // Pemeriksaan kesehatan runtime aktif. Loader yang mengatur timeout; bila
    // sandbox membeku tanpa melempar error, ping tidak akan dijawab dan hasil
    // `ok: false` diteruskan ke manager untuk dihitung.
    function health(timeoutMs) {
      if (phase !== "ready" || stopped) {
        return Promise.resolve({
          ok: false,
          code: CODES.INVALID_STATE,
          message: "Runtime belum siap diperiksa."
        });
      }
      if (!loader || typeof loader.ping !== "function") {
        return Promise.resolve({
          ok: false,
          code: CODES.UNAVAILABLE,
          message: "Pemeriksaan kesehatan sandbox tidak tersedia."
        });
      }
      try {
        return Promise.resolve(loader.ping(timeoutMs));
      } catch (error) {
        return Promise.resolve({
          ok: false,
          code: CODES.PING_FAILED,
          message: clip(error && error.message, 200) || "Pemeriksaan kesehatan gagal."
        });
      }
    }

    function stop() {
      if (stopped) {
        return { ok: false, code: CODES.STOPPED, record: record };
      }
      stopped = true;
      cleanup();
      if (record.state !== lifecycle.STATES.DISABLED) {
        const outcome = move(lifecycle.STATES.DISABLED, { note: "runtime-stop" });
        if (!outcome.ok) {
          phase = "stopped";
          return { ok: false, code: CODES.INVALID_STATE, message: outcome.reason, record: record };
        }
      }
      phase = "stopped";
      return { ok: true, code: CODES.OK, record: record };
    }

    // Dipakai watchdog: hentikan runtime dan simpan `failed`, bukan `disabled`.
    // Transisi dari `ready`/`starting` ke `failed` diizinkan lifecycle; state
    // lain ditolak dengan aman tanpa melempar.
    function fail(code, message, note) {
      if (stopped) {
        return { ok: false, code: CODES.STOPPED, message: "Modul sudah dihentikan.", record: record };
      }
      const failure = errorOf(code || CODES.WATCHDOG, message || "Modul dihentikan.");
      const outcome = lifecycle.transition(record, lifecycle.STATES.FAILED, {
        error: failure.message,
        note: note || "watchdog"
      });
      if (outcome.ok) {
        record = outcome.record;
        notify();
      }
      stopped = true;
      phase = "failed";
      cleanup();
      return {
        ok: false,
        code: failure.code,
        message: failure.message,
        record: record
      };
    }

    return {
      moduleId: moduleId,
      VERSION: VERSION,
      CODES: CODES,
      start: start,
      stop: stop,
      fail: fail,
      health: health,
      destroy: stop,
      get record() {
        return record;
      },
      get phase() {
        return phase;
      },
      get loader() {
        return loader;
      },
      get bridge() {
        return bridge;
      }
    };
  }

  AM.ModuleRuntime = {
    VERSION: VERSION,
    STARTABLE: STARTABLE,
    CODES: CODES,
    create: create
  };
})(window.AM = window.AM || {});
