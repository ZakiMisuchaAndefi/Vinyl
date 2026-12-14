// SPDX-License-Identifier: GPL-3.0-or-later
/* ==========================================================================
   module-trust.js — pin kunci penanda tangan modul (Phase 3).

   Kebijakan tanda tangan bersifat wajib, tetapi tidak ada katalog pusat. Karena
   itu kunci publik pertama yang diverifikasi untuk sebuah publisher harus
   disetujui pengguna (trust on first use) dan disimpan sebagai pin. Pemasangan
   berikutnya dari publisher yang sama hanya diterima bila kunci publiknya sama
   persis. Kunci berbeda ditolak sampai pengguna melupakan pin lama.

   Yang disimpan hanya kunci publik, keyId, sidik jari, dan waktu pin. Tidak ada
   kunci privat, token, atau data modul. Penyimpanan memakai antarmuka
   getItem/setItem/removeItem yang sama dengan backend halaman (localStorage).
   ========================================================================== */

(function (AM) {
  "use strict";

  const STORAGE_KEY = "vinyl.module.trust.v1";
  const SCHEMA_VERSION = 1;
  const MAX_PUBLISHERS = 100;
  const MAX_PUBLIC_KEY_LENGTH = 4096;
  const MAX_KEY_ID_LENGTH = 64;
  const FINGERPRINT_RE = /^[a-f0-9]{64}$/;

  function isPlainObject(value) {
    return !!value && typeof value === "object" && !Array.isArray(value);
  }

  function text(value) {
    return String(value == null ? "" : value).trim();
  }

  function nowOf(value) {
    return typeof value === "number" && isFinite(value) && value >= 0
      ? Math.floor(value)
      : Date.now();
  }

  function normalizeEntry(raw) {
    if (!isPlainObject(raw)) return null;
    const keyId = text(raw.keyId);
    const publicKey = text(raw.publicKey);
    const fingerprint = text(raw.fingerprint).toLowerCase();
    if (!keyId || keyId.length > MAX_KEY_ID_LENGTH) return null;
    if (!publicKey || publicKey.length > MAX_PUBLIC_KEY_LENGTH) return null;
    if (!FINGERPRINT_RE.test(fingerprint)) return null;
    return {
      keyId: keyId,
      publicKey: publicKey,
      fingerprint: fingerprint,
      pinnedAt: nowOf(raw.pinnedAt)
    };
  }

  function create(options) {
    const opts = isPlainObject(options) ? options : {};
    const backend = opts.backend;
    if (
      !backend ||
      typeof backend.getItem !== "function" ||
      typeof backend.setItem !== "function"
    ) {
      return null;
    }

    function readAll() {
      let raw;
      try {
        raw = backend.getItem(STORAGE_KEY);
      } catch (error) {
        return {};
      }
      if (!raw) return {};
      let parsed;
      try {
        parsed = JSON.parse(raw);
      } catch (error) {
        return {};
      }
      if (!isPlainObject(parsed) || parsed.schema !== SCHEMA_VERSION) return {};
      const publishers = isPlainObject(parsed.publishers) ? parsed.publishers : {};
      const out = {};
      Object.keys(publishers).forEach(function (publisherId) {
        const id = text(publisherId);
        if (!id || id.length > 64) return;
        const entry = normalizeEntry(publishers[publisherId]);
        if (entry) out[id] = entry;
      });
      return out;
    }

    function writeAll(publishers) {
      const payload = { schema: SCHEMA_VERSION, publishers: publishers };
      try {
        backend.setItem(STORAGE_KEY, JSON.stringify(payload));
        return true;
      } catch (error) {
        return false;
      }
    }

    function lookup(publisherId) {
      const id = text(publisherId);
      if (!id) return null;
      const entry = readAll()[id];
      return entry ? Object.assign({}, entry) : null;
    }

    function isTrusted(publisherId, publicKey) {
      const entry = lookup(publisherId);
      return !!entry && entry.publicKey === text(publicKey);
    }

    function pin(publisherId, info) {
      const id = text(publisherId);
      if (!id || id.length > 64 || !isPlainObject(info)) return false;
      const entry = normalizeEntry({
        keyId: info.keyId,
        publicKey: info.publicKey,
        fingerprint: info.fingerprint,
        pinnedAt: info.pinnedAt
      });
      if (!entry) return false;
      const publishers = readAll();
      if (!publishers[id] && Object.keys(publishers).length >= MAX_PUBLISHERS) {
        return false;
      }
      publishers[id] = entry;
      return writeAll(publishers);
    }

    function forget(publisherId) {
      const id = text(publisherId);
      if (!id) return false;
      const publishers = readAll();
      if (!publishers[id]) return true;
      delete publishers[id];
      return writeAll(publishers);
    }

    function list() {
      const publishers = readAll();
      return Object.keys(publishers).map(function (id) {
        return Object.assign({ publisherId: id }, publishers[id]);
      });
    }

    return {
      STORAGE_KEY: STORAGE_KEY,
      lookup: lookup,
      isTrusted: isTrusted,
      pin: pin,
      forget: forget,
      list: list
    };
  }

  AM.ModuleTrust = {
    STORAGE_KEY: STORAGE_KEY,
    MAX_PUBLISHERS: MAX_PUBLISHERS,
    create: create
  };
})(window.AM = window.AM || {});
