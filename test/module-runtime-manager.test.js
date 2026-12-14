// SPDX-License-Identifier: GPL-3.0-or-later
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const SOURCES = [
  "js/module-lifecycle.js",
  "js/module-watchdog.js",
  "js/module-runtime-manager.js"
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

function moduleOf(AM, id, options) {
  const opts = options || {};
  const target = opts.state || "installed";
  let record = AM.ModuleLifecycle.create(id, { at: 100 });
  record = AM.ModuleLifecycle.transition(record, "validating", { at: 110 }).record;
  if (target === "permission-pending") {
    record = AM.ModuleLifecycle.transition(record, "permission-pending", { at: 120 }).record;
  } else {
    record = AM.ModuleLifecycle.transition(record, "installed", { at: 120 }).record;
    if (target === "starting" || target === "ready") {
      record = AM.ModuleLifecycle.transition(record, "starting", { at: 130 }).record;
    }
    if (target === "ready") {
      record = AM.ModuleLifecycle.transition(record, "ready", { at: 140 }).record;
    }
    if (target === "disabled") {
      record = AM.ModuleLifecycle.transition(record, "disabled", { at: 130 }).record;
    }
    if (target === "updating") {
      record = AM.ModuleLifecycle.transition(record, "updating", { at: 130 }).record;
    }
    if (target === "failed") {
      record = AM.ModuleLifecycle.transition(record, "failed", {
        at: 130,
        error: "gagal sebelumnya"
      }).record;
    }
    if (target === "uninstalled") {
      record = AM.ModuleLifecycle.transition(record, "uninstalled", { at: 130 }).record;
    }
  }
  return {
    id: id,
    manifest: { id: id, name: "Modul " + id, version: "1.0.0" },
    grants: { moduleId: id, permissions: {} },
    record: record,
    autoStart: opts.autoStart === true,
    source: "export default '" + id + "';",
    installedAt: 1000,
    updatedAt: 1000
  };
}

function fakeRegistry(initial) {
  const data = new Map();
  (initial || []).forEach(function (module) {
    data.set(module.id, module);
  });
  return {
    data: data,
    list: function () {
      return Promise.resolve({
        ok: true,
        modules: Array.from(data.values()).filter(function (module) {
          return module.record.state !== "uninstalled";
        }),
        invalid: 0
      });
    },
    get: function (id) {
      return Promise.resolve(
        data.has(id)
          ? { ok: true, module: data.get(id) }
          : { ok: false, code: "not-found", reason: "Modul tidak ditemukan." }
      );
    },
    updateRecord: function (record) {
      const module = data.get(record.moduleId);
      if (!module) {
        return Promise.resolve({ ok: false, code: "not-found", reason: "Modul tidak ditemukan." });
      }
      module.record = record;
      return Promise.resolve({ ok: true, module: module });
    },
    setAutoStart: function (id, enabled) {
      const module = data.get(id);
      if (!module) {
        return Promise.resolve({ ok: false, code: "not-found", reason: "Modul tidak ditemukan." });
      }
      module.autoStart = enabled === true;
      return Promise.resolve({ ok: true, module: module });
    }
  };
}

function runtimeFactory(AM, behavior) {
  const opts = behavior || {};
  return function (input) {
    let record = input.record;
    function move(next, meta) {
      const outcome = AM.ModuleLifecycle.transition(record, next, meta);
      if (outcome.ok) record = outcome.record;
      return outcome;
    }
    return {
      start: function () {
        move("starting");
        if (opts.fail) {
          move("failed", { error: "gagal uji" });
          if (typeof input.onChange === "function") input.onChange(record);
          return Promise.resolve({
            ok: false,
            code: "module-error",
            message: "gagal uji",
            record: record
          });
        }
        move("ready");
        if (typeof input.onChange === "function") input.onChange(record);
        return Promise.resolve({ ok: true, record: record });
      },
      stop: function () {
        move("disabled");
        if (typeof input.onChange === "function") input.onChange(record);
        return { ok: true, record: record };
      },
      health: function () {
        if (typeof opts.health === "function") {
          return Promise.resolve(opts.health());
        }
        return Promise.resolve({ ok: true, code: "ok" });
      },
      get record() {
        return record;
      }
    };
  };
}

function managerOf(AM, registry, behavior, options) {
  return AM.ModuleRuntimeManager.create(
    Object.assign(
      {
        registry: registry,
        runtimeFactory: runtimeFactory(AM, behavior),
        backend: null,
        notify: function () {}
      },
      options || {}
    )
  );
}

function fakeTimers() {
  const scheduled = [];
  return {
    scheduled: scheduled,
    setTimeout: function (callback, delay) {
      scheduled.push({ callback: callback, delay: delay });
      return scheduled.length;
    },
    clearTimeout: function () {}
  };
}

function flush() {
  return new Promise(function (resolve) {
    setImmediate(resolve);
  });
}

test("start menjalankan modul, menandai aktif, dan memberi tahu subscriber", async function () {
  const AM = boot();
  const module = moduleOf(AM, "acme.satu");
  const registry = fakeRegistry([module]);
  const manager = managerOf(AM, registry);
  const events = [];
  manager.subscribe(function (ids) {
    events.push(Array.from(ids));
  });

  const result = await manager.start("acme.satu");
  assert.equal(result.ok, true);
  assert.equal(manager.isActive("acme.satu"), true);
  assert.equal(manager.count(), 1);
  assert.deepEqual(Array.from(manager.activeIds()), ["acme.satu"]);
  assert.deepEqual(events, [["acme.satu"]]);
  assert.equal(registry.data.get("acme.satu").record.state, "ready");

  const again = await manager.start("acme.satu");
  assert.equal(again.ok, true);
  assert.equal(again.already, true);

  const stopped = await manager.stop("acme.satu");
  assert.equal(stopped.ok, true);
  assert.equal(manager.isActive("acme.satu"), false);
  assert.equal(registry.data.get("acme.satu").record.state, "disabled");
});

test("start menolak modul di atas batas aktif", async function () {
  const AM = boot();
  const registry = fakeRegistry([
    moduleOf(AM, "acme.a"),
    moduleOf(AM, "acme.b")
  ]);
  const manager = managerOf(AM, registry, null, { maxActive: 1 });

  const first = await manager.start("acme.a");
  assert.equal(first.ok, true);
  const second = await manager.start("acme.b");
  assert.equal(second.ok, false);
  assert.equal(second.code, "limit");
  assert.equal(manager.count(), 1);
});

test("start memulihkan record ready dari sesi sebelumnya", async function () {
  const AM = boot();
  const module = moduleOf(AM, "acme.ready", { state: "ready" });
  const registry = fakeRegistry([module]);
  const manager = managerOf(AM, registry);

  const result = await manager.start("acme.ready");
  assert.equal(result.ok, true);
  assert.equal(registry.data.get("acme.ready").record.state, "ready");
  assert.deepEqual(
    plain(
      registry.data.get("acme.ready").record.history.map(function (entry) {
        return entry.state;
      })
    ),
    ["discovered", "validating", "installed", "starting", "ready", "disabled", "starting", "ready"]
  );
});

test("kegagalan start menyimpan record failed tanpa menandai aktif", async function () {
  const AM = boot();
  const module = moduleOf(AM, "acme.gagal");
  const registry = fakeRegistry([module]);
  const manager = managerOf(AM, registry, { fail: true });

  const result = await manager.start("acme.gagal");
  assert.equal(result.ok, false);
  assert.equal(result.code, "start-failed");
  assert.match(result.reason, /gagal uji/);
  assert.equal(manager.isActive("acme.gagal"), false);
  assert.equal(registry.data.get("acme.gagal").record.state, "failed");
  assert.equal(registry.data.get("acme.gagal").record.error, "gagal uji");
});

test("recover mengubah ready dan starting menjadi disabled", async function () {
  const AM = boot();
  const registry = fakeRegistry([
    moduleOf(AM, "acme.ready", { state: "ready" }),
    moduleOf(AM, "acme.starting", { state: "starting" }),
    moduleOf(AM, "acme.installed")
  ]);
  const manager = managerOf(AM, registry);

  const result = await manager.recover();
  assert.equal(result.ok, true);
  assert.deepEqual(plain(result.fixed).sort(), ["acme.ready", "acme.starting"]);
  assert.equal(registry.data.get("acme.ready").record.state, "disabled");
  assert.equal(registry.data.get("acme.starting").record.state, "disabled");
  assert.equal(registry.data.get("acme.installed").record.state, "installed");
});

test("autoStart hanya menjalankan modul yang dipilih dan menghormati batas", async function () {
  const AM = boot();
  const registry = fakeRegistry([
    moduleOf(AM, "acme.auto-a", { autoStart: true }),
    moduleOf(AM, "acme.auto-b", { autoStart: true, state: "permission-pending" }),
    moduleOf(AM, "acme.auto-c", { autoStart: true, state: "disabled" }),
    moduleOf(AM, "acme.manual")
  ]);
  const manager = managerOf(AM, registry, null, { maxActive: 1 });

  const result = await manager.autoStart();
  assert.equal(result.ok, true);
  assert.deepEqual(plain(result.started), ["acme.auto-a"]);
  assert.deepEqual(plain(result.skipped), [
    { id: "acme.auto-b", reason: "permission" },
    { id: "acme.auto-c", reason: "limit" }
  ]);
  assert.equal(manager.isActive("acme.auto-a"), true);
  assert.equal(manager.isActive("acme.manual"), false);
  assert.equal(registry.data.get("acme.auto-b").record.state, "permission-pending");
});

test("autoStart melewati modul yang sedang updating", async function () {
  const AM = boot();
  const registry = fakeRegistry([
    moduleOf(AM, "acme.updating", { autoStart: true, state: "updating" })
  ]);
  const manager = managerOf(AM, registry);

  const result = await manager.autoStart();
  assert.equal(result.ok, true);
  assert.deepEqual(plain(result.started), []);
  assert.deepEqual(plain(result.skipped), [{ id: "acme.updating", reason: "state" }]);
  assert.equal(registry.data.get("acme.updating").record.state, "updating");
});

test("setAutoStart meneruskan preferensi ke registry", async function () {
  const AM = boot();
  const registry = fakeRegistry([moduleOf(AM, "acme.pref")]);
  const manager = managerOf(AM, registry);

  const on = await manager.setAutoStart("acme.pref", true);
  assert.equal(on.ok, true);
  assert.equal(registry.data.get("acme.pref").autoStart, true);

  const off = await manager.setAutoStart("acme.pref", false);
  assert.equal(off.ok, true);
  assert.equal(registry.data.get("acme.pref").autoStart, false);
});

test("watchdog menghentikan runtime dan menyimpan failed setelah kesalahan berulang", async function () {
  const AM = boot();
  const module = moduleOf(AM, "acme.runtime");
  const registry = fakeRegistry([module]);
  const toasts = [];
  const manager = managerOf(AM, registry, null, {
    watchdogThreshold: 2,
    notify: function (message, options) {
      toasts.push({ message: message, options: options });
    }
  });

  const started = await manager.start("acme.runtime");
  assert.equal(started.ok, true);

  const first = manager.reportError("acme.runtime", {
    code: "boom",
    message: "kesalahan pertama"
  });
  assert.equal(first.tripped, false);
  assert.equal(manager.isActive("acme.runtime"), true);

  const second = manager.reportError("acme.runtime", {
    code: "boom",
    message: "kesalahan kedua"
  });
  assert.equal(second.tripped, true);
  assert.equal(manager.isActive("acme.runtime"), false);
  assert.equal(manager.reportError("acme.runtime", { message: "x" }).code, "not-found");

  await new Promise(function (resolve) {
    setImmediate(resolve);
  });
  const saved = registry.data.get("acme.runtime").record;
  assert.equal(saved.state, "failed");
  assert.match(saved.error, /2 kesalahan runtime/);
  assert.match(saved.error, /kesalahan kedua/);
  assert.equal(saved.history[saved.history.length - 1].note, "watchdog");
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0].options.type, "error");
});

