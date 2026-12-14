// SPDX-License-Identifier: GPL-3.0-or-later
/* ==========================================================================
   module-loader.js — pembuat iframe sandbox dan pembuka kanal RPC (Phase 3).

   Loader adalah bagian halaman tepercaya yang:
   1. membuat iframe `sandbox="allow-scripts"` tanpa `allow-same-origin`;
   2. menulis dokumen srcdoc kecil dengan CSP ketat;
   3. membuat `AM.ModuleHost` untuk kanal pesan;
   4. mengirim boot berisi kode modul setelah runtime siap;
   5. menunggu `vinyl-module-ready` atau melaporkan kegagalan;
   6. menyediakan `ping()` untuk health check host -> sandbox dengan timeout.

   Loader tidak mengekstrak ZIP dan tidak memvalidasi isi paket. Pemanggil wajib
   memakai `AM.ModulePackage`/`AM.ModuleInstaller` lebih dulu dan hanya
   menyerahkan entry point yang sudah lolos validasi. Kode modul tetap dianggap
   tidak tepercaya.
   ========================================================================== */

(function (AM) {
  "use strict";

  const VERSION = 1;
  const BOOT_TYPE = "vinyl-module-boot";
  const DESTROY_TYPE = "vinyl-module-destroy";
  const READY_TYPE = "vinyl-module-ready";
  const ERROR_TYPE = "vinyl-module-error";
  const RUNTIME_ERROR_TYPE = "vinyl-runtime-error";
  const SANDBOX_READY_TYPE = "vinyl-sandbox-ready";
  const PING_TYPE = "vinyl-sandbox-ping";
  const PONG_TYPE = "vinyl-sandbox-pong";
  const DEFAULT_RUNTIME_PATH = "/js/module-sandbox.js";
  const DEFAULT_READY_TIMEOUT_MS = 10000;
  const MAX_READY_TIMEOUT_MS = 60000;
  const DEFAULT_PING_TIMEOUT_MS = 5000;
  const MAX_PING_TIMEOUT_MS = 60000;
  const MAX_SOURCE_CHARS = 5 * 1024 * 1024;
  const MAX_ERROR_LENGTH = 200;
  const RUNTIME_PATH_RE = /^\/[A-Za-z0-9._\/-]+$/;

  const SANDBOX_CSP = [
    "default-src 'none'",
    "script-src 'self' blob:",
    "connect-src 'none'",
    "img-src 'none'",
    "style-src 'none'",
    "frame-src 'none'",
    "media-src 'none'",
    "font-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'"
  ].join("; ");

  const CODES = Object.freeze({
    OK: "ok",
    READY_TIMEOUT: "ready-timeout",
    MODULE_ERROR: "module-error",
    INVALID_BOOT: "invalid-boot",
    DESTROYED: "destroyed",
    HEALTH_TIMEOUT: "health-timeout",
    UNAVAILABLE: "unavailable"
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

  function timeoutOf(value) {
    if (typeof value !== "number" || !isFinite(value) || value < 0) {
      return DEFAULT_READY_TIMEOUT_MS;
    }
    return Math.min(Math.floor(value), MAX_READY_TIMEOUT_MS);
  }

  function pingTimeoutOf(value) {
    if (typeof value !== "number" || !isFinite(value) || value <= 0) {
      return DEFAULT_PING_TIMEOUT_MS;
    }
    return Math.min(Math.floor(value), MAX_PING_TIMEOUT_MS);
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
      // Panggil global tanpa menjadikannya method objek lain. Di browser,
      // `obj.setTimeout(...)` memicu "Illegal invocation" karena `this` salah.
      return {
        setTimeout: function (callback, delay) {
          return setTimeout(callback, delay);
        },
        clearTimeout: function (id) {
          return clearTimeout(id);
        }
      };
    }
    return null;
  }

  function runtimePathOf(value) {
    const candidate = text(value) || DEFAULT_RUNTIME_PATH;
    if (!RUNTIME_PATH_RE.test(candidate) || candidate.indexOf("..") >= 0) {
      return DEFAULT_RUNTIME_PATH;
    }
    return candidate;
  }

  function escapeAttribute(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/"/g, "&quot;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }

  function sandboxDocument(runtimePath) {
    return (
      "<!doctype html><html><head><meta charset=\"utf-8\">" +
      "<meta http-equiv=\"Content-Security-Policy\" content=\"" +
      escapeAttribute(SANDBOX_CSP) +
      "\"></head><body>" +
      "<script src=\"" +
      escapeAttribute(runtimePathOf(runtimePath)) +
      "\"></script>" +
      "</body></html>"
    );
  }

  function generateToken(source) {
    const cryptoObject = source && source.crypto;
    if (cryptoObject && typeof cryptoObject.getRandomValues === "function") {
      try {
        const bytes = new Uint8Array(16);
        cryptoObject.getRandomValues(bytes);
        let token = "";
        for (let index = 0; index < bytes.length; index += 1) {
          token += (bytes[index] + 0x100).toString(16).slice(1);
        }
        return token;
      } catch (error) {
        /* Jatuh ke cadangan di bawah. */
      }
    }
    return (
      "m" +
      Math.random().toString(36).slice(2) +
      Date.now().toString(36)
    ).slice(0, 32);
  }

  function publicManifest(manifest) {
    return {
      id: text(manifest.id),
      name: text(manifest.name),
      version: text(manifest.version),
      apiVersion: text(manifest.apiVersion)
    };
  }

  function loggerOf(options, manifest) {
    if (
      options.logger &&
      typeof options.logger === "object" &&
      typeof options.logger.info === "function"
    ) {
      return options.logger;
    }
    if (
      AM.ModuleLog &&
      manifest &&
      text(manifest.id)
    ) {
      if (typeof AM.ModuleLog.loggerFor === "function") {
        return AM.ModuleLog.loggerFor(text(manifest.id), { minLevel: "info" });
      }
      if (typeof AM.ModuleLog.createLogger === "function") {
        return AM.ModuleLog.createLogger(text(manifest.id), { minLevel: "info" });
      }
    }
    return null;
  }

  function create(options) {
    const opts = isPlainObject(options) ? options : {};
    const hostFactory = AM.ModuleHost;
    const doc = opts.document || (typeof document !== "undefined" ? document : null);
    // Hanya jatuh ke `window` global bila benar-benar punya addEventListener.
    // Ini mencegah loader "berhasil" di lingkungan yang bukan browser.
    const fallbackWindow =
      typeof window !== "undefined" &&
      window &&
      typeof window.addEventListener === "function"
        ? window
        : null;
    const hostWindow = opts.window || fallbackWindow;
    if (!hostFactory || !doc || !hostWindow) return null;

    const manifest = isPlainObject(opts.manifest) ? opts.manifest : null;
    const source = typeof opts.source === "string" ? opts.source : "";
    if (!manifest || !text(manifest.id) || !source) return null;
    if (source.length > MAX_SOURCE_CHARS) return null;
    if (typeof doc.createElement !== "function") return null;

    const mount = opts.mount || doc.body;
    if (!mount || typeof mount.appendChild !== "function") return null;

    const token =
      typeof opts.token === "string" && opts.token && opts.token.length <= 128
        ? opts.token
        : generateToken(hostWindow);
    const timers = timersOf(opts);
    const readyTimeoutMs = timeoutOf(opts.readyTimeoutMs);
    const logger = loggerOf(opts, manifest);
    const runtimePath = runtimePathOf(opts.runtimePath);
    const onRuntimeError =
      typeof opts.onRuntimeError === "function" ? opts.onRuntimeError : null;

    let state = "created";
    let booted = false;
    let settled = false;
    let readyTimer = null;
    let finishReady = null;
    let failReady = null;
    let removeFrame = null;
    let removeLoad = null;
    let pingSequence = 0;
    const pings = new Map();

    const ready = new Promise(function (resolve, reject) {
      finishReady = resolve;
      failReady = reject;
    });

    function log(level, message, detail) {
      if (!logger) return;
      const method = logger[level];
      if (typeof method !== "function") return;
      try {
        method.call(logger, message, detail);
      } catch (error) {
        /* Logging tidak boleh menghentikan loader. */
      }
    }

    function errorOf(code, message) {
      const error = new Error(clip(message, MAX_ERROR_LENGTH) || "Modul gagal dimuat.");
      error.code = clip(code, 80) || CODES.MODULE_ERROR;
      return error;
    }

    function frameWindow() {
      return frame && frame.contentWindow ? frame.contentWindow : null;
    }

    function sendBoot() {
      if (booted || settled || state === "failed" || state === "destroyed") return false;
      const target = frameWindow();
      if (!target || typeof target.postMessage !== "function") return false;
      booted = true;
      state = "booting";
      try {
        target.postMessage(
          {
            version: VERSION,
            type: BOOT_TYPE,
            token: token,
            moduleId: text(manifest.id),
            manifest: publicManifest(manifest),
            source: source
          },
          "*"
        );
        log("info", "Modul dikirim ke sandbox.", { moduleId: text(manifest.id) });
        return true;
      } catch (error) {
        booted = false;
        fail(CODES.INVALID_BOOT, "Kode modul tidak bisa dikirim ke sandbox.");
        return false;
      }
    }

    function clearReadyTimer() {
      if (readyTimer != null && timers) {
        try {
          timers.clearTimeout(readyTimer);
        } catch (error) {
          /* Abaikan. */
        }
      }
      readyTimer = null;
    }

    function cancelPings(code, message) {
      Array.from(pings.keys()).forEach(function (id) {
        const entry = pings.get(id);
        if (!entry) return;
        try {
          entry.finish({ ok: false, code: code, message: message });
        } catch (error) {
          /* Abaikan. */
        }
      });
      pings.clear();
    }

    // Ping host -> sandbox untuk mendeteksi iframe yang membeku. Timeout
    // dihitung di sini agar pemanggil tidak perlu timer sendiri.
    function ping(timeoutMs) {
      if (state !== "ready") {
        return Promise.resolve({
          ok: false,
          code: CODES.UNAVAILABLE,
          message: "Sandbox belum siap diping."
        });
      }
      const target = frameWindow();
      if (!target || typeof target.postMessage !== "function") {
        return Promise.resolve({
          ok: false,
          code: CODES.UNAVAILABLE,
          message: "Jendela sandbox tidak tersedia."
        });
      }
      if (!timers) {
        return Promise.resolve({
          ok: false,
          code: CODES.UNAVAILABLE,
          message: "Timer tidak tersedia untuk batas ping."
        });
      }

      const limit = pingTimeoutOf(timeoutMs);
      pingSequence += 1;
      const id = "p" + pingSequence;
      return new Promise(function (resolve) {
        const entry = { timer: null, finish: null };
        function finish(result) {
          if (pings.get(id) !== entry) return;
          pings.delete(id);
          if (entry.timer != null && timers) {
            try {
              timers.clearTimeout(entry.timer);
            } catch (error) {
              /* Abaikan. */
            }
          }
          entry.timer = null;
          resolve(result);
        }
        entry.finish = finish;
        pings.set(id, entry);
        entry.timer = timers.setTimeout(function () {
          finish({
            ok: false,
            code: CODES.HEALTH_TIMEOUT,
            message: "Sandbox tidak menjawab dalam " + limit + " ms."
          });
        }, limit);
        try {
          target.postMessage(
            { version: VERSION, type: PING_TYPE, token: token, id: id },
            "*"
          );
        } catch (error) {
          finish({
            ok: false,
            code: CODES.UNAVAILABLE,
            message: "Ping sandbox tidak bisa dikirim."
          });
        }
      });
    }

    function detach() {
      if (removeLoad) {
        try {
          removeLoad();
        } catch (error) {
          /* Abaikan. */
        }
        removeLoad = null;
      }
      if (removeFrame && typeof removeFrame === "function") {
        try {
          removeFrame();
        } catch (error) {
          /* Abaikan. */
        }
      }
      removeFrame = null;
      if (host && typeof host.destroy === "function") {
        try {
          host.destroy();
        } catch (error) {
          /* Abaikan. */
        }
      }
      if (frame && frame.parentNode && typeof frame.parentNode.removeChild === "function") {
        try {
          frame.parentNode.removeChild(frame);
        } catch (error) {
          /* Abaikan. */
        }
      }
      if (frame && typeof frame.remove === "function") {
        try {
          frame.remove();
        } catch (error) {
          /* Abaikan. */
        }
      }
    }

    function finish() {
      if (settled) return;
      settled = true;
      state = "ready";
      clearReadyTimer();
      log("info", "Modul siap.", { moduleId: text(manifest.id) });
      finishReady({
        moduleId: text(manifest.id),
        manifest: publicManifest(manifest),
        iframe: frame,
        host: host
      });
    }

    function fail(code, message) {
      if (settled) return;
      settled = true;
      state = "failed";
      clearReadyTimer();
      cancelPings(CODES.DESTROYED, "Sandbox gagal sebelum ping dijawab.");
      detach();
      const error = errorOf(code, message);
      log("warn", "Modul gagal dimuat.", { code: error.code, message: error.message });
      failReady(error);
    }

    function onMessage(event) {
      if (!frameWindow() || event.source !== frameWindow()) return;
      const data = event.data;
      if (!isPlainObject(data) || data.version !== VERSION) return;

      if (data.type === PONG_TYPE) {
        if (typeof data.token !== "string" || data.token !== token) return;
        const entry = pings.get(text(data.id));
        if (!entry) return;
        entry.finish({ ok: true, code: CODES.OK, message: "" });
        return;
      }
      if (data.type === SANDBOX_READY_TYPE) {
        state = state === "created" ? "starting" : state;
        sendBoot();
        return;
      }
      if (data.type === READY_TYPE) {
        if (typeof data.token !== "string" || data.token !== token) return;
        if (data.moduleId && text(data.moduleId) !== text(manifest.id)) {
          fail(CODES.INVALID_BOOT, "Modul melaporkan ID yang tidak cocok.");
          return;
        }
        finish();
        return;
      }
      if (data.type === ERROR_TYPE) {
        if (typeof data.token !== "string" || data.token !== token) return;
        const error = isPlainObject(data.error) ? data.error : {};
        fail(
          text(error.code) || CODES.MODULE_ERROR,
          text(error.message) || "Kode modul gagal dijalankan."
        );
        return;
      }
      if (data.type === RUNTIME_ERROR_TYPE) {
        if (typeof data.token !== "string" || data.token !== token) return;
        const error = isPlainObject(data.error) ? data.error : {};
        const detail = {
          code: clip(error.code, 80),
          message: clip(error.message, MAX_ERROR_LENGTH)
        };
        log("warn", "Kesalahan runtime modul.", detail);
        if (onRuntimeError) {
          try {
            onRuntimeError(detail);
          } catch (callbackError) {
            /* Callback pengawas tidak boleh menghentikan loader. */
          }
        }
      }
    }

    const frame = doc.createElement("iframe");
    if (!frame || typeof frame.setAttribute !== "function") return null;
    frame.setAttribute("sandbox", "allow-scripts");
    frame.setAttribute("referrerpolicy", "no-referrer");
    frame.setAttribute("title", "Modul " + (text(manifest.name) || text(manifest.id)));
    frame.setAttribute("aria-hidden", "true");
    frame.setAttribute("tabindex", "-1");
    frame.setAttribute("hidden", "");
    frame.srcdoc = sandboxDocument(runtimePath);

    try {
      mount.appendChild(frame);
    } catch (error) {
      return null;
    }

    const host = hostFactory.create({
      frame: frame,
      window: hostWindow,
      manifest: manifest,
      grants: opts.grants,
      handlers: opts.handlers,
      token: token,
      timers: opts.timers,
      timeoutMs: opts.timeoutMs,
      origin: opts.origin,
      targetOrigin: opts.targetOrigin,
      logger: logger
    });
    if (!host) {
      try {
        frame.remove();
      } catch (error) {
        /* Abaikan. */
      }
      return null;
    }

    if (typeof hostWindow.addEventListener === "function") {
      hostWindow.addEventListener("message", onMessage);
      removeFrame = function () {
        if (typeof hostWindow.removeEventListener === "function") {
          hostWindow.removeEventListener("message", onMessage);
        }
      };
    }
    if (typeof frame.addEventListener === "function") {
      const onLoad = function () {
        sendBoot();
      };
      frame.addEventListener("load", onLoad);
      removeLoad = function () {
        if (typeof frame.removeEventListener === "function") {
          frame.removeEventListener("load", onLoad);
        }
      };
    }
    if (timers) {
      readyTimer = timers.setTimeout(function () {
        fail(
          CODES.READY_TIMEOUT,
          "Modul tidak siap dalam " + readyTimeoutMs + " ms."
        );
      }, readyTimeoutMs);
    }
    state = "starting";

    function start() {
      if (state === "failed" || state === "destroyed") return ready;
      if (state === "created") state = "starting";
      sendBoot();
      return ready;
    }

    function destroy() {
      if (state === "destroyed") return;
      const wasSettled = settled;
      state = "destroyed";
      settled = true;
      clearReadyTimer();
      cancelPings(CODES.DESTROYED, "Modul dihentikan saat ping berjalan.");
      if (removeLoad) {
        try {
          removeLoad();
        } catch (error) {
          /* Abaikan. */
        }
        removeLoad = null;
      }
      const target = frameWindow();
      if (target && typeof target.postMessage === "function" && booted) {
        try {
          target.postMessage(
            { version: VERSION, type: DESTROY_TYPE, token: token },
            "*"
          );
        } catch (error) {
          /* Abaikan. */
        }
      }
      detach();
      if (!wasSettled) {
        failReady(errorOf(CODES.DESTROYED, "Modul dihentikan sebelum siap."));
      }
      log("info", "Sandbox modul dihentikan.", { moduleId: text(manifest.id) });
    }

    return {
      moduleId: text(manifest.id),
      token: token,
      iframe: frame,
      host: host,
      ready: ready,
      CODES: CODES,
      start: start,
      ping: ping,
      destroy: destroy,
      get state() {
        return state;
      }
    };
  }

  AM.ModuleLoader = {
    VERSION: VERSION,
    DEFAULT_RUNTIME_PATH: DEFAULT_RUNTIME_PATH,
    DEFAULT_READY_TIMEOUT_MS: DEFAULT_READY_TIMEOUT_MS,
    MAX_READY_TIMEOUT_MS: MAX_READY_TIMEOUT_MS,
    DEFAULT_PING_TIMEOUT_MS: DEFAULT_PING_TIMEOUT_MS,
    MAX_PING_TIMEOUT_MS: MAX_PING_TIMEOUT_MS,
    MAX_SOURCE_CHARS: MAX_SOURCE_CHARS,
    SANDBOX_CSP: SANDBOX_CSP,
    CODES: CODES,
    sandboxDocument: sandboxDocument,
    create: create
  };
})(window.AM = window.AM || {});
