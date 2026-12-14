// SPDX-License-Identifier: GPL-3.0-or-later
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const SOURCES = ["js/module-lifecycle.js", "js/module-runtime.js"].map(function (file) {
  return {
    file: file,
    source: fs.readFileSync(path.join(ROOT, file), "utf8")
  };
});

function boot() {
  const window = {};
  const sandbox = { window: window, console: console, setTimeout: setTimeout, clearTimeout: clearTimeout };
  vm.createContext(sandbox);
  SOURCES.forEach(function (entry) {
    vm.runInContext(entry.source, sandbox, { filename: entry.file });
  });
  return window.AM;
}

function manifest() {
  return {
    id: "acme.runtime",
    name: "Runtime Uji",
    version: "1.0.0",
    apiVersion: "^1.0.0"
  };
}

function installedRecord(AM, state, note) {
  let record = AM.ModuleLifecycle.create("acme.runtime", { at: 100 });
  record = AM.ModuleLifecycle.transition(record, "validating", { at: 110 }).record;
  record = AM.ModuleLifecycle.transition(record, "installed", { at: 120 }).record;
  if (state && state !== "installed") {
    record = AM.ModuleLifecycle.transition(record, state, {
      at: 130,
      error: state === "failed" ? "gagal sebelumnya" : "",
      note: note || ""
    }).record;
  }
  return record;
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise(function (res, rej) {
    resolve = res;
    reject = rej;
  });
  return { promise: promise, resolve: resolve, reject: reject };
}

function fakeLoader(options) {
  const ready = deferred();
  const target = { postMessage: function () {} };
  const destroyCalls = [];
  const loader = {
    options: options,
    token: "token-runtime",
    iframe: { contentWindow: target },
    target: target,
    host: {
      handleEvent: null
    },
    ready: ready.promise,
    resolveReady: function (value) {
      ready.resolve(value || { host: loader.host, iframe: loader.iframe });
    },
    rejectReady: function (error) {
      ready.reject(error);
    },
    destroy: function () {
      destroyCalls.push(true);
      const error = new Error("Loader dihentikan.");
      error.code = "destroyed";
      ready.reject(error);
    },
    destroyCalls: destroyCalls
  };
  return loader;
}

function fakeBridge() {
  return {
    handlers: { ping: function () {} },
    destroyed: false,
    destroy: function () {
      this.destroyed = true;
    }
  };
}

function setup(overrides) {
  const AM = boot();
  const changes = [];
  const pingCalls = [];
  const loader = fakeLoader(null);
  const bridge = fakeBridge();
  loader.host.handleEvent = function (event) {
    pingCalls.push(event);
    return Promise.resolve({ handled: true, ok: true, code: "ok" });
  };
  const options = Object.assign(
    {
      manifest: manifest(),
      record: installedRecord(AM),
      source: "export default 1;",
      window: { localStorage: null },
      document: {},
      onChange: function (record) {
        changes.push(record.state);
      },
      bridgeFactory: function () {
        return bridge;
      },
      loaderFactory: function (loaderOptions) {
        loader.options = loaderOptions;
        return loader;
      }
    },
    overrides || {}
  );
  if (options.useRealLoader) delete options.loaderFactory;
  if (options.useRealBridge) delete options.bridgeFactory;
  const runtime = AM.ModuleRuntime.create(options);
  return {
    AM: AM,
    runtime: runtime,
    loader: loader,
    bridge: bridge,
    changes: changes,
    pingCalls: pingCalls,
    options: options
  };
}

test("create menolak opsi dan state yang tidak bisa dijalankan", function () {
  const AM = boot();
  assert.equal(AM.ModuleRuntime.create(), null);
  assert.equal(
    AM.ModuleRuntime.create({
      manifest: manifest(),
      record: installedRecord(AM),
      source: "",
      bridgeFactory: function () {},
      loaderFactory: function () {}
    }),
    null
  );

  // Tanpa factory, modul loader/bridge tidak dimuat di vm ini.
  assert.equal(
    AM.ModuleRuntime.create({
      manifest: manifest(),
      record: installedRecord(AM),
      source: "x"
    }),
    null
  );

  const readyRecord = (function () {
    let record = installedRecord(AM);
    record = AM.ModuleLifecycle.transition(record, "starting").record;
    record = AM.ModuleLifecycle.transition(record, "ready").record;
    return record;
  })();
  assert.equal(
    AM.ModuleRuntime.create({
      manifest: manifest(),
      record: readyRecord,
      source: "x",
      bridgeFactory: function () {},
      loaderFactory: function () {}
    }),
    null
  );

  assert.equal(
    AM.ModuleRuntime.create({
      manifest: manifest(),
      record: installedRecord(AM, "installed"),
      source: "x",
      bridgeFactory: function () {},
      loaderFactory: function () {}
    }) === null,
    false
  );

  const mismatch = AM.ModuleLifecycle.create("lain.modul");
  assert.equal(
    AM.ModuleRuntime.create({
      manifest: manifest(),
      record: mismatch,
      source: "x",
      bridgeFactory: function () {},
      loaderFactory: function () {}
    }),
    null
  );
});

