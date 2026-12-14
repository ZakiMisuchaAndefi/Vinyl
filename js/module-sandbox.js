// SPDX-License-Identifier: GPL-3.0-or-later
/* ==========================================================================
   module-sandbox.js — runtime tepercaya di dalam iframe sandbox (Phase 3).

   Berkas ini dijalankan di dalam iframe `sandbox="allow-scripts"` tanpa
   `allow-same-origin`. Tugasnya hanya:
   1. menerima boot dari halaman induk;
   2. menyediakan `vinyl.rpc()` sebagai satu-satunya jalan ke host;
   3. memuat kode modul sebagai ES module dari Blob;
   4. menjawab ping kesehatan dari host;
   5. melaporkan siap/gagal ke halaman induk.

   Tidak ada akses ke `AM`, DOM aplikasi, penyimpanan, cookie, atau jaringan.
   CSP ketat dipasang oleh loader pada dokumen srcdoc: `connect-src 'none'`,
   `img-src 'none'`, `frame-src 'none'`, dan `default-src 'none'`.
   ========================================================================== */

(function () {
  "use strict";

  const VERSION = 1;
  const BOOT_TYPE = "vinyl-module-boot";
  const DESTROY_TYPE = "vinyl-module-destroy";
  const READY_TYPE = "vinyl-module-ready";
  const ERROR_TYPE = "vinyl-module-error";
  const SANDBOX_READY_TYPE = "vinyl-sandbox-ready";
  const RUNTIME_ERROR_TYPE = "vinyl-runtime-error";
  const PING_TYPE = "vinyl-sandbox-ping";
  const PONG_TYPE = "vinyl-sandbox-pong";
  const REQUEST_TYPE = "request";
  const RESPONSE_TYPE = "response";
  const MAX_SOURCE_CHARS = 5 * 1024 * 1024;
  const MAX_TOKEN_LENGTH = 128;
  const MAX_PENDING = 32;
  const RPC_TIMEOUT_MS = 10000;

  const parentWindow = window.parent;
  const pending = new Map();
  let token = "";
  let moduleId = "";
  let started = false;
  let destroyed = false;
  let sequence = 0;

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

  function post(message) {
    if (destroyed) return false;
    try {
      parentWindow.postMessage(message, "*");
      return true;
    } catch (error) {
      return false;
    }
  }

  function makeError(code, message) {
    const error = new Error(clip(message, 200) || "Permintaan modul gagal.");
    error.code = clip(code, 80) || "MODULE_FAILED";
    return error;
  }

  function rpcError(code, message) {
    return makeError(code, message);
  }

  function rejectPending(error) {
    pending.forEach(function (entry) {
      try {
        clearTimeout(entry.timer);
      } catch (ignored) {
        /* Abaikan. */
      }
      entry.reject(error);
    });
    pending.clear();
  }

  function reportRuntimeError(error) {
    if (destroyed) return;
    post({
      version: VERSION,
      type: RUNTIME_ERROR_TYPE,
      token: token,
      error: {
        code: "runtime-error",
        message: clip(error && (error.message || error.name) || "Kesalahan runtime.", 200)
      }
    });
  }

  function rpc(method, params) {
    if (destroyed) {
      return Promise.reject(rpcError("MODULE_DESTROYED", "Modul sudah dihentikan."));
    }
    if (!started) {
      return Promise.reject(rpcError("MODULE_NOT_READY", "Modul belum menerima boot."));
    }
    const name = text(method);
    if (!name || name.length > 64) {
      return Promise.reject(rpcError("INVALID_REQUEST", "Nama metode RPC tidak valid."));
    }
    const data = params === undefined ? {} : params;
    if (!isPlainObject(data) && !Array.isArray(data)) {
      return Promise.reject(rpcError("INVALID_REQUEST", "Parameter RPC harus objek atau array."));
    }
    if (pending.size >= MAX_PENDING) {
      return Promise.reject(rpcError("MODULE_BUSY", "Terlalu banyak permintaan yang menunggu."));
    }

    sequence += 1;
    const id = "m" + sequence;
    return new Promise(function (resolve, reject) {
      const timer = setTimeout(function () {
        pending.delete(id);
        reject(rpcError("TIMEOUT", "Host tidak menjawab dalam " + RPC_TIMEOUT_MS + " ms."));
      }, RPC_TIMEOUT_MS);
      pending.set(id, { resolve: resolve, reject: reject, timer: timer });
      const sent = post({
        version: VERSION,
        type: REQUEST_TYPE,
        id: id,
        method: name,
        params: data,
        token: token
      });
      if (!sent) {
        pending.delete(id);
        clearTimeout(timer);
        reject(rpcError("MODULE_FAILED", "Pesan RPC tidak bisa dikirim ke host."));
      }
    });
  }

  function publicManifest(value) {
    const source = isPlainObject(value) ? value : {};
    return Object.freeze({
      id: text(source.id),
      name: text(source.name),
      version: text(source.version),
      apiVersion: text(source.apiVersion)
    });
  }

  function installApi(manifest) {
    const api = {
      version: VERSION,
      moduleId: text(manifest.id) || moduleId,
      manifest: publicManifest(manifest),
      rpc: rpc
    };
    try {
      Object.defineProperty(window, "vinyl", {
        value: Object.freeze(api),
        writable: false,
        configurable: false,
        enumerable: false
      });
    } catch (error) {
      window.vinyl = Object.freeze(api);
    }
    return api;
  }

  function bootFailure(code, message) {
    post({
      version: VERSION,
      type: ERROR_TYPE,
      token: token,
      error: { code: clip(code, 80), message: clip(message, 200) }
    });
  }

  async function boot(data) {
    if (started || destroyed) return;
    if (!isPlainObject(data)) {
      bootFailure("invalid-boot", "Pesan boot wajib berupa objek.");
      return;
    }
    if (data.version !== VERSION) {
      bootFailure("unsupported-version", "Versi sandbox tidak didukung.");
      return;
    }
    if (data.type !== BOOT_TYPE) return;

    const received = typeof data.token === "string" ? data.token : "";
    if (!received || received.length > MAX_TOKEN_LENGTH) {
      bootFailure("invalid-token", "Token sandbox tidak valid.");
      return;
    }
    token = received;
    moduleId = clip(data.moduleId, 64);
    const manifest = isPlainObject(data.manifest) ? data.manifest : {};
    if (moduleId && text(manifest.id) && moduleId !== text(manifest.id)) {
      bootFailure("invalid-boot", "ID modul tidak cocok dengan manifest.");
      return;
    }
    const source = typeof data.source === "string" ? data.source : "";
    if (!source) {
      bootFailure("invalid-source", "Kode modul kosong.");
      return;
    }
    if (source.length > MAX_SOURCE_CHARS) {
      bootFailure("source-too-large", "Kode modul melewati batas ukuran.");
      return;
    }

    started = true;
    installApi(manifest);

    let url = "";
    try {
      const blob = new Blob([source], { type: "text/javascript" });
      url = URL.createObjectURL(blob);
      await import(url);
    } catch (error) {
      bootFailure(
        "module-failed",
        (error && (error.message || error.name)) || "Kode modul gagal dijalankan."
      );
      return;
    } finally {
      if (url) {
        try {
          URL.revokeObjectURL(url);
        } catch (ignored) {
          /* Abaikan. */
        }
      }
    }

    if (destroyed) return;
    post({ version: VERSION, type: READY_TYPE, token: token, moduleId: moduleId });
  }

  function handleResponse(data) {
    if (!isPlainObject(data) || data.version !== VERSION) return;
    if (data.type !== RESPONSE_TYPE) return;
    const id = text(data.id);
    const entry = pending.get(id);
    if (!entry) return;
    pending.delete(id);
    try {
      clearTimeout(entry.timer);
    } catch (ignored) {
      /* Abaikan. */
    }
    if (data.ok === true) {
      entry.resolve(data.result === undefined ? null : data.result);
      return;
    }
    const error = isPlainObject(data.error) ? data.error : {};
    entry.reject(
      rpcError(
        text(error.code) || "MODULE_FAILED",
        text(error.message) || "Permintaan modul ditolak host."
      )
    );
  }

  function onMessage(event) {
    if (event.source !== parentWindow) return;
    const data = event.data;
    if (!isPlainObject(data)) return;
    if (data.version !== VERSION) return;

    // Health check host -> sandbox. Balasan sengaja sederhana dan tidak
    // menyentuh modul: bila event loop iframe macet, pesan ini tidak akan
    // pernah dijawab dan host menganggap runtime tidak sehat.
    if (data.type === PING_TYPE) {
      const received = typeof data.token === "string" ? data.token : "";
      if (!token || received !== token) return;
      post({
        version: VERSION,
        type: PONG_TYPE,
        token: token,
        id: clip(data.id, 64)
      });
      return;
    }
    if (data.type === BOOT_TYPE) {
      boot(data);
      return;
    }
    if (data.type === DESTROY_TYPE) {
      const received = typeof data.token === "string" ? data.token : "";
      if (!token || received !== token) return;
      destroyed = true;
      rejectPending(rpcError("MODULE_DESTROYED", "Modul sudah dihentikan."));
      return;
    }
    if (data.type === RESPONSE_TYPE) {
      handleResponse(data);
    }
  }

  window.addEventListener("message", onMessage);
  window.addEventListener("error", function (event) {
    reportRuntimeError(event && (event.error || event.message));
  });
  window.addEventListener("unhandledrejection", function (event) {
    reportRuntimeError(event && event.reason);
  });

  post({ version: VERSION, type: SANDBOX_READY_TYPE });
})();
