// SPDX-License-Identifier: GPL-3.0-or-later
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const SOURCES = [
  "module-manifest.js",
  "module-package.js",
  "module-permissions.js",
  "module-lifecycle.js",
  "module-installer.js"
].map(function (name) {
  return {
    name: name,
    source: fs.readFileSync(path.join(ROOT, "js", name), "utf8")
  };
});

function boot(only) {
  const window = {};
  const sandbox = { window, console };
  vm.createContext(sandbox);
  SOURCES.forEach(function (entry) {
    if (only && only !== entry.name) return;
    vm.runInContext(entry.source, sandbox, { filename: "js/" + entry.name });
  });
  return window.AM;
}

function manifest(overrides) {
  return Object.assign(
    {
      schemaVersion: 1,
      id: "acme.source",
      name: "Acme Source",
      version: "1.0.0",
      apiVersion: "^1.0.0",
      publisher: { id: "acme", name: "Acme", trust: "community" },
      type: ["source"],
      entry: "dist/index.js",
      capabilities: ["search.online"],
      permissions: [
        { name: "network", scopes: ["api.example.com"], reason: "Cari lagu." },
        { name: "player.read", reason: "Baca status pemutar." }
      ],
      platforms: ["web"],
      license: "MIT",
      checksum: { algorithm: "sha256", value: "a".repeat(64) }
    },
    overrides || {}
  );
}

function packageFiles(overrides) {
  return [
    { path: "dist/index.js", size: 100, compressedSize: 50 },
    { path: "dist/helper.js", size: 200, compressedSize: 80 }
  ].concat(overrides || []);
}

function grants(permissions) {
  return {
    moduleId: "acme.source",
    permissions: permissions
  };
}

function fullGrants() {
  return grants({
    network: { scopes: ["api.example.com"] },
    "player.read": { scopes: [] }
  });
}

function input(overrides) {
  return Object.assign(
    {
      manifest: manifest(),
      files: packageFiles(),
      grants: fullGrants(),
      at: 1000
    },
    overrides || {}
  );
}

test("planInstall melaporkan lapisan yang belum tersedia", function () {
  const am = boot("module-installer.js");
  const result = am.ModuleInstaller.planInstall(input());
  assert.equal(result.ok, false);
  assert.equal(result.code, "unavailable");
  assert.equal(result.record, null);
  assert.equal(result.errors.length, 1);
});

test("manifest tidak valid ditolak tanpa record bila id tidak terbaca", function () {
  const am = boot();
  const result = am.ModuleInstaller.planInstall(
    input({ manifest: manifest({ schemaVersion: 7, id: "Bad Id" }) })
  );
  assert.equal(result.ok, false);
  assert.equal(result.code, "manifest-invalid");
  assert.equal(result.record, null);
  assert.ok(result.errors.length >= 2);
  assert.ok(result.errors.some(function (error) {
    return error.indexOf("schemaVersion") === 0;
  }));
});

test("manifest yang hilang sama sekali ditolak", function () {
  const am = boot();
  const result = am.ModuleInstaller.planInstall({ files: packageFiles() });
  assert.equal(result.code, "manifest-invalid");
  assert.equal(result.record, null);
});

test("isi paket tidak valid menghasilkan record rejected", function () {
  const am = boot();
  const result = am.ModuleInstaller.planInstall(
    input({ files: [{ path: "../evil.js", size: 1, compressedSize: 1 }] })
  );
  assert.equal(result.ok, false);
  assert.equal(result.code, "package-invalid");
  assert.ok(result.errors.length > 0);
  assert.equal(result.record.moduleId, "acme.source");
  assert.equal(result.record.state, "rejected");
  assert.deepEqual(
    Array.from(result.record.history).map(function (entry) {
      return entry.state;
    }),
    ["discovered", "validating", "rejected"]
  );
  assert.equal(result.manifest.id, "acme.source");
  assert.equal(result.package, null);
});

test("batas paket diteruskan ke validator isi", function () {
  const am = boot();
  const result = am.ModuleInstaller.planInstall(input({ limits: { maxFiles: 1 } }));
  assert.equal(result.code, "package-invalid");
  assert.ok(result.errors.some(function (error) {
    return error.indexOf("files") === 0;
  }));
});

test("modul tanpa permission langsung installed", function () {
  const am = boot();
  const result = am.ModuleInstaller.planInstall(
    input({ manifest: manifest({ permissions: [] }), grants: undefined })
  );
  assert.equal(result.ok, true);
  assert.equal(result.code, "installed");
  assert.equal(result.record.state, "installed");
  assert.deepEqual(Array.from(result.pending), []);
  assert.deepEqual(Array.from(result.summary), []);
  assert.deepEqual(
    Array.from(result.record.history).map(function (entry) {
      return entry.state;
    }),
    ["discovered", "validating", "installed"]
  );
});

