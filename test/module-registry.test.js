// SPDX-License-Identifier: GPL-3.0-or-later
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const SOURCES = [
  "js/module-manifest.js",
  "js/module-permissions.js",
  "js/module-lifecycle.js",
  "js/module-registry.js"
].map(function (file) {
  return { file: file, source: fs.readFileSync(path.join(ROOT, file), "utf8") };
});

function boot() {
  const window = {};
  const sandbox = { window: window, console: console };
  vm.createContext(sandbox);
  SOURCES.forEach(function (entry) {
    vm.runInContext(entry.source, sandbox, { filename: entry.file });
  });
  return window.AM;
}

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

function manifest(overrides) {
  return Object.assign(
    {
      schemaVersion: 1,
      id: "acme.registry",
      name: "Registry Uji",
      version: "1.0.0",
      apiVersion: "^1.0.0",
      publisher: { id: "acme", name: "Acme", trust: "community" },
      type: ["integration"],
      entry: "dist/index.js",
      capabilities: ["ui.panel"],
      permissions: [{ name: "player.read", reason: "Baca status pemutar." }],
      platforms: ["web"],
      license: "MIT",
      checksum: { algorithm: "sha256", value: "a".repeat(64) }
    },
    overrides || {}
  );
}

function recordOf(AM, state, at, moduleId) {
  const id = moduleId || "acme.registry";
  let record = AM.ModuleLifecycle.create(id, { at: at || 100 });
  record = AM.ModuleLifecycle.transition(record, "validating", { at: (at || 100) + 10 }).record;
  record = AM.ModuleLifecycle.transition(record, "installed", { at: (at || 100) + 20 }).record;
  if (state && state !== "installed") {
    record = AM.ModuleLifecycle.transition(record, state, {
      at: (at || 100) + 30,
      error: state === "failed" ? "gagal" : ""
    }).record;
  }
  return record;
}

function fakeStore() {
  const data = new Map();
  const store = {
    data: data,
    failGetAll: false,
    failPut: false,
    getAll: function () {
      if (store.failGetAll) return Promise.reject(new Error("baca gagal"));
      return Promise.resolve(Array.from(data.values()));
    },
    get: function (name, key) {
      return Promise.resolve(data.get(key) || null);
    },
    put: function (name, value) {
      if (store.failPut) return Promise.reject(new Error("tulis gagal"));
      data.set(value.id, value);
      return Promise.resolve(value);
    },
    remove: function (name, key) {
      data.delete(key);
      return Promise.resolve();
    }
  };
  return store;
}

function setup(overrides) {
  const AM = boot();
  const store = fakeStore();
  const registry = AM.ModuleRegistry.create(
    Object.assign({ store: store, now: function () { return 1000; } }, overrides || {})
  );
  return { AM: AM, registry: registry, store: store };
}

function input(AM, overrides) {
  return Object.assign(
    {
      manifest: manifest(),
      record: recordOf(AM),
      source: "export default 1;",
      grants: { moduleId: "acme.registry", permissions: {} }
    },
    overrides || {}
  );
}

test("create menolak lingkungan yang tidak lengkap", function () {
  const AM = boot();
  assert.equal(AM.ModuleRegistry.create(), null);
  assert.equal(AM.ModuleRegistry.create({ store: {} }), null);
  assert.ok(AM.ModuleRegistry.create({ store: fakeStore() }));
});

test("save menyimpan manifest, record, grant, dan source", async function () {
  const { AM, registry, store } = setup();
  const result = await registry.save(input(AM));
  assert.equal(result.ok, true);
  assert.equal(result.module.id, "acme.registry");
  assert.equal(result.module.source, undefined);
  assert.equal(result.module.installedAt, 1000);
  assert.equal(result.module.updatedAt, 1000);
  assert.equal(store.data.size, 1);

  const listed = await registry.list();
  assert.equal(listed.ok, true);
  assert.equal(listed.modules.length, 1);
  assert.equal(listed.modules[0].id, "acme.registry");
  assert.equal(listed.modules[0].source, undefined);
  assert.deepEqual(plain(listed.modules[0].manifest), plain(AM.ModuleManifest.validateManifest(manifest()).manifest));

  const full = await registry.get("acme.registry");
  assert.equal(full.ok, true);
  assert.equal(full.module.source, "export default 1;");
  assert.equal(full.module.record.state, "installed");
  assert.deepEqual(plain(full.module.grants), {
    moduleId: "acme.registry",
    permissions: {}
  });
});

