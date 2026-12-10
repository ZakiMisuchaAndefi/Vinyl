// SPDX-License-Identifier: GPL-3.0-or-later
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const SOURCES = [
  "js/module-permissions.js",
  "js/module-rpc.js",
  "js/module-host.js"
].map(function (file) {
  return {
    file: file,
    source: fs.readFileSync(path.join(ROOT, file), "utf8")
  };
});

function boot() {
  const window = {};
  const sandbox = { window, console };
  vm.createContext(sandbox);
  SOURCES.forEach(function (entry) {
    vm.runInContext(entry.source, sandbox, { filename: entry.file });
  });
  return window.AM;
}

function manifest() {
  return {
    id: "acme.test",
    permissions: [
      { name: "library.read", reason: "Cari lagu." },
      { name: "player.read", reason: "Baca status." },
      { name: "network", scopes: ["api.example.com"], reason: "Ambil metadata." }
    ]
  };
}

function grants(extra) {
  return {
    moduleId: "acme.test",
    permissions: Object.assign({}, extra || {})
  };
}

function fakeWindow() {
  const listeners = [];
  return {
    listeners: listeners,
    addEventListener: function (type, handler) {
      if (type === "message") listeners.push(handler);
    },
    removeEventListener: function (type, handler) {
      if (type !== "message") return;
      const index = listeners.indexOf(handler);
      if (index >= 0) listeners.splice(index, 1);
    },
    dispatch: function (event) {
      return listeners.slice().map(function (handler) {
        return handler(event);
      });
    }
  };
}

function fakeTarget() {
  const posts = [];
  return {
    posts: posts,
    postMessage: function (payload, origin) {
      posts.push({ payload: payload, origin: origin });
    }
  };
}

function fakeTimers() {
  const scheduled = [];
  const cleared = [];
  return {
    scheduled: scheduled,
    cleared: cleared,
    setTimeout: function (callback, delay) {
      scheduled.push({ callback: callback, delay: delay });
      return scheduled.length;
    },
    clearTimeout: function (id) {
      cleared.push(id);
    }
  };
}

function makeHost(overrides) {
  const AM = boot();
  const target = fakeTarget();
  const hostWindow = fakeWindow();
  const options = Object.assign(
    {
      frame: target,
      window: hostWindow,
      manifest: manifest(),
      grants: grants(),
      token: "token-uji",
      listen: false,
      handlers: {}
    },
    overrides || {}
  );
  const host = AM.ModuleHost.create(options);
  return {
    AM: AM,
    host: host,
    target: target,
    hostWindow: hostWindow,
    options: options
  };
}

function request(overrides) {
  return Object.assign(
    {
      version: 1,
      type: "request",
      id: "req-1",
      method: "ping",
      params: {},
      token: "token-uji"
    },
    overrides || {}
  );
}

function eventFor(target, data, origin) {
  return { source: target, data: data, origin: origin === undefined ? "null" : origin };
}

function lastPayload(target) {
  return target.posts[target.posts.length - 1].payload;
}

test("create menolak opsi yang tidak lengkap", function () {
  const AM = boot();
  const target = fakeTarget();
  const hostWindow = fakeWindow();
  assert.equal(AM.ModuleHost.create(), null);
  assert.equal(
    AM.ModuleHost.create({ frame: target, window: hostWindow, token: "x" }),
    null
  );
  assert.equal(
    AM.ModuleHost.create({ manifest: manifest(), window: hostWindow, token: "x" }),
    null
  );
  assert.equal(
    AM.ModuleHost.create({ manifest: manifest(), frame: target, token: "x" }),
    null
  );
  assert.equal(
    AM.ModuleHost.create({ manifest: manifest(), frame: target, window: hostWindow }),
    null
  );
  assert.equal(
    AM.ModuleHost.create({
      manifest: manifest(),
      frame: target,
      window: hostWindow,
      token: "x".repeat(129)
    }),
    null
  );
});

test("frame boleh berupa elemen dengan contentWindow", function () {
  const AM = boot();
  const target = fakeTarget();
  const host = AM.ModuleHost.create({
    manifest: manifest(),
    frame: { contentWindow: target },
    window: fakeWindow(),
    token: "x",
    listen: false
  });
  assert.ok(host);
  return host.handleEvent(eventFor(target, request({ token: "x" }))).then(function (outcome) {
    assert.equal(outcome.ok, true);
    assert.equal(lastPayload(target).result.pong, true);
  });
});

