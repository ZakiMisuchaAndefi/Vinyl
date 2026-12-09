// SPDX-License-Identifier: GPL-3.0-or-later
/* ==========================================================================
   module-rpc.js — kontrak pesan RPC modul (Phase 3).

   Modul berjalan di sandbox dan hanya berkomunikasi lewat pesan JSON. Berkas
   ini adalah gerbang pertama: memvalidasi bentuk pesan, versi, ukuran, id,
   metode, dan parameter sebelum host menyentuh permission atau handler.

   Tidak ada DOM, penyimpanan, jaringan, atau eksekusi kode. Semua keputusan
   fail-closed: metode asing, versi asing, dan pesan kebesaran ditolak.
   ========================================================================== */

(function (AM) {
  "use strict";

  const VERSION = 1;
  const MAX_MESSAGE_BYTES = 64 * 1024;
  const MAX_ID_LENGTH = 64;
  const MAX_METHOD_LENGTH = 64;
  const MAX_TOKEN_LENGTH = 128;
  const MAX_ERROR_LENGTH = 200;

  const TYPES = Object.freeze({
    REQUEST: "request",
    RESPONSE: "response"
  });

  // Satu tempat untuk menghubungkan metode RPC dengan permission yang wajib
  // disetujui pengguna. `null` berarti metode publik seperti ping.
  const METHODS = Object.freeze({
    ping: Object.freeze({ permission: null }),
    "library.search": Object.freeze({ permission: "library.read" }),
    "library.getTrack": Object.freeze({ permission: "library.read" }),
    "playlist.list": Object.freeze({ permission: "playlist.read" }),
    "playlist.addTracks": Object.freeze({ permission: "playlist.write" }),
    "player.getState": Object.freeze({ permission: "player.read" }),
    "queue.add": Object.freeze({ permission: "queue.write" }),
    "lyrics.get": Object.freeze({ permission: "lyrics.read" }),
    "storage.get": Object.freeze({ permission: "storage.module" }),
    "storage.set": Object.freeze({ permission: "storage.module" }),
    "storage.remove": Object.freeze({ permission: "storage.module" }),
    "network.fetch": Object.freeze({ permission: "network" })
  });

  const CODES = Object.freeze({
    OK: "ok",
    INVALID: "invalid-message",
    UNSUPPORTED_VERSION: "unsupported-version",
    TOO_LARGE: "message-too-large",
    UNKNOWN_METHOD: "unknown-method",
    INVALID_PARAMS: "invalid-params",
    INVALID_TOKEN: "invalid-token",
    INVALID_RESPONSE: "invalid-response"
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

  // Hitung byte UTF-8 tanpa bergantung pada TextEncoder/Buffer agar bisa
  // dipakai di browser, Node, dan sandbox test.
  function utf8Length(value) {
    let bytes = 0;
    for (let index = 0; index < value.length; index += 1) {
      const code = value.charCodeAt(index);
      if (code < 0x80) {
        bytes += 1;
      } else if (code < 0x800) {
        bytes += 2;
      } else if (code >= 0xd800 && code <= 0xdbff) {
        const next = value.charCodeAt(index + 1);
        if (next >= 0xdc00 && next <= 0xdfff) {
          bytes += 4;
          index += 1;
        } else {
          bytes += 3;
        }
      } else {
        bytes += 3;
      }
    }
    return bytes;
  }

  function byteLength(value) {
    try {
      const raw = JSON.stringify(value);
      if (typeof raw !== "string") return -1;
      return utf8Length(raw);
    } catch (error) {
      return -1;
    }
  }

  function fail(code, reason) {
    return { ok: false, code: code, reason: reason };
  }

  function validateBase(data, type) {
    if (!isPlainObject(data)) {
      return fail(CODES.INVALID, "Pesan wajib berupa objek.");
    }
    if (data.version !== VERSION) {
      return fail(CODES.UNSUPPORTED_VERSION, "Versi RPC tidak didukung.");
    }
    if (data.type !== type) {
      return fail(CODES.INVALID, "Jenis pesan tidak sesuai.");
    }
    const size = byteLength(data);
    if (size < 0) {
      return fail(CODES.INVALID, "Pesan tidak bisa diserialisasi.");
    }
    if (size > MAX_MESSAGE_BYTES) {
      return fail(CODES.TOO_LARGE, "Pesan melewati batas ukuran.");
    }
    const id = text(data.id);
    if (!id || id.length > MAX_ID_LENGTH) {
      return fail(CODES.INVALID, "ID pesan wajib diisi (maksimum 64 karakter).");
    }
    return { ok: true, id: id };
  }

  function validateRequest(data) {
    const base = validateBase(data, TYPES.REQUEST);
    if (!base.ok) return base;

    const method = text(data.method);
    if (!method || method.length > MAX_METHOD_LENGTH) {
      return fail(CODES.INVALID, "Metode wajib diisi.");
    }
    if (!Object.prototype.hasOwnProperty.call(METHODS, method)) {
      return fail(CODES.UNKNOWN_METHOD, "Metode tidak dikenal: " + clip(method, MAX_METHOD_LENGTH) + ".");
    }

    const params = data.params == null ? {} : data.params;
    if (!isPlainObject(params) && !Array.isArray(params)) {
      return fail(CODES.INVALID_PARAMS, "Parameter wajib berupa objek atau array.");
    }

    const token = data.token == null ? "" : text(data.token);
    if (token.length > MAX_TOKEN_LENGTH) {
      return fail(CODES.INVALID_TOKEN, "Token pesan terlalu panjang.");
    }

    return {
      ok: true,
      request: {
        id: base.id,
        method: method,
        params: params,
        token: token
      }
    };
  }

  function validateResponse(data) {
    const base = validateBase(data, TYPES.RESPONSE);
    if (!base.ok) return base;

    if (typeof data.ok !== "boolean") {
      return fail(CODES.INVALID_RESPONSE, "Status respons wajib boolean.");
    }

    if (data.ok) {
      return {
        ok: true,
        response: {
          id: base.id,
          ok: true,
          result: data.result === undefined ? null : data.result
        }
      };
    }

    if (!isPlainObject(data.error)) {
      return fail(CODES.INVALID_RESPONSE, "Respons gagal wajib membawa error.");
    }
    const code = text(data.error.code);
    const message = text(data.error.message);
    if (!code || code.length > MAX_ERROR_LENGTH || !message || message.length > MAX_ERROR_LENGTH) {
      return fail(CODES.INVALID_RESPONSE, "Kode atau pesan error tidak valid.");
    }
    return {
      ok: true,
      response: {
        id: base.id,
        ok: false,
        error: { code: clip(code, MAX_ERROR_LENGTH), message: clip(message, MAX_ERROR_LENGTH) }
      }
    };
  }

  function permissionFor(method) {
    const key = text(method);
    if (!Object.prototype.hasOwnProperty.call(METHODS, key)) return undefined;
    return METHODS[key].permission;
  }

  function isKnownMethod(method) {
    return Object.prototype.hasOwnProperty.call(METHODS, text(method));
  }

  function methodNames() {
    return Object.keys(METHODS).sort();
  }

  AM.ModuleRpc = {
    VERSION: VERSION,
    MAX_MESSAGE_BYTES: MAX_MESSAGE_BYTES,
    MAX_ID_LENGTH: MAX_ID_LENGTH,
    MAX_TOKEN_LENGTH: MAX_TOKEN_LENGTH,
    TYPES: TYPES,
    METHODS: METHODS,
    CODES: CODES,
    byteLength: byteLength,
    utf8Length: utf8Length,
    validateRequest: validateRequest,
    validateResponse: validateResponse,
    permissionFor: permissionFor,
    isKnownMethod: isKnownMethod,
    methodNames: methodNames
  };
})(window.AM = window.AM || {});