test("checkHealth menghentikan runtime setelah kegagalan berurutan", async function () {
  const AM = boot();
  const module = moduleOf(AM, "acme.sehat");
  const registry = fakeRegistry([module]);
  const timers = fakeTimers();
  const toasts = [];
  const manager = managerOf(AM, registry, {
    health: function () {
      return { ok: false, code: "health-timeout", message: "sandbox beku" };
    }
  }, {
    timers: timers,
    healthIntervalMs: 1000,
    healthTimeoutMs: 100,
    healthFailureLimit: 2,
    notify: function (message, options) {
      toasts.push({ message: message, options: options });
    }
  });

  const started = await manager.start("acme.sehat");
  assert.equal(started.ok, true);
  assert.equal(timers.scheduled.length, 1);
  assert.equal(timers.scheduled[0].delay, 1000);

  timers.scheduled.shift().callback();
  await flush();
  assert.equal(manager.isActive("acme.sehat"), true);
  assert.equal(registry.data.get("acme.sehat").record.state, "ready");

  timers.scheduled.shift().callback();
  await flush();
  assert.equal(manager.isActive("acme.sehat"), false);
  const saved = registry.data.get("acme.sehat").record;
  assert.equal(saved.state, "failed");
  assert.match(saved.error, /2 pemeriksaan kesehatan/);
  assert.match(saved.error, /sandbox beku/);
  assert.equal(saved.history[saved.history.length - 1].note, "health");
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0].options.type, "error");
});