test("ping bawaan menjawab tanpa handler", async function () {
  const { host, target } = makeHost({ now: function () { return 1234; } });
  const outcome = await host.handleEvent(eventFor(target, request()));
  assert.deepEqual(JSON.parse(JSON.stringify(outcome)), {
    handled: true,
    ok: true,
    code: "ok",
    id: "req-1",
    method: "ping",
    permission: null
  });
  assert.equal(target.posts.length, 1);
  assert.equal(target.posts[0].origin, "*");
  assert.deepEqual(JSON.parse(JSON.stringify(lastPayload(target))), {
    version: 1,
    type: "response",
    id: "req-1",
    ok: true,
    result: { pong: true, at: 1234, moduleId: "acme.test" }
  });
});

test("pesan dari sumber asing diabaikan tanpa respons", async function () {
  const { host, target } = makeHost();
  const outcome = await host.handleEvent(eventFor({}, request()));
  assert.equal(outcome.handled, false);
  assert.equal(outcome.code, "foreign-source");
  assert.equal(target.posts.length, 0);

  const badEvent = await host.handleEvent(null);
  assert.equal(badEvent.code, "foreign-source");
});

test("token salah diabaikan tanpa respons", async function () {
  const { host, target } = makeHost();
  const outcome = await host.handleEvent(
    eventFor(target, request({ token: "token-palsu" }))
  );
  assert.equal(outcome.handled, false);
  assert.equal(outcome.code, "invalid-token");
  assert.equal(target.posts.length, 0);
});

test("origin diperiksa bila dikonfigurasi", async function () {
  const { host, target } = makeHost({ origin: "https://sandbox.example" });
  const denied = await host.handleEvent(
    eventFor(target, request(), "https://evil.example")
  );
  assert.equal(denied.handled, false);
  assert.equal(denied.code, "foreign-origin");
  assert.equal(target.posts.length, 0);

  const allowed = await host.handleEvent(
    eventFor(target, request(), "https://sandbox.example")
  );
  assert.equal(allowed.ok, true);
  assert.equal(target.posts.length, 1);
});

test("permintaan tidak valid mendapat respons error", async function () {
  const { host, target } = makeHost();
  const outcome = await host.handleEvent(
    eventFor(target, request({ method: "admin.exec" }))
  );
  assert.equal(outcome.handled, true);
  assert.equal(outcome.code, "unknown-method");
  assert.equal(lastPayload(target).error.code, "unknown-method");

  const version = await host.handleEvent(
    eventFor(target, request({ id: "req-2", version: 99 }))
  );
  assert.equal(version.code, "unsupported-version");
  assert.equal(lastPayload(target).error.code, "unsupported-version");

  const params = await host.handleEvent(
    eventFor(target, request({ id: "req-3", params: "x" }))
  );
  assert.equal(params.code, "invalid-params");
  assert.equal(lastPayload(target).error.code, "invalid-params");
});

test("pesan handshake non-request diabaikan tanpa respons", async function () {
  const { host, target } = makeHost();
  const outcome = await host.handleEvent(
    eventFor(target, { version: 1, type: "vinyl-sandbox-ready" })
  );
  assert.equal(outcome.handled, false);
  assert.equal(outcome.code, "invalid-message");
  assert.equal(target.posts.length, 0);

  const ready = await host.handleEvent(
    eventFor(target, { version: 1, type: "vinyl-module-ready", token: "token-uji" })
  );
  assert.equal(ready.handled, false);
  assert.equal(target.posts.length, 0);
});

test("id kosong tidak menghasilkan respons", async function () {
  const { host, target } = makeHost();
  const outcome = await host.handleEvent(
    eventFor(target, request({ id: "" }))
  );
  assert.equal(outcome.handled, true);
  assert.equal(outcome.code, "invalid-message");
  assert.equal(target.posts.length, 0);
});

test("permission yang belum disetujui menolak handler", async function () {
  const calls = [];
  const { host, target } = makeHost({
    handlers: {
      "library.search": function (params) {
        calls.push(params);
        return { items: [] };
      }
    }
  });
  const outcome = await host.handleEvent(
    eventFor(target, request({ method: "library.search" }))
  );
  assert.equal(outcome.ok, false);
  assert.equal(outcome.code, "permission-denied");
  assert.equal(outcome.permission, "library.read");
  assert.equal(lastPayload(target).error.code, "permission-denied");
  assert.match(lastPayload(target).error.message, /library\.read/);
  assert.deepEqual(calls, []);
});