test("start berhasil: starting -> ping -> ready", async function () {
  const context = setup();
  const { runtime, loader, bridge, changes, pingCalls } = context;
  assert.ok(runtime);
  assert.equal(runtime.phase, "idle");

  const startPromise = runtime.start();
  assert.equal(runtime.phase, "starting");
  assert.deepEqual(changes, ["starting"]);
  assert.equal(loader.options.manifest.id, "acme.runtime");
  assert.equal(loader.options.source, "export default 1;");
  assert.equal(loader.options.handlers, bridge.handlers);
  assert.equal(loader.options.window, context.options.window);

  loader.resolveReady();
  const result = await startPromise;
  assert.equal(result.ok, true);
  assert.equal(result.code, "ok");
  assert.equal(result.record.state, "ready");
  assert.equal(runtime.phase, "ready");
  assert.equal(runtime.record.state, "ready");
  assert.deepEqual(changes, ["starting", "ready"]);
  assert.equal(pingCalls.length, 1);
  assert.equal(pingCalls[0].source, loader.target);
  assert.equal(pingCalls[0].data.method, "ping");
  assert.equal(pingCalls[0].data.token, "token-runtime");
  assert.equal(pingCalls[0].data.type, "request");
  assert.equal(loader.destroyCalls.length, 0);
  assert.equal(bridge.destroyed, false);
  runtime.stop();
  assert.equal(loader.destroyCalls.length, 1);
  assert.equal(bridge.destroyed, true);
});

test("start dari state disabled dan failed diizinkan", async function () {
  const AM = boot();
  for (const state of ["disabled", "failed"]) {
    const loader = fakeLoader(null);
    loader.host.handleEvent = function () {
      return Promise.resolve({ handled: true, ok: true, code: "ok" });
    };
    const runtime = AM.ModuleRuntime.create({
      manifest: manifest(),
      record: installedRecord(AM, state),
      source: "x",
      bridgeFactory: fakeBridge,
      loaderFactory: function () {
        return loader;
      }
    });
    assert.ok(runtime, "state " + state);
    const promise = runtime.start();
    loader.resolveReady();
    const result = await promise;
    assert.equal(result.ok, true, "state " + state);
    assert.equal(result.record.state, "ready", "state " + state);
  }
});

test("loader gagal menandai record failed dan membersihkan sumber daya", async function () {
  const { runtime, loader, bridge, changes } = setup();
  const promise = runtime.start();
  loader.rejectReady(Object.assign(new Error("kode modul rusak"), { code: "module-failed" }));
  const result = await promise;
  assert.equal(result.ok, false);
  assert.equal(result.code, "module-failed");
  assert.equal(result.record.state, "failed");
  assert.equal(result.record.error, "kode modul rusak");
  assert.equal(runtime.phase, "failed");
  assert.equal(loader.destroyCalls.length, 1);
  assert.equal(bridge.destroyed, true);
  assert.deepEqual(changes, ["starting", "failed"]);
});

test("ping yang gagal menggagalkan modul", async function () {
  const { runtime, loader, bridge, pingCalls, changes } = setup();
  loader.host.handleEvent = function (event) {
    pingCalls.push(event);
    return Promise.resolve({ handled: true, ok: false, code: "busy" });
  };
  const promise = runtime.start();
  loader.resolveReady();
  const result = await promise;
  assert.equal(result.ok, false);
  assert.equal(result.code, "ping-failed");
  assert.equal(result.record.state, "failed");
  assert.equal(bridge.destroyed, true);
  assert.deepEqual(changes, ["starting", "failed"]);
});

test("ping yang melempar error juga menggagalkan modul", async function () {
  const { runtime, loader } = setup();
  loader.host.handleEvent = function () {
    return Promise.reject(new Error("kanal putus"));
  };
  const promise = runtime.start();
  loader.resolveReady();
  const result = await promise;
  assert.equal(result.ok, false);
  assert.equal(result.code, "ping-failed");
  assert.equal(result.record.state, "failed");
});