test("sourceSize dilaporkan dalam byte UTF-8 tanpa membocorkan source di list", async function () {
  const { AM, registry } = setup();
  const source = "export default 'héllo';";
  const saved = await registry.save(input(AM, { source: source }));
  assert.equal(saved.ok, true);
  assert.equal(saved.module.sourceSize, Buffer.byteLength(source, "utf8"));

  const listed = await registry.list();
  assert.equal(listed.ok, true);
  assert.equal(listed.modules[0].sourceSize, Buffer.byteLength(source, "utf8"));
  assert.equal(listed.modules[0].source, undefined);

  const full = await registry.get("acme.registry");
  assert.equal(full.ok, true);
  assert.equal(full.module.sourceSize, Buffer.byteLength(source, "utf8"));
  assert.equal(full.module.source, source);
});

test("autoStart tersimpan, terbaca, dan tidak hilang saat update", async function () {
  const { AM, registry, store } = setup();
  const saved = await registry.save(input(AM));
  assert.equal(saved.ok, true);
  assert.equal(saved.module.autoStart, false);

  const on = await registry.setAutoStart("acme.registry", true);
  assert.equal(on.ok, true);
  assert.equal(on.module.autoStart, true);

  const full = await registry.get("acme.registry");
  assert.equal(full.module.autoStart, true);
  const listed = await registry.list();
  assert.equal(listed.modules[0].autoStart, true);

  // updateRecord, setGrants, dan save ulang tidak boleh menghapus preferensi.
  const updated = await registry.updateRecord(recordOf(AM));
  assert.equal(updated.ok, true);
  assert.equal(updated.module.autoStart, true);

  const grants = await registry.setGrants("acme.registry", {
    moduleId: "acme.registry",
    permissions: {}
  });
  assert.equal(grants.ok, true);
  assert.equal(grants.module.autoStart, true);

  const resaved = await registry.save(input(AM));
  assert.equal(resaved.ok, true);
  assert.equal(resaved.module.autoStart, true);
  assert.equal(store.data.get("acme.registry").autoStart, true);

  const off = await registry.setAutoStart("acme.registry", false);
  assert.equal(off.ok, true);
  assert.equal(off.module.autoStart, false);

  const missing = await registry.setAutoStart("acme.tidak-ada", true);
  assert.equal(missing.ok, false);
  assert.equal(missing.code, "not-found");
});

test("save menolak manifest, record, dan source yang tidak valid", async function () {  const { AM, registry } = setup();
  const badManifest = await registry.save(input(AM, { manifest: manifest({ id: "Bad Id" }) }));
  assert.equal(badManifest.ok, false);
  assert.equal(badManifest.code, "manifest-invalid");

  const badRecord = await registry.save(input(AM, { record: { moduleId: "lain.modul", state: "installed" } }));
  assert.equal(badRecord.ok, false);
  assert.equal(badRecord.code, "invalid-record");

  const emptySource = await registry.save(input(AM, { source: "" }));
  assert.equal(emptySource.ok, false);
  assert.equal(emptySource.code, "invalid-source");

  const terminal = await registry.save(
    input(AM, { record: (function () {
      const record = recordOf(AM);
      return AM.ModuleLifecycle.transition(record, "uninstalled").record;
    })() })
  );
  assert.equal(terminal.ok, false);
  assert.equal(terminal.code, "invalid-record");
});

test("save menghormati batas ukuran source dan jumlah modul", async function () {
  const AM = boot();
  const registry = AM.ModuleRegistry.create({
    store: fakeStore(),
    now: function () { return 1000; },
    maxModules: 1,
    maxSourceChars: 8
  });
  const tooLarge = await registry.save(input(AM, { source: "123456789" }));
  assert.equal(tooLarge.ok, false);
  assert.equal(tooLarge.code, "source-too-large");

  assert.equal((await registry.save(input(AM, { source: "12345678" }))).ok, true);
  const second = await registry.save(
    input(AM, {
      manifest: manifest({ id: "acme.kedua" }),
      record: recordOf(AM, null, 100, "acme.kedua"),
      source: "x"
    })
  );
  assert.equal(second.ok, false);
  assert.equal(second.code, "too-many");
});

test("save pada modul yang sudah ada tidak dihitung sebagai modul baru", async function () {
  const { AM, registry } = setup({ maxModules: 1 });
  const one = AM.ModuleRegistry.create({
    store: fakeStore(),
    maxModules: 1,
    now: function () { return 1000; }
  });
  assert.equal((await one.save(input(AM))).ok, true);
  const update = await one.save(input(AM, { source: "export default 2;" }));
  assert.equal(update.ok, true);
  const full = await one.get("acme.registry");
  assert.equal(full.module.source, "export default 2;");
  assert.equal((await one.list()).modules.length, 1);
});