test("handler dipanggil setelah permission disetujui", async function () {
  const calls = [];
  const { host, target } = makeHost({
    grants: grants({ "library.read": { scopes: [] } }),
    now: function () { return 42; },
    handlers: {
      "library.search": function (params, context) {
        calls.push({ params: params, context: context });
        return { items: ["a"] };
      }
    }
  });
  const outcome = await host.handleEvent(
    eventFor(target, request({ method: "library.search", params: { q: "daft punk" } }))
  );
  assert.equal(outcome.ok, true);
  assert.equal(outcome.permission, "library.read");
  assert.deepEqual(calls[0].params, { q: "daft punk" });
  assert.equal(calls[0].context.method, "library.search");
  assert.equal(calls[0].context.permission, "library.read");
  assert.equal(calls[0].context.scope, null);
  assert.equal(calls[0].context.now(), 42);
  assert.deepEqual(JSON.parse(JSON.stringify(lastPayload(target))), {
    version: 1,
    type: "response",
    id: "req-1",
    ok: true,
    result: { items: ["a"] }
  });
});

test("handler yang hilang menghasilkan handler-missing", async function () {
  const { host, target } = makeHost({
    grants: grants({ "player.read": { scopes: [] } })
  });
  const outcome = await host.handleEvent(
    eventFor(target, request({ id: "req-2", method: "player.getState" }))
  );
  assert.equal(outcome.code, "handler-missing");
  assert.equal(lastPayload(target).error.code, "handler-missing");
});

test("handler yang melempar atau reject menjadi handler-error", async function () {
  const { host, target } = makeHost({
    grants: grants({ "library.read": { scopes: [] } }),
    handlers: {
      "library.search": function () {
        throw new Error("sinkron");
      }
    }
  });
  const sync = await host.handleEvent(
    eventFor(target, request({ method: "library.search" }))
  );
  assert.equal(sync.code, "handler-error");
  assert.equal(lastPayload(target).error.message, "sinkron");

  const asyncHost = makeHost({
    grants: grants({ "library.read": { scopes: [] } }),
    handlers: {
      "library.search": function () {
        return Promise.reject(new Error("asinkron"));
      }
    }
  });
  const asyncOutcome = await asyncHost.host.handleEvent(
    eventFor(asyncHost.target, request({ method: "library.search" }))
  );
  assert.equal(asyncOutcome.code, "handler-error");
  assert.equal(lastPayload(asyncHost.target).error.message, "asinkron");
});

test("handler yang menggantung kena timeout dan pending dibersihkan", async function () {
  const timers = fakeTimers();
  const { host, target } = makeHost({
    timers: timers,
    timeoutMs: 250,
    grants: grants({ "library.read": { scopes: [] } }),
    handlers: {
      "library.search": function () {
        return new Promise(function () {});
      }
    }
  });
  const pending = host.handleEvent(
    eventFor(target, request({ method: "library.search" }))
  );
  assert.equal(host.pendingCount(), 1);
  assert.equal(timers.scheduled.length, 1);
  assert.equal(timers.scheduled[0].delay, 250);

  timers.scheduled[0].callback();
  const outcome = await pending;
  assert.equal(outcome.code, "handler-timeout");
  assert.equal(lastPayload(target).error.code, "handler-timeout");
  assert.match(lastPayload(target).error.message, /250 ms/);
  assert.equal(host.pendingCount(), 0);
  assert.deepEqual(timers.cleared, [1]);
});

test("timeout dibersihkan saat handler selesai lebih dulu", async function () {
  const timers = fakeTimers();
  const { host, target } = makeHost({
    timers: timers,
    grants: grants({ "library.read": { scopes: [] } }),
    handlers: {
      "library.search": function () {
        return { items: [] };
      }
    }
  });
  const outcome = await host.handleEvent(
    eventFor(target, request({ method: "library.search" }))
  );
  assert.equal(outcome.ok, true);
  assert.equal(host.pendingCount(), 0);
  assert.deepEqual(timers.cleared, [1]);
});

test("network memakai domain dari URL dan menolak domain asing", async function () {
  const seen = [];
  const permitted = makeHost({
    grants: grants({ network: { scopes: ["api.example.com"] } }),
    handlers: {
      "network.fetch": function (params, context) {
        seen.push(context.scope);
        return { ok: true };
      }
    }
  });
  const allowed = await permitted.host.handleEvent(
    eventFor(
      permitted.target,
      request({
        id: "net-1",
        method: "network.fetch",
        params: { url: "https://api.example.com/v1/search" }
      })
    )
  );
  assert.equal(allowed.ok, true);
  assert.deepEqual(seen, ["api.example.com"]);
  assert.equal(lastPayload(permitted.target).error, undefined);

  const denied = await permitted.host.handleEvent(
    eventFor(
      permitted.target,
      request({
        id: "net-2",
        method: "network.fetch",
        params: { url: "https://evil.example/v1" }
      })
    )
  );
  assert.equal(denied.code, "permission-denied");
  assert.equal(lastPayload(permitted.target).error.code, "permission-denied");

  const noScope = await permitted.host.handleEvent(
    eventFor(
      permitted.target,
      request({ id: "net-3", method: "network.fetch", params: {} })
    )
  );
  assert.equal(noScope.code, "permission-denied");

  const spoofed = await permitted.host.handleEvent(
    eventFor(
      permitted.target,
      request({
        id: "net-4",
        method: "network.fetch",
        params: {
          url: "https://evil.example/v1",
          scope: "api.example.com"
        }
      })
    )
  );
  assert.equal(spoofed.code, "permission-denied");
  assert.equal(lastPayload(permitted.target).error.code, "permission-denied");
});

