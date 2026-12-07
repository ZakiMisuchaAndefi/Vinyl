// SPDX-License-Identifier: GPL-3.0-or-later
/* ==========================================================================
   module-storage.js — penyimpanan kecil berkuota per modul (Phase 2).

   Setiap modul mendapat namespace sendiri dan kuota byte sendiri. Modul tidak
   pernah menerima akses ke `localStorage` mentah; ia hanya mendapat store kecil
   dengan kunci yang divalidasi. Batas ini mencegah satu modul memenuhi kuota
   seluruh aplikasi atau membaca data modul lain.

   Backend disuntikkan (mis. `window.localStorage` atau adapter uji) sehingga
   modul ini bisa diuji tanpa DOM. Nilai disimpan sebagai JSON.
   ========================================================================== */

(function (AM) {
  "use strict";

  const PREFIX = "vinyl.module.v1:";
  const DEFAULT_QUOTA_BYTES = 256 * 1024;
  const MAX_QUOTA_BYTES = 5 * 1024 * 1024;
  const MAX_KEY_LENGTH = 64;
  const MAX_MODULE_ID_LENGTH = 64;
  const KEY_RE = /^[A-Za-z0-9._-]+$/;
  const MODULE_RE = /^[A-Za-z0-9._-]+$/;

  function isPlainObject(value) {
    return !!value && typeof value === "object" && !Array.isArray(value);
  }

  function text(value) {
    return String(value == null ? "" : value).trim();
  }

  function utf8Length(value) {
    const raw = String(value);
    let bytes = 0;
    for (let index = 0; index < raw.length; index += 1) {
      const code = raw.charCodeAt(index);
      if (code < 0x80) {
        bytes += 1;
      } else if (code < 0x800) {
        bytes += 2;
      } else if (code >= 0xd800 && code <= 0xdbff && index + 1 < raw.length) {
        const next = raw.charCodeAt(index + 1);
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

  function normalizeModuleId(value) {
    const id = text(value);
    if (!id || id.length > MAX_MODULE_ID_LENGTH) return "";
    if (!MODULE_RE.test(id) || id.indexOf("..") >= 0) return "";
    return id;
  }

  function namespaceFor(moduleId) {
    const id = normalizeModuleId(moduleId);
    return id ? PREFIX + id + ":" : "";
  }

  function normalizeKey(value) {
    if (typeof value !== "string") return "";
    const key = value.trim();
    if (!key || key.length > MAX_KEY_LENGTH) return "";
    if (!KEY_RE.test(key) || key.indexOf("..") >= 0) return "";
    return key;
  }

  function quotaOf(value) {
    if (typeof value !== "number" || !isFinite(value) || value < 0) {
      return DEFAULT_QUOTA_BYTES;
    }
    return Math.min(Math.floor(value), MAX_QUOTA_BYTES);
  }

  function serialize(value) {
    if (value === undefined) return { ok: false, reason: "Nilai tidak boleh undefined." };
    let json;
    try {
      json = JSON.stringify(value);
    } catch (error) {
      return { ok: false, reason: "Nilai tidak bisa diserialisasi." };
    }
    if (typeof json !== "string") {
      return { ok: false, reason: "Nilai tidak bisa diserialisasi." };
    }
    return { ok: true, json: json };
  }

  function backendKeys(backend) {
    if (typeof backend.keys === "function") {
      const list = backend.keys();
      return Array.isArray(list) ? list.slice() : [];
    }
    if (typeof backend.length === "number" && typeof backend.key === "function") {
      const out = [];
      for (let index = 0; index < backend.length; index += 1) {
        const key = backend.key(index);
        if (typeof key === "string") out.push(key);
      }
      return out;
    }
    return [];
  }

  function isQuotaError(error) {
    if (AM.StorageHealth && typeof AM.StorageHealth.isQuotaError === "function") {
      return AM.StorageHealth.isQuotaError(error);
    }
    return !!error && (error.name === "QuotaExceededError" || error.code === 22);
  }

  function createStore(options) {
    if (!isPlainObject(options)) return null;
    const moduleId = normalizeModuleId(options.moduleId);
    const backend = options.backend;
    if (!moduleId || !backend) return null;
    if (
      typeof backend.getItem !== "function" ||
      typeof backend.setItem !== "function" ||
      typeof backend.removeItem !== "function"
    ) {
      return null;
    }

    const prefix = PREFIX + moduleId + ":";
    const quota = quotaOf(options.quotaBytes);

    function fullKey(key) {
      return prefix + key;
    }

    function keys() {
      let all = [];
      try {
        all = backendKeys(backend);
      } catch (error) {
        return [];
      }
      return all
        .filter(function (key) {
          return typeof key === "string" && key.indexOf(prefix) === 0;
        })
        .map(function (key) {
          return key.slice(prefix.length);
        })
        .filter(function (key) {
          return key.length > 0;
        });
    }

    function entryBytes(key) {
      let raw;
      try {
        raw = backend.getItem(fullKey(key));
      } catch (error) {
        return 0;
      }
      if (typeof raw !== "string") return 0;
      return utf8Length(key) + utf8Length(raw);
    }

    function usage() {
      return keys().reduce(function (total, key) {
        return total + entryBytes(key);
      }, 0);
    }

    function get(key, fallback) {
      const normalized = normalizeKey(key);
      if (!normalized) return fallback;
      let raw;
      try {
        raw = backend.getItem(fullKey(normalized));
      } catch (error) {
        return fallback;
      }
      if (typeof raw !== "string") return fallback;
      try {
        return JSON.parse(raw);
      } catch (error) {
        return fallback;
      }
    }

    function set(key, value) {
      const normalized = normalizeKey(key);
      if (!normalized) {
        return { ok: false, code: "invalid-key", reason: "Kunci tidak valid.", usage: usage() };
      }
      const serialized = serialize(value);
      if (!serialized.ok) {
        return { ok: false, code: "invalid-value", reason: serialized.reason, usage: usage() };
      }

      const before = usage();
      const oldBytes = entryBytes(normalized);
      const newBytes = utf8Length(normalized) + utf8Length(serialized.json);
      if (before - oldBytes + newBytes > quota) {
        return {
          ok: false,
          code: "quota",
          reason: "Kuota penyimpanan modul penuh.",
          usage: before,
          bytes: newBytes,
          quota: quota
        };
      }

      try {
        backend.setItem(fullKey(normalized), serialized.json);
      } catch (error) {
        return {
          ok: false,
          code: isQuotaError(error) ? "storage-full" : "backend-error",
          reason: "Penyimpanan modul gagal ditulis.",
          usage: before
        };
      }

      return {
        ok: true,
        code: "ok",
        reason: "",
        bytes: newBytes,
        usage: before - oldBytes + newBytes,
        quota: quota
      };
    }

    function remove(key) {
      const normalized = normalizeKey(key);
      if (!normalized) return false;
      const full = fullKey(normalized);
      let exists = false;
      try {
        exists = backend.getItem(full) != null;
        if (exists) backend.removeItem(full);
      } catch (error) {
        return false;
      }
      return exists;
    }

    function clear() {
      keys().forEach(function (key) {
        try {
          backend.removeItem(fullKey(key));
        } catch (error) {
          // Lewati kunci yang gagal dihapus; pemanggil bisa mencoba lagi.
        }
      });
    }

    return {
      moduleId: moduleId,
      prefix: prefix,
      quota: quota,
      keys: keys,
      usage: usage,
      get: get,
      set: set,
      remove: remove,
      clear: clear
    };
  }

  AM.ModuleStorage = {
    PREFIX: PREFIX,
    DEFAULT_QUOTA_BYTES: DEFAULT_QUOTA_BYTES,
    MAX_QUOTA_BYTES: MAX_QUOTA_BYTES,
    MAX_KEY_LENGTH: MAX_KEY_LENGTH,
    namespaceFor: namespaceFor,
    utf8Length: utf8Length,
    createStore: createStore
  };
})(window.AM = window.AM || {});