test("get dan remove menangani modul yang tidak ada", async function () {
  const { registry } = setup();
  const missing = await registry.get("acme.tidak.ada");
  assert.equal(missing.ok, false);
  assert.equal(missing.code, "not-found");

  const removed = await registry.remove("acme.tidak.ada");
  assert.equal(removed.ok, true);
  assert.equal(removed.removed, false);
});

test("remove menghapus modul yang ada", async function () {
  const { AM, registry, store } = setup();
  await registry.save(input(AM));
  const removed = await registry.remove("acme.registry");
  assert.equal(removed.ok, true);
  assert.equal(removed.removed, true);
  assert.equal(store.data.size, 0);
  assert.equal((await registry.get("acme.registry")).code, "not-found");
});

test("list melewati data rusak dan menghitungnya", async function () {
  const { AM, registry, store } = setup();
  await registry.save(input(AM));
  store.data.set("rusak", { schema: 1, id: "rusak", manifest: {}, record: {}, source: "x" });
  store.data.set("skema", { schema: 99 });
  const listed = await registry.list();
  assert.equal(listed.ok, true);
  assert.equal(listed.modules.length, 1);
  assert.equal(listed.invalid, 2);
});

test("setGrants menaikkan permission-pending menjadi installed saat lengkap", async function () {
  const { AM, registry } = setup();
  let record = AM.ModuleLifecycle.create("acme.registry");
  record = AM.ModuleLifecycle.transition(record, "validating").record;
  record = AM.ModuleLifecycle.transition(record, "permission-pending").record;
  assert.equal((await registry.save(input(AM, { record: record, grants: undefined }))).ok, true);

  const partial = await registry.setGrants("acme.registry", {
    moduleId: "acme.registry",
    permissions: {}
  });
  assert.equal(partial.ok, true);
  assert.equal(partial.module.record.state, "permission-pending");

  const complete = await registry.setGrants("acme.registry", {
    moduleId: "acme.registry",
    permissions: { "player.read": { scopes: [] } }
  });
  assert.equal(complete.ok, true);
  assert.equal(complete.module.record.state, "installed");
  assert.deepEqual(plain(complete.module.grants.permissions), {
    "player.read": { scopes: [] }
  });
});

test("updateRecord menyimpan state baru dan menolak id yang tidak ada", async function () {
  const { AM, registry } = setup();
  await registry.save(input(AM));
  let record = recordOf(AM);
  record = AM.ModuleLifecycle.transition(record, "starting").record;
  record = AM.ModuleLifecycle.transition(record, "ready").record;
  const updated = await registry.updateRecord(record);
  assert.equal(updated.ok, true);
  assert.equal(updated.module.record.state, "ready");
  assert.equal(updated.module.updatedAt, 1000);

  const missing = await registry.updateRecord(
    AM.ModuleLifecycle.create("acme.tidak.ada")
  );
  assert.equal(missing.ok, false);
  assert.equal(missing.code, "not-found");
});

test("kegagalan penyimpanan dilaporkan sebagai storage-failed", async function () {
  const { AM, registry, store } = setup();
  store.failPut = true;
  const saved = await registry.save(input(AM));
  assert.equal(saved.ok, false);
  assert.equal(saved.code, "storage-failed");

  store.failGetAll = true;
  const listed = await registry.list();
  assert.equal(listed.ok, false);
  assert.equal(listed.code, "storage-failed");
});

test("list mengurutkan modul dari yang paling baru diperbarui", async function () {
  const AM = boot();
  const store = fakeStore();
  let clock = 1000;
  const registry = AM.ModuleRegistry.create({
    store: store,
    now: function () { return clock; }
  });
  await registry.save(
    input(AM, {
      manifest: manifest({ id: "acme.satu" }),
      record: recordOf(AM, null, 100, "acme.satu")
    })
  );
  clock = 2000;
  await registry.save(
    input(AM, {
      manifest: manifest({ id: "acme.dua" }),
      record: recordOf(AM, null, 100, "acme.dua")
    })
  );
  const listed = await registry.list();
  assert.deepEqual(plain(listed.modules.map(function (module) { return module.id; })), [
    "acme.dua",
    "acme.satu"
  ]);
});
