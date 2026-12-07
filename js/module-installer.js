// SPDX-License-Identifier: GPL-3.0-or-later
/* ==========================================================================
   module-installer.js — rencana pemasangan modul (Phase 2).

   Menyatukan empat lapisan yang sudah ada:
   1. `AM.ModuleManifest`     — validasi metadata;
   2. `AM.ModulePackage`      — validasi isi paket;
   3. `AM.ModulePermissions`  — deklarasi vs grant pengguna;
   4. `AM.ModuleLifecycle`    — state machine.

   Fungsi utamanya `planInstall` hanya MENGHITUNG hasil: tidak menulis berkas,
   tidak mengekstrak arsip, tidak menyimpan grant, dan tidak menjalankan modul.
   Pemanggil memakai hasilnya untuk menampilkan error, prompt permission, atau
   menyimpan record.
   ========================================================================== */

(function (AM) {
  "use strict";

  const CODES = Object.freeze({
    INSTALLED: "installed",
    PERMISSION_PENDING: "permission-pending",
    MANIFEST_INVALID: "manifest-invalid",
    PACKAGE_INVALID: "package-invalid",
    UNAVAILABLE: "unavailable"
  });

  function text(value) {
    return String(value == null ? "" : value).trim();
  }

  function timeOf(value, fallback) {
    if (typeof value === "number" && isFinite(value) && value >= 0) {
      return Math.floor(value);
    }
    return fallback;
  }

  function available() {
    return (
      !!AM.ModuleManifest &&
      !!AM.ModulePackage &&
      !!AM.ModulePermissions &&
      !!AM.ModuleLifecycle
    );
  }

  // Membangun record lewat transisi resmi agar riwayatnya sama dengan jalur
  // runtime. `steps` selalu dimulai dari discovered.
  function buildRecord(moduleId, steps, at, note) {
    const lifecycle = AM.ModuleLifecycle;
    let record = lifecycle.create(moduleId, { at: at });
    if (!record) return null;
    for (let index = 0; index < steps.length; index += 1) {
      const result = lifecycle.transition(record, steps[index], {
        at: at + index,
        note: index === steps.length - 1 ? note : ""
      });
      if (!result.ok) return null;
      record = result.record;
    }
    return record;
  }

  function rejectedRecord(moduleId, at, note) {
    return buildRecord(moduleId, ["validating", "rejected"], at, note);
  }

  function planInstall(input) {
    if (!available()) {
      return {
        ok: false,
        code: CODES.UNAVAILABLE,
        errors: ["Lapisan modul belum lengkap."],
        record: null,
        manifest: null,
        package: null,
        summary: [],
        pending: [],
        grants: null
      };
    }
    const source = input && typeof input === "object" ? input : {};
    const at = timeOf(source.at, Date.now());
    const manifestApi = AM.ModuleManifest;
    const packageApi = AM.ModulePackage;
    const permissionApi = AM.ModulePermissions;
    const lifecycle = AM.ModuleLifecycle;

    const manifestResult = manifestApi.validateManifest(source.manifest);
    if (!manifestResult.valid) {
      const moduleId =
        manifestResult.manifest && manifestResult.manifest.id
          ? manifestResult.manifest.id
          : "";
      return {
        ok: false,
        code: CODES.MANIFEST_INVALID,
        errors: manifestResult.errors.map(function (error) {
          return (error.field ? error.field + ": " : "") + error.message;
        }),
        record: moduleId ? rejectedRecord(moduleId, at, "manifest tidak valid") : null,
        manifest: null,
        package: null,
        summary: [],
        pending: [],
        grants: null
      };
    }

    const manifest = manifestResult.manifest;
    const packageResult = packageApi.validatePackage({
      manifest: source.manifest,
      files: source.files,
      limits: source.limits
    });
    if (!packageResult.valid) {
      return {
        ok: false,
        code: CODES.PACKAGE_INVALID,
        errors: packageResult.errors.map(function (error) {
          return (error.field ? error.field + ": " : "") + error.message;
        }),
        record: rejectedRecord(manifest.id, at, "isi paket tidak valid"),
        manifest: manifest,
        package: null,
        summary: [],
        pending: [],
        grants: null
      };
    }

    const grants = permissionApi.normalizeGrants(manifest, source.grants);
    const summary = permissionApi.summary(manifest, grants);
    const complete = permissionApi.isComplete(manifest, grants);
    const pending = permissionApi.pendingPermissions(manifest, grants);
    const state = complete ? lifecycle.STATES.INSTALLED : lifecycle.STATES.PERMISSION_PENDING;
    const steps = complete
      ? [lifecycle.STATES.VALIDATING, lifecycle.STATES.INSTALLED]
      : [lifecycle.STATES.VALIDATING, lifecycle.STATES.PERMISSION_PENDING];
    const note = complete ? "paket dan izin lengkap" : "menunggu izin pengguna";

    return {
      ok: complete,
      code: complete ? CODES.INSTALLED : CODES.PERMISSION_PENDING,
      errors: [],
      record: buildRecord(manifest.id, steps, at, note),
      manifest: manifest,
      package: packageResult.package,
      summary: summary,
      pending: pending,
      grants: grants
    };
  }

  function transitionTo(record, state, meta) {
    const lifecycle = AM.ModuleLifecycle;
    if (!lifecycle) {
      return { ok: false, code: "unavailable", reason: "Lifecycle tidak tersedia.", record: record };
    }
    return lifecycle.transition(record, state, meta);
  }

  function start(record, at) {
    return transitionTo(record, AM.ModuleLifecycle.STATES.STARTING, { at: at });
  }

  function ready(record, at) {
    return transitionTo(record, AM.ModuleLifecycle.STATES.READY, { at: at });
  }

  function fail(record, reason, at) {
    return transitionTo(record, AM.ModuleLifecycle.STATES.FAILED, {
      at: at,
      error: text(reason)
    });
  }

  function disable(record, at) {
    return transitionTo(record, AM.ModuleLifecycle.STATES.DISABLED, { at: at });
  }

  function uninstall(record, at) {
    return transitionTo(record, AM.ModuleLifecycle.STATES.UNINSTALLED, { at: at });
  }

  function beginUpdate(record, at) {
    return transitionTo(record, AM.ModuleLifecycle.STATES.UPDATING, { at: at });
  }

  function finishUpdate(record, state, at) {
    return transitionTo(record, state, { at: at });
  }

  AM.ModuleInstaller = {
    CODES: CODES,
    planInstall: planInstall,
    start: start,
    ready: ready,
    fail: fail,
    disable: disable,
    uninstall: uninstall,
    beginUpdate: beginUpdate,
    finishUpdate: finishUpdate
  };
})(window.AM = window.AM || {});