test("checkHealth dilewati saat tab tersembunyi dan bisa dinonaktifkan", async function () {
  const AM = boot();
  const registry = fakeRegistry([moduleOf(AM, "acme.tersembunyi")]);
  const timers = fakeTimers();
  const manager = managerOf(AM, registry, {
    health: function () {
      return { ok: false, message: "tidak diharapkan" };
    }
  }, {
    timers: timers,
    healthIntervalMs: 1000,
    isHidden: function () {
      return true;
    }
  });

  await manager.start("acme.tersembunyi");
  const result = await manager.checkHealth();
  assert.equal(result.skipped, "hidden");
  assert.equal(result.checked, 0);
  assert.equal(manager.isActive("acme.tersembunyi"), true);
  assert.equal(registry.data.get("acme.tersembunyi").record.state, "ready");
  await manager.destroy();

  const idleTimers = fakeTimers();
  const idle = managerOf(AM, fakeRegistry([moduleOf(AM, "acme.mati")]), null, {
    timers: idleTimers,
    healthIntervalMs: 0
  });
  await idle.start("acme.mati");
  assert.equal(idleTimers.scheduled.length, 0);
  await idle.destroy();
});

test("manager tanpa dependency wajib mengembalikan null", function () {
  const AM = boot();
  assert.equal(AM.ModuleRuntimeManager.create({}), null);
});

test("stop tanpa runtime merapikan record ready", async function () {
  const AM = boot();
  const module = moduleOf(AM, "acme.stale", { state: "ready" });
  const registry = fakeRegistry([module]);
  const manager = managerOf(AM, registry);

  const result = await manager.stop("acme.stale");
  assert.equal(result.ok, true);
  assert.equal(registry.data.get("acme.stale").record.state, "disabled");
  assert.deepEqual(plain(result.record.history.slice(-1)), [
    { state: "disabled", at: result.record.updatedAt, note: "tanpa runtime" }
  ]);
});
