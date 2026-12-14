// SPDX-License-Identifier: GPL-3.0-or-later
/* ==========================================================================
   module-registry.js — penyimpanan modul terpasang (Phase 3).

   Registry menyimpan manifest, grant, record lifecycle, dan entry point modul
   di object store IndexedDB `modules` (basis data yang sama dengan
   perpustakaan, tetapi store terpisah). Store ini tidak ikut dibersihkan oleh
   `AM.DB.clearAll()`, jadi menghapus koleksi musik tidak mencopot modul.

   Semua data yang dibaca kembali diperlakukan sebagai tidak tepercaya:
   manifest divalidasi ulang, record dipulihkan lewat lifecycle, grant
   dinormalisasi terhadap manifest, dan entry point dibatasi ukurannya.
   ========================================================================== */

(function (AM) {
  "use strict";

  const SCHEMA_VERSION = 1;
  const STORE_NAME = "modules";
  const MAX_MODULES = 50;
  const MAX_SOURCE_CHARS = 5 * 1024 * 1024;
  const TERMINAL = Object.freeze(["uninstalled", "rejected"]);

  const CODES = Object.freeze({
    OK: "ok",
    UNAVAILABLE: "unavailable",
    INVALID_OPTIONS: "invalid-options",
    MANIFEST_INVALID: "manifest-invalid",
    INVALID_RECORD: "invalid-record",
    INVALID_SOURCE: "invalid-source",
    SOURCE_TOO_LARGE: "source-too-large",
    TOO_MANY: "too-many",
    NOT_FOUND: "not-found",
    STORAGE_FAILED: "storage-failed"
  });

  function isPlainObject(value) {
    return !!value && typeof value === "object" && !Array.isArray(value);
  }

  function text(value) {
    return String(value == null ? "" : value).trim();
  }

  function timeOf(value, fallback) {
    if (typeof value === "number" && isFinite(value) && value >= 0) {
      return Math.floor(value);
    }
    return fallback;
  }

  // Ukuran source dilaporkan dalam byte UTF-8, bukan jumlah karakter, agar
  // angka di panel detail sama dengan ukuran yang benar-benar disimpan.
  function utf8Length(value) {
    const raw = String(value == null ? "" : value);
    let total = 0;
    for (let index = 0; index < raw.length; index += 1) {
      const code = raw.charCodeAt(index);
      if (code < 0x80) {
        total += 1;
      } else if (code < 0x800) {
        total += 2;
      } else if (code >= 0xd800 && code <= 0xdbff && index + 1 < raw.length) {
        const next = raw.charCodeAt(index + 1);
        if (next >= 0xdc00 && next <= 0xdfff) {
          total += 4;
          index += 1;
        } else {
          total += 3;
        }
      } else {
        total += 3;
      }
    }
    return total;
  }

  function failure(code, reason) {
    return { ok: false, code: code, reason: text(reason), module: null, modules: [], invalid: 0 };
  }

  function storeOf(options) {
    if (options && isPlainObject(options.store)) return options.store;
    const db = AM.DB;
    if (db && typeof db.getAll === "function" && typeof db.get === "function") {
      return db;
    }
    return null;
  }

  function create(options) {
    const opts = isPlainObject(options) ? options : {};
    const store = storeOf(opts);
    const manifestApi = AM.ModuleManifest;
    const permissionApi = AM.ModulePermissions;
    const lifecycle = AM.ModuleLifecycle;
    if (!store || !manifestApi || !permissionApi || !lifecycle) return null;
    if (
      typeof store.put !== "function" ||
      typeof store.remove !== "function"
    ) {
      return null;
    }

    const now = typeof opts.now === "function" ? opts.now : function () {
      return Date.now();
    };
    const maxModules = Number(opts.maxModules) > 0
      ? Math.min(Math.floor(opts.maxModules), MAX_MODULES)
      : MAX_MODULES;
    const maxSourceChars = Number(opts.maxSourceChars) > 0
      ? Math.min(Math.floor(opts.maxSourceChars), MAX_SOURCE_CHARS)
      : MAX_SOURCE_CHARS;

    function normalizeEntry(raw) {
      if (!isPlainObject(raw) || raw.schema !== SCHEMA_VERSION) return null;
      const result = manifestApi.validateManifest(raw.manifest);
      if (!result.valid) return null;
      const manifest = result.manifest;
      const record = lifecycle.restore(raw.record);
      if (!record || text(record.moduleId) !== text(manifest.id)) return null;
      if (TERMINAL.indexOf(record.state) >= 0) return null;
      const source = typeof raw.source === "string" ? raw.source : "";
      if (!source || source.length > maxSourceChars) return null;
      const grants = permissionApi.normalizeGrants(manifest, raw.grants);
      return {
        schema: SCHEMA_VERSION,
        id: text(manifest.id),
        manifest: manifest,
        grants: grants,
        record: record,
        source: source,
        // Field aditif: entri lama tanpa autoStart tetap valid dan dianggap mati.
        autoStart: raw.autoStart === true,
        installedAt: timeOf(raw.installedAt, 0),
        updatedAt: timeOf(raw.updatedAt, 0)
      };
    }

    function publicView(entry, includeSource) {
      const view = {
        id: entry.id,
        manifest: entry.manifest,
        grants: entry.grants,
        record: entry.record,
        autoStart: entry.autoStart === true,
        installedAt: entry.installedAt,
        updatedAt: entry.updatedAt,
        // Ukuran source dalam byte UTF-8. Dihitung saat dibaca agar entri lama
        // ikut punya nilai tanpa perlu mengubah skema atau migrasi data.
        sourceSize: typeof entry.source === "string" ? utf8Length(entry.source) : 0
      };
      if (includeSource) view.source = entry.source;
      return view;
    }

    async function list() {
      let all;
      try {
        all = await store.getAll(STORE_NAME);
      } catch (error) {
        return failure(CODES.STORAGE_FAILED, "Gagal membaca daftar modul.");
      }
      const modules = [];
      let invalid = 0;
      (Array.isArray(all) ? all : []).forEach(function (raw) {
        const entry = normalizeEntry(raw);
        if (!entry) {
          invalid += 1;
          return;
        }
        modules.push(publicView(entry, false));
      });
      modules.sort(function (left, right) {
        return right.updatedAt - left.updatedAt;
      });
      return { ok: true, code: CODES.OK, reason: "", modules: modules, invalid: invalid };
    }

    async function get(id) {
      const moduleId = text(id);
      if (!moduleId) return failure(CODES.INVALID_OPTIONS, "ID modul wajib diisi.");
      let raw;
      try {
        raw = await store.get(STORE_NAME, moduleId);
      } catch (error) {
        return failure(CODES.STORAGE_FAILED, "Gagal membaca modul.");
      }
      if (!raw) return failure(CODES.NOT_FOUND, "Modul tidak ditemukan.");
      const entry = normalizeEntry(raw);
      if (!entry) return failure(CODES.INVALID_RECORD, "Data modul tersimpan tidak valid.");
      return { ok: true, code: CODES.OK, reason: "", module: publicView(entry, true), invalid: 0 };
    }

    async function save(input) {
      const source = isPlainObject(input) ? input : {};
      const manifestResult = manifestApi.validateManifest(source.manifest);
      if (!manifestResult.valid) {
        return failure(
          CODES.MANIFEST_INVALID,
          manifestResult.errors.length
            ? (manifestResult.errors[0].field
                ? manifestResult.errors[0].field + ": "
                : "") + manifestResult.errors[0].message
            : "Manifest modul tidak valid."
        );
      }
      const manifest = manifestResult.manifest;
      const record = lifecycle.restore(source.record);
      if (!record || text(record.moduleId) !== text(manifest.id)) {
        return failure(CODES.INVALID_RECORD, "Record lifecycle tidak cocok dengan manifest.");
      }
      if (TERMINAL.indexOf(record.state) >= 0) {
        return failure(CODES.INVALID_RECORD, "Modul yang sudah dicopot tidak bisa disimpan.");
      }
      const entrySource = typeof source.source === "string" ? source.source : "";
      if (!entrySource) {
        return failure(CODES.INVALID_SOURCE, "Entry point modul kosong.");
      }
      if (entrySource.length > maxSourceChars) {
        return failure(CODES.SOURCE_TOO_LARGE, "Entry point modul melewati batas ukuran.");
      }
      const grants = permissionApi.normalizeGrants(manifest, source.grants);

      let existing = null;
      let count = 0;
      try {
        existing = await store.get(STORE_NAME, manifest.id);
        if (!existing) {
          const all = await store.getAll(STORE_NAME);
          count = (Array.isArray(all) ? all : []).filter(function (raw) {
            return !!normalizeEntry(raw);
          }).length;
        }
      } catch (error) {
        return failure(CODES.STORAGE_FAILED, "Gagal membaca modul yang sudah ada.");
      }
      if (!existing && count >= maxModules) {
        return failure(CODES.TOO_MANY, "Batas jumlah modul terpasang tercapai.");
      }

      const at = timeOf(now(), 0) || Date.now();
      const entry = {
        schema: SCHEMA_VERSION,
        id: text(manifest.id),
        manifest: manifest,
        grants: grants,
        record: record,
        source: entrySource,
        autoStart: existing ? existing.autoStart === true : false,
        installedAt: existing ? timeOf(existing.installedAt, at) : at,
        updatedAt: at
      };
      try {
        await store.put(STORE_NAME, entry);
      } catch (error) {
        return failure(CODES.STORAGE_FAILED, "Gagal menyimpan modul.");
      }
      return {
        ok: true,
        code: CODES.OK,
        reason: "",
        module: publicView(entry, false),
        modules: [],
        invalid: 0
      };
    }

    async function setGrants(id, grants) {
      const current = await get(id);
      if (!current.ok) return current;
      const manifest = current.module.manifest;
      const normalized = permissionApi.normalizeGrants(manifest, grants);
      let record = current.module.record;
      if (
        permissionApi.isComplete(manifest, normalized) &&
        record.state === lifecycle.STATES.PERMISSION_PENDING
      ) {
        const moved = lifecycle.transition(record, lifecycle.STATES.INSTALLED, {
          note: "permission lengkap"
        });
        if (moved.ok) record = moved.record;
      }
      const at = timeOf(now(), 0) || Date.now();
      const entry = {
        schema: SCHEMA_VERSION,
        id: current.module.id,
        manifest: manifest,
        grants: normalized,
        record: record,
        source: current.module.source,
        autoStart: current.module.autoStart === true,
        installedAt: current.module.installedAt,
        updatedAt: at
      };
      const check = normalizeEntry(entry);
      if (!check) return failure(CODES.INVALID_RECORD, "Data modul menjadi tidak valid.");
      try {
        await store.put(STORE_NAME, entry);
      } catch (error) {
        return failure(CODES.STORAGE_FAILED, "Gagal menyimpan grant modul.");
      }
      return {
        ok: true,
        code: CODES.OK,
        reason: "",
        module: publicView(entry, false),
        modules: [],
        invalid: 0
      };
    }

    async function updateRecord(record) {
      const restored = lifecycle.restore(record);
      if (!restored) return failure(CODES.INVALID_RECORD, "Record lifecycle tidak valid.");
      if (TERMINAL.indexOf(restored.state) >= 0) {
        return failure(CODES.INVALID_RECORD, "Gunakan remove() untuk modul yang dicopot.");
      }
      const current = await get(restored.moduleId);
      if (!current.ok) return current;
      const at = timeOf(now(), 0) || Date.now();
      const entry = {
        schema: SCHEMA_VERSION,
        id: current.module.id,
        manifest: current.module.manifest,
        grants: current.module.grants,
        record: restored,
        source: current.module.source,
        autoStart: current.module.autoStart === true,
        installedAt: current.module.installedAt,
        updatedAt: at
      };
      try {
        await store.put(STORE_NAME, entry);
      } catch (error) {
        return failure(CODES.STORAGE_FAILED, "Gagal memperbarui state modul.");
      }
      return {
        ok: true,
        code: CODES.OK,
        reason: "",
        module: publicView(entry, false),
        modules: [],
        invalid: 0
      };
    }

    async function setAutoStart(id, enabled) {
      const current = await get(id);
      if (!current.ok) return current;
      const at = timeOf(now(), 0) || Date.now();
      const entry = {
        schema: SCHEMA_VERSION,
        id: current.module.id,
        manifest: current.module.manifest,
        grants: current.module.grants,
        record: current.module.record,
        source: current.module.source,
        autoStart: enabled === true,
        installedAt: current.module.installedAt,
        updatedAt: at
      };
      const check = normalizeEntry(entry);
      if (!check) return failure(CODES.INVALID_RECORD, "Data modul menjadi tidak valid.");
      try {
        await store.put(STORE_NAME, entry);
      } catch (error) {
        return failure(CODES.STORAGE_FAILED, "Gagal menyimpan preferensi modul.");
      }
      return {
        ok: true,
        code: CODES.OK,
        reason: "",
        module: publicView(entry, false),
        modules: [],
        invalid: 0
      };
    }

    async function remove(id) {
      const moduleId = text(id);
      if (!moduleId) return failure(CODES.INVALID_OPTIONS, "ID modul wajib diisi.");
      let existing = null;
      try {
        existing = await store.get(STORE_NAME, moduleId);
      } catch (error) {
        return failure(CODES.STORAGE_FAILED, "Gagal membaca modul.");
      }
      if (!existing) {
        return { ok: true, code: CODES.OK, reason: "", removed: false, module: null, modules: [], invalid: 0 };
      }
      try {
        await store.remove(STORE_NAME, moduleId);
      } catch (error) {
        return failure(CODES.STORAGE_FAILED, "Gagal menghapus modul.");
      }
      return { ok: true, code: CODES.OK, reason: "", removed: true, module: null, modules: [], invalid: 0 };
    }

    return {
      STORE_NAME: STORE_NAME,
      SCHEMA_VERSION: SCHEMA_VERSION,
      MAX_MODULES: maxModules,
      MAX_SOURCE_CHARS: maxSourceChars,
      CODES: CODES,
      list: list,
      get: get,
      save: save,
      setGrants: setGrants,
      updateRecord: updateRecord,
      setAutoStart: setAutoStart,
      remove: remove
    };
  }

  AM.ModuleRegistry = {
    STORE_NAME: STORE_NAME,
    SCHEMA_VERSION: SCHEMA_VERSION,
    MAX_MODULES: MAX_MODULES,
    MAX_SOURCE_CHARS: MAX_SOURCE_CHARS,
    CODES: CODES,
    create: create
  };
})(window.AM = window.AM || {});