test("permission belum disetujui menghasilkan permission-pending", function () {
  const am = boot();
  const result = am.ModuleInstaller.planInstall(input({ grants: undefined }));
  assert.equal(result.ok, false);
  assert.equal(result.code, "permission-pending");
  assert.equal(result.record.state, "permission-pending");
  assert.deepEqual(Array.from(result.pending), ["network", "player.read"]);
  assert.deepEqual(
    Array.from(result.summary).map(function (entry) {
      return entry.status;
    }),
    ["pending", "pending"]
  );
});

test("grant sebagian masih permission-pending dan menyebut yang kurang", function () {
  const am = boot();
  const result = am.ModuleInstaller.planInstall(
    input({
      grants: grants({ network: { scopes: ["api.example.com"] } })
    })
  );
  assert.equal(result.code, "permission-pending");
  assert.deepEqual(Array.from(result.pending), ["player.read"]);
  assert.deepEqual(
    Array.from(result.summary).map(function (entry) {
      return entry.status;
    }),
    ["granted", "pending"]
  );
});

test("grant lengkap menghasilkan installed dan grant dibersihkan", function () {
  const am = boot();
  const result = am.ModuleInstaller.planInstall(
    input({
      grants: grants({
        network: { scopes: ["api.example.com", "evil.example.net"] },
        "player.read": {},
        "library.read": {}
      })
    })
  );
  assert.equal(result.ok, true);
  assert.equal(result.code, "installed");
  assert.equal(result.record.state, "installed");
  assert.deepEqual(Array.from(result.grants.permissions.network.scopes), ["api.example.com"]);
  assert.equal("library.read" in result.grants.permissions, false);
});

test("grant dari modul lain tidak dianggap sah", function () {
  const am = boot();
  const result = am.ModuleInstaller.planInstall(
    input({
      grants: {
        moduleId: "other.module",
        permissions: {
          network: { scopes: ["api.example.com"] },
          "player.read": {}
        }
      }
    })
  );
  assert.equal(result.code, "permission-pending");
  assert.deepEqual(Array.from(result.pending), ["network", "player.read"]);
});

test("record hasil plan memakai waktu yang diminta", function () {
  const am = boot();
  const result = am.ModuleInstaller.planInstall(input({ at: 5000 }));
  assert.equal(result.record.createdAt, 5000);
  assert.equal(result.record.history[result.record.history.length - 1].at, 5001);
  assert.equal(result.record.since, 5001);
});

test("wrapper start/ready/fail/disable/uninstall mengikuti lifecycle", function () {
  const am = boot();
  const installer = am.ModuleInstaller;
  const planned = installer.planInstall(input({ at: 10 }));
  let record = planned.record;

  record = installer.start(record, 20).record;
  assert.equal(record.state, "starting");
  record = installer.ready(record, 30).record;
  assert.equal(record.state, "ready");

  const failed = installer.fail(record, "crash", 40);
  assert.equal(failed.ok, true);
  assert.equal(failed.record.state, "failed");
  assert.equal(failed.record.error, "crash");

  record = installer.start(failed.record, 50).record;
  record = installer.ready(record, 60).record;
  record = installer.disable(record, 70).record;
  assert.equal(record.state, "disabled");
  record = installer.start(record, 80).record;
  assert.equal(record.state, "starting");

  const removed = installer.uninstall(record, 90);
  assert.equal(removed.record.state, "uninstalled");
});

test("wrapper menolak transisi yang tidak diizinkan", function () {
  const am = boot();
  const installer = am.ModuleInstaller;
  const planned = installer.planInstall(input());
  const result = installer.ready(planned.record, 1);
  assert.equal(result.ok, false);
  assert.equal(result.code, "invalid-transition");
  assert.equal(result.record, planned.record);
});

test("update hanya bisa dimulai dari keadaan terpasang lalu selesai", function () {
  const am = boot();
  const installer = am.ModuleInstaller;
  let record = installer.planInstall(input()).record;
  const begun = installer.beginUpdate(record, 2);
  assert.equal(begun.ok, true);
  assert.equal(begun.record.state, "updating");
  const done = installer.finishUpdate(begun.record, "installed", 3);
  assert.equal(done.ok, true);
  assert.equal(done.record.state, "installed");

  const invalid = installer.beginUpdate(
    { moduleId: "x", state: "uninstalled", history: [] },
    4
  );
  assert.equal(invalid.ok, false);
});
