// SPDX-License-Identifier: GPL-3.0-or-later
/* ==========================================================================
   module-host.js — host sandbox untuk RPC modul (Phase 3).

   Host adalah sisi tepercaya dari kanal pesan. Ia hanya menerima pesan dari
   `contentWindow` iframe modul yang diberikan, memeriksa token, memvalidasi
   kontrak lewat `AM.ModuleRpc`, memeriksa permission lewat
   `AM.ModulePermissions`, lalu memanggil handler host.

   Batas penting:
   - Host tidak membuat iframe, tidak memuat kode modul, dan tidak mengekstrak
     arsip. Itu tugas loader/sandbox document yang belum dibangun.
   - Token bukan rahasia kriptografis; ia hanya memisahkan kanal modul ini dari
     pesan lain di halaman yang sama. Jangan pernah menaruh token di URL.
   - Karena iframe sandbox punya origin buram, `postMessage` memakai target
     origin `"*"`. Keamanan bergantung pada identitas `event.source` dan token,
     bukan pada origin. Pemanggil bisa menetapkan `origin` bila sandbox-nya
     memakai origin nyata.
   ========================================================================== */

(function (AM) {
  "use strict";

  const VERSION = 1;
  const DEFAULT_TIMEOUT_MS = 5000;
  const MAX_TIMEOUT_MS = 60000;
  const MAX_PENDING = 16;
  const MAX_ERROR_LENGTH = 200;

  const CODES = Object.freeze({
    OK: "ok",
    FOREIGN_SOURCE: "foreign-source",
    FOREIGN_ORIGIN: "foreign-origin",
    INVALID_TOKEN: "invalid-token",
    BUSY: "busy",
    PERMISSION_DENIED: "permission-denied",
    HANDLER_MISSING: "handler-missing",
    HANDLER_ERROR: "handler-error",
    HANDLER_TIMEOUT: "handler-timeout",
    INVALID_RESULT: "invalid-result",
    RESPONSE_TOO_LARGE: "response-too-large",
    DELIVERY_FAILED: "delivery-failed",
    DESTROYED: "destroyed"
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

  function hasOwn(object, key) {
    return Object.prototype.hasOwnProperty.call(object, key);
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
      // Bungkus global agar `this` tetap benar di browser; memanggil
      // `obj.setTimeout(...)` langsung memicu "Illegal invocation".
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

  function targetOf(frame) {
    if (!frame) return null;
    if (typeof frame.postMessage === "function") return frame;
    if (
      typeof frame === "object" &&
      frame.contentWindow &&
      typeof frame.contentWindow.postMessage === "function"
    ) {
      return frame.contentWindow;
    }
    return null;
  }

  // Perbandingan token tidak membocorkan posisi karakter pertama yang berbeda.
  // Panjang token tetap terlihat; itu tidak masalah untuk kanal lokal ini.
  function sameToken(expected, received) {
    if (expected.length !== received.length) return false;
    let diff = 0;
    for (let index = 0; index < expected.length; index += 1) {
      diff |= expected.charCodeAt(index) ^ received.charCodeAt(index);
    }
    return diff === 0;
  }

  function describe(error) {
    if (!error) return "Handler gagal tanpa detail.";
    const message = text(error.message) || text(error.name);
    return clip(message || "Handler gagal.", MAX_ERROR_LENGTH);
  }

  function jsonSafe(value) {
    try {
      const raw = JSON.stringify(value === undefined ? null : value);
      if (typeof raw !== "string") return { ok: false };
      return { ok: true, value: JSON.parse(raw) };
    } catch (error) {
      return { ok: false };
    }
  }

  function scopeOf(method, params) {
    if (method !== "network.fetch") return "";
    if (isPlainObject(params)) {
      // URL lebih dipercaya daripada `scope` karena URL-lah yang nanti
      // diambil handler. Bila keduanya ada, URL yang menentukan.
      const url = text(params.url);
      if (url) return url;
      return text(params.scope);
    }
    if (Array.isArray(params) && typeof params[0] === "string") {
      return text(params[0]);
    }
    return "";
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
    const rpc = AM.ModuleRpc;
    const permissions = AM.ModulePermissions;
    if (!rpc || !permissions) return null;

    const manifest = isPlainObject(opts.manifest) ? opts.manifest : null;
    const target = targetOf(opts.frame);
    const hostWindow = opts.window && typeof opts.window === "object" ? opts.window : null;
    const token = typeof opts.token === "string" ? opts.token : "";
    if (!manifest || !target || !hostWindow || !token || token.length > rpc.MAX_TOKEN_LENGTH) {
      return null;
    }

    const grants =
      opts.grants === undefined ? permissions.emptyGrants(manifest) : opts.grants;
    const handlers = isPlainObject(opts.handlers) ? opts.handlers : {};
    const timers = timersOf(opts);
    const clock = clockOf(opts);
    const timeoutMs = timeoutOf(opts.timeoutMs);
    const targetOrigin = typeof opts.targetOrigin === "string" && opts.targetOrigin
      ? opts.targetOrigin
      : "*";
    const expectedOrigin = typeof opts.origin === "string" ? opts.origin : "";
    const logger = loggerOf(opts, manifest);
    const pending = new Set();
    let destroyed = false;
    let listening = false;

    function log(level, message, detail) {
      if (!logger) return;
      const method = logger[level];
      if (typeof method !== "function") return;
      try {
        method.call(logger, message, detail);
      } catch (error) {
        /* Logging tidak boleh menghentikan host. */
      }
    }

    function post(payload) {
      if (destroyed) return false;
      try {
        target.postMessage(payload, targetOrigin);
        return true;
      } catch (error) {
        log("warn", "Respons RPC gagal dikirim.", { error: describe(error) });
        return false;
      }
    }

    function sendError(id, code, message) {
      const payload = {
        version: VERSION,
        type: rpc.TYPES.RESPONSE,
        id: clip(id, rpc.MAX_ID_LENGTH) || "invalid",
        ok: false,
        error: {
          code: clip(code, MAX_ERROR_LENGTH) || "error",
          message: clip(message, MAX_ERROR_LENGTH) || "Permintaan gagal."
        }
      };
      return post(payload);
    }

    function sendResult(id, result) {
      const safe = jsonSafe(result);
      if (!safe.ok) {
        sendError(id, CODES.INVALID_RESULT, "Hasil handler tidak bisa diserialisasi sebagai JSON.");
        return CODES.INVALID_RESULT;
      }
      const payload = {
        version: VERSION,
        type: rpc.TYPES.RESPONSE,
        id: clip(id, rpc.MAX_ID_LENGTH),
        ok: true,
        result: safe.value
      };
      const validation = rpc.validateResponse(payload);
      if (!validation.ok) {
        const code =
          validation.code === rpc.CODES.TOO_LARGE
            ? CODES.RESPONSE_TOO_LARGE
            : CODES.INVALID_RESULT;
        sendError(id, code, validation.reason);
        return code;
      }
      return post(payload) ? CODES.OK : CODES.DELIVERY_FAILED;
    }

    function invoke(handler, params, context) {
      return new Promise(function (resolve) {
        const record = { id: context.id, settle: null };
        let settled = false;
        let timer = null;

        function finish(outcome) {
          if (settled) return;
          settled = true;
          if (timer != null && timers) {
            try {
              timers.clearTimeout(timer);
            } catch (error) {
              /* Abaikan. */
            }
          }
          pending.delete(record);
          resolve(outcome);
        }

        record.settle = finish;
        pending.add(record);

        if (timers) {
          timer = timers.setTimeout(function () {
            finish({
              ok: false,
              code: CODES.HANDLER_TIMEOUT,
              message: "Handler melewati batas " + timeoutMs + " ms."
            });
          }, timeoutMs);
        }

        let task;
        try {
          task = handler(params, context);
        } catch (error) {
          finish({ ok: false, code: CODES.HANDLER_ERROR, message: describe(error) });
          return;
        }

        Promise.resolve(task).then(
          function (value) {
            finish({ ok: true, result: value });
          },
          function (error) {
            finish({ ok: false, code: CODES.HANDLER_ERROR, message: describe(error) });
          }
        );
      });
    }

    function defaultPing(context) {
      return { pong: true, at: Number(clock()) || 0, moduleId: text(manifest.id) || null };
    }

    function handleEvent(event) {
      if (destroyed) {
        return Promise.resolve({ handled: false, code: CODES.DESTROYED });
      }
      if (!event || typeof event !== "object") {
        return Promise.resolve({ handled: false, code: CODES.FOREIGN_SOURCE });
      }
      if (event.source !== target) {
        log("warn", "Pesan dari sumber asing ditolak.");
        return Promise.resolve({ handled: false, code: CODES.FOREIGN_SOURCE });
      }
      if (expectedOrigin && text(event.origin) !== expectedOrigin) {
        log("warn", "Origin pesan tidak sesuai.", { origin: clip(event.origin, 80) });
        return Promise.resolve({ handled: false, code: CODES.FOREIGN_ORIGIN });
      }

      const data = event.data;
      if (!isPlainObject(data)) {
        return Promise.resolve({ handled: false, code: rpc.CODES.INVALID });
      }
      // Kanal ini hanya melayani request RPC. Pesan handshake seperti
      // `vinyl-sandbox-ready` atau `vinyl-module-ready` bukan request dan
      // tidak boleh menghasilkan respons error.
      if (data.type !== rpc.TYPES.REQUEST) {
        return Promise.resolve({
          handled: false,
          code: rpc.CODES.INVALID,
          id: text(data.id)
        });
      }
      const received = typeof data.token === "string" ? data.token : "";
      if (!sameToken(token, received)) {
        log("warn", "Token RPC tidak cocok.");
        return Promise.resolve({ handled: false, code: CODES.INVALID_TOKEN });
      }

      const validation = rpc.validateRequest(data);
      if (!validation.ok) {
        log("warn", "Permintaan RPC ditolak.", { code: validation.code });
        const id = text(data.id);
        if (id) sendError(id, validation.code, validation.reason);
        return Promise.resolve({
          handled: true,
          ok: false,
          code: validation.code,
          id: id
        });
      }

      const request = validation.request;
      if (pending.size >= MAX_PENDING) {
        sendError(request.id, CODES.BUSY, "Terlalu banyak permintaan yang menunggu.");
        return Promise.resolve({
          handled: true,
          ok: false,
          code: CODES.BUSY,
          id: request.id,
          method: request.method
        });
      }

      const permission = rpc.permissionFor(request.method);
      let scope = scopeOf(request.method, request.params);
      if (permission) {
        const decision = permissions.check(manifest, grants, {
          name: permission,
          scope: scope || undefined
        });
        if (!decision.allowed) {
          log("warn", "Permission ditolak.", {
            method: request.method,
            permission: permission,
            code: decision.code
          });
          sendError(request.id, CODES.PERMISSION_DENIED, decision.reason);
          return Promise.resolve({
            handled: true,
            ok: false,
            code: CODES.PERMISSION_DENIED,
            id: request.id,
            method: request.method,
            permission: permission
          });
        }
        if (decision.scope) scope = decision.scope;
      }

      const own = hasOwn(handlers, request.method);
      const handler = own ? handlers[request.method] : request.method === "ping" ? defaultPing : null;
      if (typeof handler !== "function") {
        sendError(
          request.id,
          CODES.HANDLER_MISSING,
          "Metode belum diimplementasikan host: " + clip(request.method, 64) + "."
        );
        return Promise.resolve({
          handled: true,
          ok: false,
          code: CODES.HANDLER_MISSING,
          id: request.id,
          method: request.method
        });
      }

      const context = Object.freeze({
        id: request.id,
        method: request.method,
        permission: permission || null,
        scope: scope || null,
        manifest: manifest,
        now: clock
      });

      return invoke(handler, request.params, context).then(function (outcome) {
        if (outcome.ok) {
          const code = sendResult(request.id, outcome.result);
          return {
            handled: true,
            ok: code === CODES.OK,
            code: code,
            id: request.id,
            method: request.method,
            permission: permission || null
          };
        }
        sendError(request.id, outcome.code, outcome.message);
        return {
          handled: true,
          ok: false,
          code: outcome.code,
          id: request.id,
          method: request.method,
          permission: permission || null
        };
      });
    }

    function destroy() {
      if (destroyed) return;
      destroyed = true;
      if (listening && typeof hostWindow.removeEventListener === "function") {
        try {
          hostWindow.removeEventListener("message", handleEvent);
        } catch (error) {
          /* Abaikan. */
        }
      }
      listening = false;
      const records = Array.from(pending);
      pending.clear();
      records.forEach(function (record) {
        if (typeof record.settle === "function") {
          record.settle({
            ok: false,
            code: CODES.DESTROYED,
            message: "Host modul dihentikan."
          });
        }
      });
      log("info", "Host modul dihentikan.");
    }

    if (
      opts.listen !== false &&
      typeof hostWindow.addEventListener === "function"
    ) {
      hostWindow.addEventListener("message", handleEvent);
      listening = true;
    }

    return {
      moduleId: text(manifest.id),
      CODES: CODES,
      get listening() {
        return listening;
      },
      pendingCount: function () {
        return pending.size;
      },
      handleEvent: handleEvent,
      destroy: destroy
    };
  }

  AM.ModuleHost = {
    VERSION: VERSION,
    DEFAULT_TIMEOUT_MS: DEFAULT_TIMEOUT_MS,
    MAX_TIMEOUT_MS: MAX_TIMEOUT_MS,
    MAX_PENDING: MAX_PENDING,
    CODES: CODES,
    create: create
  };
})(window.AM = window.AM || {});