test("hasil yang terlalu besar atau tidak bisa diserialisasi menjadi error", async function () {
  const big = makeHost({
    grants: grants({ "library.read": { scopes: [] } }),
    handlers: {
      "library.search": function () {
        return "x".repeat(70 * 1024);
      }
    }
  });
  const bigOutcome = await big.host.handleEvent(
    eventFor(big.target, request({ method: "library.search" }))
  );
  assert.equal(bigOutcome.code, "response-too-large");
  assert.equal(lastPayload(big.target).error.code, "response-too-large");

  const broken = makeHost({
    grants: grants({ "library.read": { scopes: [] } }),
    handlers: {
      "library.search": function () {
        return { big: 1n };
      }
    }
  });
  const brokenOutcome = await broken.host.handleEvent(
    eventFor(broken.target, request({ method: "library.search" }))
  );
  assert.equal(brokenOutcome.code, "invalid-result");
  assert.equal(lastPayload(broken.target).error.code, "invalid-result");
});

test("hasil undefined menjadi null dan respons tetap sah", async function () {
  const { host, target } = makeHost({
    grants: grants({ "library.read": { scopes: [] } }),
    handlers: {
      "library.search": function () {
        return undefined;
      }
    }
  });
  const outcome = await host.handleEvent(
    eventFor(target, request({ method: "library.search" }))
  );
  assert.equal(outcome.ok, true);
  assert.equal(lastPayload(target).result, null);
});

test("batas pending menolak permintaan tambahan", async function () {
  const timers = fakeTimers();
  const { AM, host, target } = makeHost({
    timers: timers,
    grants: grants({ "library.read": { scopes: [] } }),
    handlers: {
      "library.search": function () {
        return new Promise(function () {});
      }
    }
  });
  const pending = [];
  for (let index = 0; index < AM.ModuleHost.MAX_PENDING; index += 1) {
    pending.push(
      host.handleEvent(
        eventFor(
          target,
          request({ id: "busy-" + index, method: "library.search" })
        )
      )
    );
  }
  assert.equal(host.pendingCount(), AM.ModuleHost.MAX_PENDING);

  const busy = await host.handleEvent(
    eventFor(target, request({ id: "busy-last", method: "library.search" }))
  );
  assert.equal(busy.code, "busy");
  assert.equal(lastPayload(target).error.code, "busy");
  assert.equal(timers.scheduled.length, AM.ModuleHost.MAX_PENDING);

  host.destroy();
  await Promise.all(pending);
});

test("listener dipasang dan dilepas saat destroy", async function () {
  const { host, hostWindow, target } = makeHost({ listen: true });
  assert.equal(host.listening, true);
  assert.equal(hostWindow.listeners.length, 1);

  const results = hostWindow.dispatch(eventFor(target, request()));
  assert.equal(results.length, 1);
  await Promise.all(results);
  assert.equal(target.posts.length, 1);

  host.destroy();
  assert.equal(host.listening, false);
  assert.equal(hostWindow.listeners.length, 0);
  assert.equal(host.pendingCount(), 0);

  const after = await host.handleEvent(eventFor(target, request({ id: "req-9" })));
  assert.equal(after.code, "destroyed");
  assert.equal(target.posts.length, 1);

  host.destroy();
});

test("destroy menyelesaikan handler yang menggantung tanpa respons", async function () {
  const timers = fakeTimers();
  const { host, target } = makeHost({
    timers: timers,
    grants: grants({ "library.read": { scopes: [] } }),
    handlers: {
      "library.search": function () {
        return new Promise(function () {});
      }
    }
  });
  const pending = host.handleEvent(
    eventFor(target, request({ method: "library.search" }))
  );
  assert.equal(host.pendingCount(), 1);

  host.destroy();
  const outcome = await pending;
  assert.equal(outcome.code, "destroyed");
  assert.equal(host.pendingCount(), 0);
  assert.equal(target.posts.length, 0);
});