test("bridge yang gagal dibuat menggagalkan start tanpa loader", async function () {
  const { AM, options } = setup();
  let loaderCalled = false;
  const runtime = AM.ModuleRuntime.create(
    Object.assign({}, options, {
      bridgeFactory: function () {
        return null;
      },
      loaderFactory: function () {
        loaderCalled = true;
        return fakeLoader(null);
      }
    })
  );
  const result = await runtime.start();
  assert.equal(result.ok, false);
  assert.equal(result.code, "unavailable");
  assert.equal(result.record.state, "failed");
  assert.equal(loaderCalled, false);
});

test("loader yang gagal dibuat membersihkan bridge", async function () {
  const { AM, bridge, options } = setup();
  const runtime = AM.ModuleRuntime.create(
    Object.assign({}, options, {
      loaderFactory: function () {
        return null;
      }
    })
  );
  const result = await runtime.start();
  assert.equal(result.ok, false);
  assert.equal(result.code, "unavailable");
  assert.equal(result.record.state, "failed");
  assert.equal(bridge.destroyed, true);
});

test("stop saat ready menjadi disabled dan idempoten", async function () {
  const { runtime, loader, changes } = setup();
  const promise = runtime.start();
  loader.resolveReady();
  await promise;

  const result = runtime.stop();
  assert.equal(result.ok, true);
  assert.equal(result.record.state, "disabled");
  assert.equal(runtime.phase, "stopped");
  assert.deepEqual(changes, ["starting", "ready", "disabled"]);

  const again = runtime.stop();
  assert.equal(again.ok, false);
  assert.equal(again.code, "stopped");
});

test("stop saat starting membatalkan start tanpa menimpa disabled", async function () {
  const { runtime, loader, changes } = setup();
  const promise = runtime.start();
  assert.equal(runtime.phase, "starting");

  const stopped = runtime.stop();
  assert.equal(stopped.ok, true);
  assert.equal(stopped.record.state, "disabled");

  const result = await promise;
  assert.equal(result.ok, false);
  assert.equal(result.code, "stopped");
  assert.equal(result.record.state, "disabled");
  assert.equal(runtime.phase, "stopped");
  assert.deepEqual(changes, ["starting", "disabled"]);
  runtime.stop();
  assert.deepEqual(changes, ["starting", "disabled"]);
});

test("start kedua kali ditolak", async function () {
  const { runtime, loader } = setup();
  const promise = runtime.start();
  loader.resolveReady();
  await promise;
  const second = await runtime.start();
  assert.equal(second.ok, false);
  assert.equal(second.code, "invalid-state");
  assert.equal(second.record.state, "ready");
  runtime.stop();
});

test("health meneruskan ping loader hanya saat runtime siap", async function () {
  const { runtime, loader } = setup();
  const early = await runtime.health(500);
  assert.equal(early.ok, false);

  let received = 0;
  loader.ping = function (timeoutMs) {
    received = timeoutMs;
    return Promise.resolve({ ok: true, code: "ok" });
  };
  const promise = runtime.start();
  loader.resolveReady();
  await promise;

  const healthy = await runtime.health(750);
  assert.equal(healthy.ok, true);
  assert.equal(received, 750);

  loader.ping = function () {
    throw new Error("kanal putus");
  };
  const failed = await runtime.health(500);
  assert.equal(failed.ok, false);
  assert.equal(failed.code, "ping-failed");
});

test("fail menghentikan runtime aktif, menyimpan failed, dan meneruskan error loader", async function () {
  const errors = [];
  const { runtime, loader, changes } = setup({
    onRuntimeError: function (error) {
      errors.push(error);
    }
  });
  const promise = runtime.start();
  loader.resolveReady();
  await promise;

  loader.options.onRuntimeError({ code: "boom", message: "kesalahan sandbox" });
  assert.deepEqual(errors, [{ code: "boom", message: "kesalahan sandbox" }]);

  const result = runtime.fail("watchdog", "dihentikan pengawas", "watchdog");
  assert.equal(result.ok, false);
  assert.equal(result.code, "watchdog");
  assert.equal(result.record.state, "failed");
  assert.match(result.record.error, /dihentikan pengawas/);
  assert.equal(runtime.phase, "failed");
  assert.deepEqual(changes, ["starting", "ready", "failed"]);
  assert.equal(loader.destroyCalls.length, 1);

  const stopped = runtime.stop();
  assert.equal(stopped.ok, false);
  assert.equal(stopped.code, "stopped");
});

test("destroy adalah alias stop", async function () {
  const { runtime, loader } = setup();
  const promise = runtime.start();
  loader.resolveReady();
  await promise;
  const result = runtime.destroy();
  assert.equal(result.ok, true);
  assert.equal(result.record.state, "disabled");
});
