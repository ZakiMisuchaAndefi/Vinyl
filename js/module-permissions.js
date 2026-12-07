// SPDX-License-Identifier: GPL-3.0-or-later
/* ==========================================================================
   module-permissions.js — evaluator permission modul (Phase 2).

   Modul ini menjawab satu pertanyaan: boleh atau tidak sebuah modul memakai
   permission tertentu pada cakupan tertentu. Ia memisahkan tiga hal:
   - permission yang DIDEKLARASIKAN manifest;
   - permission yang DISETUJUI pengguna (grant tersimpan);
   - permintaan runtime dari modul.

   Tidak ada DOM, tidak ada penyimpanan, dan tidak ada pemanggilan jaringan.
   Grant adalah objek biasa sehingga nanti bisa disimpan di IndexedDB dan
   divalidasi ulang saat dimuat. Semua keputusan fail-closed: permission yang
   tidak dideklarasikan atau tidak disetujui selalu ditolak.
   ========================================================================== */

(function (AM) {
  "use strict";

  const NETWORK = "network";
  const ALLOWED = "allowed";
  const CODES = Object.freeze({
    ALLOWED: ALLOWED,
    INVALID: "invalid-request",
    NOT_DECLARED: "not-declared",
    NOT_GRANTED: "not-granted",
    SCOPE_NOT_DECLARED: "scope-not-declared",
    SCOPE_NOT_GRANTED: "scope-not-granted"
  });

  const STATUS = Object.freeze({
    GRANTED: "granted",
    PARTIAL: "partial",
    PENDING: "pending"
  });

  function isPlainObject(value) {
    return !!value && typeof value === "object" && !Array.isArray(value);
  }

  function text(value) {
    return String(value == null ? "" : value).trim();
  }

  function declarationList(manifest) {
    if (!isPlainObject(manifest) || !Array.isArray(manifest.permissions)) return [];
    return manifest.permissions
      .filter(function (entry) {
        return isPlainObject(entry) && text(entry.name);
      })
      .map(function (entry) {
        return {
          name: text(entry.name),
          scopes: Array.isArray(entry.scopes)
            ? entry.scopes.map(function (scope) {
                return text(scope).toLowerCase();
              })
            : [],
          reason: text(entry.reason)
        };
      });
  }

  function findDeclaration(manifest, name) {
    const wanted = text(name);
    const list = declarationList(manifest);
    for (let index = 0; index < list.length; index += 1) {
      if (list[index].name === wanted) return list[index];
    }
    return null;
  }

  // Menerima host polos maupun URL penuh. Host dibandingkan persis (tanpa
  // wildcard), sesuai batas manifest yang juga tidak menerima wildcard.
  function hostOf(value) {
    let raw = text(value).toLowerCase();
    if (!raw) return "";
    raw = raw.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
    if (raw.indexOf("//") === 0) raw = raw.slice(2);
    raw = raw.split(/[/?#]/)[0];
    const at = raw.lastIndexOf("@");
    if (at >= 0) raw = raw.slice(at + 1);
    if (raw.charAt(raw.length - 1) === ".") raw = raw.slice(0, -1);
    return raw;
  }

  function uniqueHosts(value) {
    if (!Array.isArray(value)) return [];
    const out = [];
    value.forEach(function (item) {
      const host = hostOf(item);
      if (host && out.indexOf(host) < 0) out.push(host);
    });
    return out;
  }

  function emptyGrants(manifest) {
    return {
      moduleId: manifest && typeof manifest.id === "string" ? manifest.id : "",
      permissions: {}
    };
  }

  // Grant yang dimuat dari penyimpanan tidak pernah dipercaya mentah. Hanya
  // permission yang dideklarasikan yang dipertahankan, dan scope jaringan
  // dipotong ke scope yang dideklarasikan.
  function normalizeGrants(manifest, raw) {
    const out = emptyGrants(manifest);
    if (!isPlainObject(raw) || !isPlainObject(raw.permissions)) return out;
    if (raw.moduleId && raw.moduleId !== out.moduleId) return out;

    declarationList(manifest).forEach(function (declaration) {
      const saved = raw.permissions[declaration.name];
      if (!saved) return;
      if (declaration.name === NETWORK) {
        const allowed = uniqueHosts(saved.scopes).filter(function (scope) {
          return declaration.scopes.indexOf(scope) >= 0;
        });
        if (allowed.length) out.permissions[declaration.name] = { scopes: allowed };
        return;
      }
      out.permissions[declaration.name] = { scopes: [] };
    });
    return out;
  }

  function grant(manifest, grants, name, scopes) {
    const errors = [];
    const declaration = findDeclaration(manifest, name);
    if (!declaration) {
      return {
        ok: false,
        grants: normalizeGrants(manifest, grants),
        errors: ["Permission tidak dideklarasikan: " + text(name) + "."]
      };
    }

    const base = normalizeGrants(manifest, grants);
    const permissions = Object.assign({}, base.permissions);

    if (declaration.name === NETWORK) {
      const requested = uniqueHosts(scopes);
      if (!requested.length) {
        return {
          ok: false,
          grants: base,
          errors: ["Permission network wajib menyebut minimal satu domain."]
        };
      }
      requested.forEach(function (scope) {
        if (declaration.scopes.indexOf(scope) < 0) {
          errors.push("Domain tidak dideklarasikan manifest: " + scope + ".");
        }
      });
      if (errors.length) return { ok: false, grants: base, errors: errors };
      const existing = permissions[NETWORK] ? permissions[NETWORK].scopes : [];
      const merged = existing.slice();
      requested.forEach(function (scope) {
        if (merged.indexOf(scope) < 0) merged.push(scope);
      });
      permissions[NETWORK] = { scopes: merged };
    } else {
      if (Array.isArray(scopes) && scopes.length) {
        return {
          ok: false,
          grants: base,
          errors: ["Permission " + declaration.name + " tidak memakai domain."]
        };
      }
      permissions[declaration.name] = { scopes: [] };
    }

    return {
      ok: true,
      grants: { moduleId: base.moduleId, permissions: permissions },
      errors: []
    };
  }

  function revoke(manifest, grants, name) {
    const base = normalizeGrants(manifest, grants);
    const permissions = Object.assign({}, base.permissions);
    delete permissions[text(name)];
    return { moduleId: base.moduleId, permissions: permissions };
  }

  function check(manifest, grants, request) {
    if (!isPlainObject(request) || !text(request.name)) {
      return { allowed: false, code: CODES.INVALID, reason: "Permintaan permission tidak valid." };
    }
    const name = text(request.name);
    const declaration = findDeclaration(manifest, name);
    if (!declaration) {
      return {
        allowed: false,
        code: CODES.NOT_DECLARED,
        reason: "Permission tidak dideklarasikan: " + name + "."
      };
    }

    const normalized = normalizeGrants(manifest, grants);
    const saved = normalized.permissions[name];

    if (name === NETWORK) {
      const host = hostOf(request.scope);
      if (!host) {
        return {
          allowed: false,
          code: CODES.INVALID,
          reason: "Permintaan network wajib menyebut domain."
        };
      }
      if (declaration.scopes.indexOf(host) < 0) {
        return {
          allowed: false,
          code: CODES.SCOPE_NOT_DECLARED,
          reason: "Domain tidak dideklarasikan manifest: " + host + "."
        };
      }
      if (!saved || saved.scopes.indexOf(host) < 0) {
        return {
          allowed: false,
          code: CODES.SCOPE_NOT_GRANTED,
          reason: "Domain belum disetujui pengguna: " + host + "."
        };
      }
      return { allowed: true, code: CODES.ALLOWED, reason: "", scope: host };
    }

    if (request.scope != null && text(request.scope)) {
      return {
        allowed: false,
        code: CODES.INVALID,
        reason: "Permission " + name + " tidak memakai domain."
      };
    }
    if (!saved) {
      return {
        allowed: false,
        code: CODES.NOT_GRANTED,
        reason: "Permission belum disetujui pengguna: " + name + "."
      };
    }
    return { allowed: true, code: CODES.ALLOWED, reason: "" };
  }

  function summary(manifest, grants) {
    const normalized = normalizeGrants(manifest, grants);
    return declarationList(manifest).map(function (declaration) {
      const saved = normalized.permissions[declaration.name];
      const granted = saved ? saved.scopes.slice() : [];
      let status = STATUS.PENDING;
      if (declaration.name === NETWORK) {
        const covered = granted.filter(function (scope) {
          return declaration.scopes.indexOf(scope) >= 0;
        });
        if (covered.length && covered.length === declaration.scopes.length) {
          status = STATUS.GRANTED;
        } else if (covered.length) {
          status = STATUS.PARTIAL;
        }
      } else if (saved) {
        status = STATUS.GRANTED;
      }
      return {
        name: declaration.name,
        reason: declaration.reason,
        scopes: declaration.scopes.slice(),
        grantedScopes: granted,
        status: status
      };
    });
  }

  // Siap dijalankan bila setiap permission yang dideklarasikan sudah disetujui
  // penuh. Modul dengan beberapa domain harus mendapat semua domain itu agar
  // tidak gagal separuh jalan; pemanggil bisa memakai `summary` untuk prompt
  // bertahap.
  function isComplete(manifest, grants) {
    return summary(manifest, grants).every(function (entry) {
      return entry.status === STATUS.GRANTED;
    });
  }

  function pendingPermissions(manifest, grants) {
    return summary(manifest, grants)
      .filter(function (entry) {
        return entry.status !== STATUS.GRANTED;
      })
      .map(function (entry) {
        return entry.name;
      });
  }

  AM.ModulePermissions = {
    NETWORK: NETWORK,
    CODES: CODES,
    STATUS: STATUS,
    emptyGrants: emptyGrants,
    normalizeGrants: normalizeGrants,
    grant: grant,
    revoke: revoke,
    check: check,
    summary: summary,
    isComplete: isComplete,
    pendingPermissions: pendingPermissions,
    hostOf: hostOf
  };
})(window.AM = window.AM || {});
