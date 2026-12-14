// SPDX-License-Identifier: GPL-3.0-or-later
/* ==========================================================================
   module-manifest.js — skema dan validator manifest modul (Phase 2).

   Modul ini adalah kontrak data untuk paket modul, belum menjalankan kode
   modul apa pun. Isinya:
   - daftar jenis modul, platform, tingkat kepercayaan, dan permission;
   - validasi manifest sebelum paket diterima;
   - subset semver untuk `version` dan `apiVersion` (rentang kompatibilitas);
   - pemeriksaan kompatibilitas manifest dengan versi Module API host.

   Tanpa DOM, tanpa filesystem, dan tanpa API Electron. Validasi bersifat
   whitelist: hanya field yang dikenal yang dikembalikan. Field asing diabaikan
   agar manifest versi baru tidak membuat validator lama melempar, tetapi tidak
   pernah diteruskan ke runtime.
   ========================================================================== */

(function (AM) {
  "use strict";

  const SCHEMA_VERSION = 1;
  const HOST_API_VERSION = "1.0.0";

  const TYPES = Object.freeze([
    "source",
    "importer",
    "lyrics",
    "metadata",
    "artwork",
    "visualizer",
    "integration"
  ]);

  const PLATFORMS = Object.freeze(["web", "desktop"]);
  const TRUST_LEVELS = Object.freeze(["official", "verified", "community"]);

  // Daftar permission sama dengan PLAN.md bagian 7. `network` wajib membawa
  // daftar domain; sisanya tidak memakai scope domain.
  const PERMISSIONS = Object.freeze([
    "network",
    "library.read",
    "playlist.read",
    "playlist.write",
    "player.read",
    "queue.write",
    "lyrics.read",
    "lyrics.provide",
    "metadata.provide",
    "artwork.provide",
    "storage.module",
    "file.userSelected"
  ]);

  const SCOPED_PERMISSIONS = Object.freeze(["network"]);
  const CHECKSUM_ALGORITHMS = Object.freeze({ sha256: 64, sha512: 128 });
  const SIGNATURE_ALGORITHMS = Object.freeze([
    "ecdsa-p256-sha256",
    "rsa-pss-sha256",
    "ed25519"
  ]);
  const MAX_ID_LENGTH = 64;
  const MAX_NAME_LENGTH = 80;
  const MAX_REASON_LENGTH = 200;
  const MAX_ENTRY_LENGTH = 200;
  const MAX_SCOPES = 20;
  const MAX_PUBLIC_KEY_LENGTH = 4096;
  const MAX_SIGNATURE_LENGTH = 2048;

  const ID_RE = /^[a-z0-9](?:[a-z0-9._-]{1,62}[a-z0-9])$/;
  const VERSION_RE =
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z.-]+))?(?:\+([0-9A-Za-z.-]+))?$/;
  const CAPABILITY_RE = /^[a-z][a-z0-9]*(?:\.[a-z][a-z0-9-]*)+$/;
  const HOST_RE = /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?::\d{2,5})?$/;
  const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;
  const KEY_ID_RE = /^[A-Za-z0-9._-]{1,64}$/;

  function isPlainObject(value) {
    return !!value && typeof value === "object" && !Array.isArray(value);
  }

  function text(value) {
    return String(value == null ? "" : value).trim();
  }

  /* ---------------------------------------------------------------- semver */

  function parseSemver(value) {
    const match = VERSION_RE.exec(text(value));
    if (!match) return null;
    return {
      major: Number(match[1]),
      minor: Number(match[2]),
      patch: Number(match[3]),
      prerelease: match[4] || ""
    };
  }

  function compareSemver(a, b) {
    const keys = ["major", "minor", "patch"];
    for (const key of keys) {
      if (a[key] !== b[key]) return a[key] < b[key] ? -1 : 1;
    }
    if (!a.prerelease && !b.prerelease) return 0;
    if (!a.prerelease) return 1;
    if (!b.prerelease) return -1;
    const left = a.prerelease.split(".");
    const right = b.prerelease.split(".");
    const length = Math.max(left.length, right.length);
    for (let index = 0; index < length; index += 1) {
      const x = left[index];
      const y = right[index];
      if (x == null) return -1;
      if (y == null) return 1;
      const xNumber = /^\d+$/.test(x);
      const yNumber = /^\d+$/.test(y);
      if (xNumber && yNumber) {
        const diff = Number(x) - Number(y);
        if (diff) return diff < 0 ? -1 : 1;
      } else if (xNumber) {
        return -1;
      } else if (yNumber) {
        return 1;
      } else if (x !== y) {
        return x < y ? -1 : 1;
      }
    }
    return 0;
  }

  function bareVersion(major, minor, patch) {
    return { major: major, minor: minor, patch: patch, prerelease: "" };
  }

  function upperForCaret(version) {
    if (version.major > 0) return { op: "<", version: bareVersion(version.major + 1, 0, 0) };
    if (version.minor > 0) return { op: "<", version: bareVersion(0, version.minor + 1, 0) };
    return { op: "<", version: bareVersion(0, 0, version.patch + 1) };
  }

  function upperForTilde(version) {
    return { op: "<", version: bareVersion(version.major, version.minor + 1, 0) };
  }

  function parseComparatorSet(value) {
    const set = text(value);
    if (!set) return null;
    if (set === "*" || set === "x") return [];
    const tokens = set.split(/\s+/);
    const out = [];
    for (const token of tokens) {
      const match = /^(>=|<=|>|<|=|\^|~)?(.*)$/.exec(token);
      if (!match) return null;
      const operator = match[1] || "";
      const version = parseSemver(match[2]);
      if (!version) return null;
      if (operator === "^") {
        out.push({ op: ">=", version: version });
        out.push(upperForCaret(version));
      } else if (operator === "~") {
        out.push({ op: ">=", version: version });
        out.push(upperForTilde(version));
      } else if (operator === "" || operator === "=") {
        out.push({ op: "=", version: version });
      } else {
        out.push({ op: operator, version: version });
      }
    }
    return out.length ? out : null;
  }

  // Rentang yang didukung: `*`, versi persis, `^`, `~`, comparator
  // (`>=1.0.0 <2.0.0`), dan alternatif `||`. Rentang parsial/wildcard seperti
  // `1.x` atau hyphen range sengaja belum didukung agar validasi tegas.
  function parseRange(value) {
    const range = text(value);
    if (!range) return null;
    const parts = range.split("||").map((part) => part.trim());
    if (!parts.length || parts.some((part) => !part)) return null;
    const sets = [];
    for (const part of parts) {
      const set = parseComparatorSet(part);
      if (!set) return null;
      sets.push(set);
    }
    return sets;
  }

  function passesComparator(version, comparator) {
    const diff = compareSemver(version, comparator.version);
    switch (comparator.op) {
      case ">=":
        return diff >= 0;
      case ">":
        return diff > 0;
      case "<=":
        return diff <= 0;
      case "<":
        return diff < 0;
      default:
        return diff === 0;
    }
  }

  function isValidRange(value) {
    return parseRange(value) !== null;
  }

  function satisfies(version, range) {
    const target = parseSemver(version);
    const sets = parseRange(range);
    if (!target || !sets) return false;
    return sets.some((set) => set.every((comparator) => passesComparator(target, comparator)));
  }

  /* -------------------------------------------------------------- manifest */

  function isSafeEntry(value) {
    const entry = String(value == null ? "" : value);
    if (!entry || entry.length > MAX_ENTRY_LENGTH) return false;
    if (entry.startsWith("/") || entry.startsWith("\\")) return false;
    if (entry.includes("\\") || entry.includes("\0")) return false;
    const segments = entry.split("/");
    if (segments.some((segment) => !segment || segment === "." || segment === "..")) {
      return false;
    }
    return /^[A-Za-z0-9._/-]+$/.test(entry);
  }

  function isHost(value) {
    const host = text(value).toLowerCase();
    if (!host || host.length > 253) return false;
    if (host.includes("/") || host.includes("?") || host.includes("#")) return false;
    if (host.includes("..") || host.startsWith(".") || host.endsWith(".")) return false;
    return HOST_RE.test(host);
  }

  function validatePublisher(value, add) {
    if (!isPlainObject(value)) {
      add("publisher", "publisher wajib berupa objek.");
      return null;
    }
    const id = text(value.id);
    const name = text(value.name);
    const trust = text(value.trust);
    if (!id || id.length > MAX_ID_LENGTH) {
      add("publisher.id", "publisher.id wajib diisi (maksimum 64 karakter).");
    }
    if (!name || name.length > MAX_NAME_LENGTH) {
      add("publisher.name", "publisher.name wajib diisi (maksimum 80 karakter).");
    }
    if (TRUST_LEVELS.indexOf(trust) < 0) {
      add("publisher.trust", "publisher.trust harus official, verified, atau community.");
    }
    return { id: id, name: name, trust: trust };
  }

  function validateList(value, field, allowed, add) {
    if (!Array.isArray(value) || !value.length) {
      add(field, field + " wajib berisi minimal satu nilai.");
      return [];
    }
    const out = [];
    value.forEach((raw, index) => {
      const item = text(raw).toLowerCase();
      if (allowed.indexOf(item) < 0) {
        add(field + "[" + index + "]", "Nilai " + field + " tidak dikenal: " + text(raw) + ".");
        return;
      }
      if (out.indexOf(item) < 0) out.push(item);
    });
    return out;
  }

  function validateCapabilities(value, add) {
    if (value == null) return [];
    if (!Array.isArray(value)) {
      add("capabilities", "capabilities harus berupa array.");
      return [];
    }
    const out = [];
    value.forEach((raw, index) => {
      const item = text(raw);
      if (!CAPABILITY_RE.test(item)) {
        add("capabilities[" + index + "]", "Nama capability tidak valid: " + item + ".");
        return;
      }
      if (out.indexOf(item) < 0) out.push(item);
    });
    return out;
  }

  function validatePermissions(value, add) {
    if (value == null) return [];
    if (!Array.isArray(value)) {
      add("permissions", "permissions harus berupa array.");
      return [];
    }
    const out = [];
    const seen = new Set();
    value.forEach((entry, index) => {
      const field = "permissions[" + index + "]";
      if (!isPlainObject(entry)) {
        add(field, "Setiap permission wajib berupa objek.");
        return;
      }
      const name = text(entry.name);
      if (PERMISSIONS.indexOf(name) < 0) {
        add(field + ".name", "Permission tidak dikenal: " + name + ".");
        return;
      }
      if (seen.has(name)) {
        add(field + ".name", "Permission " + name + " ditulis lebih dari sekali.");
        return;
      }
      const reason = text(entry.reason);
      if (!reason || reason.length > MAX_REASON_LENGTH) {
        add(field + ".reason", "Alasan permission wajib diisi (maksimum 200 karakter).");
        return;
      }
      const scopes = [];
      const scoped = SCOPED_PERMISSIONS.indexOf(name) >= 0;
      if (scoped) {
        if (!Array.isArray(entry.scopes) || !entry.scopes.length) {
          add(field + ".scopes", "Permission " + name + " wajib menyebut minimal satu domain.");
          return;
        }
        if (entry.scopes.length > MAX_SCOPES) {
          add(field + ".scopes", "Maksimum " + MAX_SCOPES + " domain per permission.");
          return;
        }
        entry.scopes.forEach((raw, scopeIndex) => {
          const host = text(raw).toLowerCase();
          if (!isHost(host)) {
            add(field + ".scopes[" + scopeIndex + "]", "Domain tidak valid: " + text(raw) + ".");
            return;
          }
          if (scopes.indexOf(host) < 0) scopes.push(host);
        });
        if (!scopes.length) return;
      } else if (
        entry.scopes != null &&
        (!Array.isArray(entry.scopes) || entry.scopes.length)
      ) {
        // `validateManifest` selalu mengembalikan `scopes: []` untuk permission
        // non-domain, jadi array kosong harus diterima agar hasil normalisasi
        // bisa divalidasi ulang (idempoten).
        add(field + ".scopes", "Permission " + name + " tidak memakai scope domain.");
        return;
      }
      seen.add(name);
      out.push({ name: name, scopes: scopes, reason: reason });
    });
    return out;
  }

  function validateChecksum(value, add) {
    if (value == null) return null;
    if (!isPlainObject(value)) {
      add("checksum", "checksum harus berupa objek.");
      return null;
    }
    const algorithm = text(value.algorithm).toLowerCase();
    const length = CHECKSUM_ALGORITHMS[algorithm];
    if (!length) {
      add("checksum.algorithm", "checksum.algorithm harus sha256 atau sha512.");
      return null;
    }
    const digest = text(value.value).toLowerCase();
    if (!new RegExp("^[a-f0-9]{" + length + "}$").test(digest)) {
      add("checksum.value", "checksum.value harus " + length + " karakter heksadesimal.");
      return null;
    }
    return { algorithm: algorithm, value: digest };
  }

  // Tanda tangan opsional di skema agar modul lama tetap bisa dibaca. Kebijakan
  // "wajib" ditegakkan saat pemasangan baru, bukan saat registry memuat record.
  function validateSignature(value, add) {
    if (value == null) return null;
    if (!isPlainObject(value)) {
      add("signature", "signature harus berupa objek.");
      return null;
    }
    let invalid = false;
    function fail(field, message) {
      invalid = true;
      add(field, message);
    }
    const algorithm = text(value.algorithm).toLowerCase();
    if (SIGNATURE_ALGORITHMS.indexOf(algorithm) < 0) {
      fail(
        "signature.algorithm",
        "signature.algorithm harus ecdsa-p256-sha256, rsa-pss-sha256, atau ed25519."
      );
    }
    const keyId = text(value.keyId);
    if (!KEY_ID_RE.test(keyId)) {
      fail("signature.keyId", "signature.keyId wajib 1-64 karakter huruf, angka, titik, garis, atau garis bawah.");
    }
    const publicKey = text(value.publicKey);
    if (
      !publicKey ||
      publicKey.length > MAX_PUBLIC_KEY_LENGTH ||
      publicKey.length % 4 !== 0 ||
      !BASE64_RE.test(publicKey)
    ) {
      fail("signature.publicKey", "signature.publicKey harus base64 SPKI yang valid.");
    }
    const signatureValue = text(value.value);
    if (
      !signatureValue ||
      signatureValue.length > MAX_SIGNATURE_LENGTH ||
      signatureValue.length % 4 !== 0 ||
      !BASE64_RE.test(signatureValue)
    ) {
      fail("signature.value", "signature.value harus base64 yang valid.");
    }
    let signedAt = "";
    if (value.signedAt != null) {
      signedAt = text(value.signedAt);
      if (signedAt && isNaN(Date.parse(signedAt))) {
        fail("signature.signedAt", "signature.signedAt harus tanggal ISO yang valid.");
      }
    }
    if (invalid) return null;
    return {
      algorithm: algorithm,
      keyId: keyId,
      publicKey: publicKey,
      value: signatureValue,
      signedAt: signedAt
    };
  }

  function validateManifest(raw) {
    const errors = [];
    const add = (field, message) => {
      errors.push({ field: field, message: message });
    };

    if (!isPlainObject(raw)) {
      add("", "Manifest wajib berupa objek.");
      return { valid: false, errors: errors, manifest: null };
    }

    if (raw.schemaVersion !== SCHEMA_VERSION) {
      add("schemaVersion", "schemaVersion harus " + SCHEMA_VERSION + ".");
    }

    const id = text(raw.id);
    if (!ID_RE.test(id) || id.includes("..")) {
      add("id", "id harus 3-64 karakter huruf kecil, angka, titik, garis, atau garis bawah.");
    }

    const name = text(raw.name);
    if (!name || name.length > MAX_NAME_LENGTH) {
      add("name", "name wajib diisi (maksimum 80 karakter).");
    }

    const version = text(raw.version);
    if (!parseSemver(version)) {
      add("version", "version harus versi semver, misalnya 1.0.0.");
    }

    const apiVersion = text(raw.apiVersion);
    if (!isValidRange(apiVersion)) {
      add("apiVersion", "apiVersion harus rentang semver, misalnya ^1.0.0.");
    }

    const publisher = validatePublisher(raw.publisher, add);
    const types = validateList(raw.type, "type", TYPES, add);
    const platforms = validateList(raw.platforms, "platforms", PLATFORMS, add);

    const entry = text(raw.entry);
    if (!isSafeEntry(entry)) {
      add("entry", "entry harus path relatif di dalam paket tanpa '..'.");
    }

    const capabilities = validateCapabilities(raw.capabilities, add);
    const permissions = validatePermissions(raw.permissions, add);

    const license = text(raw.license);
    if (!license || license.length > MAX_NAME_LENGTH) {
      add("license", "license wajib diisi (maksimum 80 karakter).");
    }

    let repository = "";
    if (raw.repository != null) {
      repository = text(raw.repository);
      // Normalisasi menghasilkan string kosong bila repository tidak diisi;
      // nilai kosong harus lolos validasi ulang (idempoten).
      if (repository && !/^https?:\/\/[^\s]+$/i.test(repository)) {
        add("repository", "repository harus URL http atau https.");
      }
    }

    const checksum = validateChecksum(raw.checksum, add);
    const signature = validateSignature(raw.signature, add);

    if (errors.length) {
      return { valid: false, errors: errors, manifest: null };
    }

    return {
      valid: true,
      errors: [],
      manifest: {
        schemaVersion: SCHEMA_VERSION,
        id: id,
        name: name,
        version: version,
        apiVersion: apiVersion,
        publisher: publisher,
        type: types,
        entry: entry,
        capabilities: capabilities,
        permissions: permissions,
        platforms: platforms,
        license: license,
        repository: repository,
        checksum: checksum,
        signature: signature
      }
    };
  }

  function isCompatible(manifest, hostVersion) {
    if (!isPlainObject(manifest) || typeof manifest.apiVersion !== "string") return false;
    return satisfies(hostVersion || HOST_API_VERSION, manifest.apiVersion);
  }

  AM.ModuleManifest = {
    SCHEMA_VERSION: SCHEMA_VERSION,
    HOST_API_VERSION: HOST_API_VERSION,
    TYPES: TYPES,
    PLATFORMS: PLATFORMS,
    TRUST_LEVELS: TRUST_LEVELS,
    SIGNATURE_ALGORITHMS: SIGNATURE_ALGORITHMS,
    PERMISSIONS: PERMISSIONS,
    parseSemver: parseSemver,
    compareSemver: compareSemver,
    isValidRange: isValidRange,
    satisfies: satisfies,
    validateManifest: validateManifest,
    isCompatible: isCompatible
  };
})(window.AM = window.AM || {});
