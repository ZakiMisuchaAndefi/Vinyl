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
  "js/module-host.js",
  "js/module-loader.js"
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
    id: "acme.loader",
    name: "Loader Uji",
    version: "1.0.0",
    apiVersion: "^1.0.0",
    permissions: [{ name: "library.read", reason: "Uji." }]
  };
}

function grants() {
  return {
    moduleId: "acme.loader",
    permissions: { "library.read": { scopes: [] } }
  };
}

function fakeWindow() {
  const listeners = [];
  return {
    listeners: listeners,
    crypto: undefined,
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

function fakeFrame(target) {
  const attributes = {};
  const listeners = [];
  const frame = {
    contentWindow: target,
    srcdoc: "",
    parentNode: null,
    attributes: attributes,
    listeners: listeners,
    setAttribute: function (key, value) {
      attributes[key] = String(value);
    },
    getAttribute: function (key) {
      return attributes[key];
    },
    addEventListener: function (type, handler) {
      listeners.push({ type: type, handler: handler });
    },
    removeEventListener: function (type, handler) {
      const index = listeners.findIndex(function (entry) {
        return entry.type === type && entry.handler === handler;
      });
      if (index >= 0) listeners.splice(index, 1);
    },
    dispatch: function (type) {
      return listeners
        .filter(function (entry) {
          return entry.type === type;
        })
        .map(function (entry) {
          return entry.handler({ type: type });
        });
    },
    remove: function () {
      if (frame.parentNode) frame.parentNode.removeChild(frame);
    }
  };
  return frame;
}

function fakeDocument(target) {
  const body = {
    children: [],
    appendChild: function (element) {
      if (element.parentNode) element.parentNode.removeChild(element);
      element.parentNode = body;
      body.children.push(element);
      return element;
    },
    removeChild: function (element) {
      const index = body.children.indexOf(element);
      if (index >= 0) body.children.splice(index, 1);
      if (element.parentNode === body) element.parentNode = null;
      return element;
    }
  };
  let created = null;
  return {
    body: body,
    createElement: function (tag) {
      if (tag !== "iframe") throw new Error("tag tak terduga: " + tag);
      created = fakeFrame(target);
      return created;
    },
    get created() {
      return created;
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

function setup(overrides) {
  const AM = boot();
  const target = fakeTarget();
  const doc = fakeDocument(target);
  const hostWindow = fakeWindow();
  const timers = fakeTimers();
  const options = Object.assign(
    {
      document: doc,
      window: hostWindow,
      manifest: manifest(),
      grants: grants(),
      source: "export default 1;",
      token: "token-loader",
      readyTimeoutMs: 1000,
      timers: timers,
      handlers: {}
    },
    overrides || {}
  );
  const loader = AM.ModuleLoader.create(options);
  if (loader) loader.ready.catch(function () {});
  return {
    AM: AM,
    loader: loader,
    target: target,
    doc: doc,
    hostWindow: hostWindow,
    timers: timers,
    frame: doc.created,
    options: options
  };
}

function eventFor(target, data) {
  return { source: target, data: data };
}

function lastPost(target) {
  return target.posts[target.posts.length - 1].payload;
}

test("create menolak opsi yang tidak lengkap", function () {
  const AM = boot();
  const target = fakeTarget();
  const doc = fakeDocument(target);
  const hostWindow = fakeWindow();
  assert.equal(AM.ModuleLoader.create(), null);
  assert.equal(
    AM.ModuleLoader.create({ document: doc, window: hostWindow, source: "x" }),
    null
  );
  assert.equal(
    AM.ModuleLoader.create({
      document: doc,
      window: hostWindow,
      manifest: manifest()
    }),
    null
  );
  assert.equal(
    AM.ModuleLoader.create({
      window: hostWindow,
      manifest: manifest(),
      source: "x"
    }),
    null
  );
  assert.equal(
    AM.ModuleLoader.create({
      document: doc,
      manifest: manifest(),
      source: "x"
    }),
    null
  );
  assert.equal(
    AM.ModuleLoader.create({
      document: doc,
      window: hostWindow,
      manifest: manifest(),
      source: "x".repeat(AM.ModuleLoader.MAX_SOURCE_CHARS + 1)
    }),
    null
  );
});

test("iframe memakai sandbox tanpa same-origin dan srcdoc ber-CSP ketat", function () {
  const { loader, frame, hostWindow } = setup();
  assert.ok(loader);
  assert.equal(frame.getAttribute("sandbox"), "allow-scripts");
  assert.equal(frame.getAttribute("referrerpolicy"), "no-referrer");
  assert.equal(frame.getAttribute("hidden"), "");
  assert.equal(frame.getAttribute("tabindex"), "-1");
  assert.match(frame.getAttribute("title"), /Loader Uji/);
  assert.match(frame.srcdoc, /Content-Security-Policy/);
  assert.match(frame.srcdoc, /default-src 'none'/);
  assert.match(frame.srcdoc, /script-src 'self' blob:/);
  assert.match(frame.srcdoc, /connect-src 'none'/);
  assert.match(frame.srcdoc, /src="\/js\/module-sandbox.js"/);
  assert.ok(frame.srcdoc.indexOf("allow-same-origin") < 0);
  assert.equal(hostWindow.listeners.length, 2);
  loader.destroy();
});

test("sandbox-ready mengirim boot sekali dan host mengabaikan handshake", async function () {
  const { loader, target, hostWindow, frame, options } = setup();
  const outcome = await Promise.all(
    hostWindow.dispatch(
      eventFor(target, { version: 1, type: "vinyl-sandbox-ready" })
    )
  );
  assert.equal(outcome[0].handled, false);
  assert.equal(outcome[0].code, "invalid-message");
  assert.equal(target.posts.length, 1);
  const boot = lastPost(target);
  assert.equal(boot.version, 1);
  assert.equal(boot.type, "vinyl-module-boot");
  assert.equal(boot.token, "token-loader");
  assert.equal(boot.moduleId, "acme.loader");
  assert.deepEqual(
    JSON.parse(JSON.stringify(boot.manifest)),
    {
      id: "acme.loader",
      name: "Loader Uji",
      version: "1.0.0",
      apiVersion: "^1.0.0"
    }
  );
  assert.equal(boot.source, options.source);
  assert.equal(target.posts[0].origin, "*");

  hostWindow.dispatch(
    eventFor(target, { version: 1, type: "vinyl-sandbox-ready" })
  );
  frame.dispatch("load");
  assert.equal(target.posts.length, 1);
  loader.destroy();
});

test("load event mengirim boot saat sandbox-ready tidak datang", function () {
  const { loader, target, frame } = setup();
  frame.dispatch("load");
  assert.equal(target.posts.length, 1);
  assert.equal(lastPost(target).type, "vinyl-module-boot");
  loader.destroy();
});

test("ready menyelesaikan promise dan menyimpan host", async function () {
  const { loader, target, hostWindow } = setup();
  hostWindow.dispatch(
    eventFor(target, { version: 1, type: "vinyl-sandbox-ready" })
  );
  hostWindow.dispatch(
    eventFor(target, {
      version: 1,
      type: "vinyl-module-ready",
      token: "token-loader",
      moduleId: "acme.loader"
    })
  );
  const result = await loader.ready;
  assert.equal(result.moduleId, "acme.loader");
  assert.equal(result.iframe, loader.iframe);
  assert.equal(result.host, loader.host);
  assert.equal(loader.state, "ready");
  loader.destroy();
});

test("ready dengan token atau id salah tidak menyelesaikan promise", async function () {
  const { loader, target, hostWindow } = setup();
  hostWindow.dispatch(
    eventFor(target, { version: 1, type: "vinyl-sandbox-ready" })
  );
  hostWindow.dispatch(
    eventFor(target, { version: 1, type: "vinyl-module-ready", token: "salah" })
  );
  hostWindow.dispatch(
    eventFor(target, {
      version: 1,
      type: "vinyl-module-ready",
      token: "token-loader",
      moduleId: "lain.modul"
    })
  );
  await assert.rejects(loader.ready, function (error) {
    return error.code === "invalid-boot";
  });
  assert.equal(loader.state, "failed");
});

test("pesan dari sumber lain diabaikan", async function () {
  const { loader, target, hostWindow } = setup();
  hostWindow.dispatch(
    eventFor({}, { version: 1, type: "vinyl-sandbox-ready" })
  );
  hostWindow.dispatch(
    eventFor({}, { version: 1, type: "vinyl-module-ready", token: "token-loader" })
  );
  assert.equal(target.posts.length, 0);
  assert.equal(loader.state, "starting");
  loader.destroy();
});

test("module-error menolak ready dan membersihkan iframe", async function () {
  const { loader, target, hostWindow, doc, timers } = setup();
  hostWindow.dispatch(
    eventFor(target, { version: 1, type: "vinyl-sandbox-ready" })
  );
  hostWindow.dispatch(
    eventFor(target, {
      version: 1,
      type: "vinyl-module-error",
      token: "token-loader",
      error: { code: "module-failed", message: "boom" }
    })
  );
  await assert.rejects(loader.ready, function (error) {
    return error.code === "module-failed" && error.message === "boom";
  });
  assert.equal(loader.state, "failed");
  assert.equal(doc.body.children.length, 0);
  assert.equal(hostWindow.listeners.length, 0);
  assert.deepEqual(timers.cleared, [1]);
  loader.destroy();
});

test("ready timeout menolak dan membersihkan sandbox", async function () {
  const { loader, timers, doc, hostWindow } = setup();
  assert.equal(timers.scheduled.length, 1);
  assert.equal(timers.scheduled[0].delay, 1000);
  timers.scheduled[0].callback();
  await assert.rejects(loader.ready, function (error) {
    return error.code === "ready-timeout";
  });
  assert.equal(loader.state, "failed");
  assert.equal(doc.body.children.length, 0);
  assert.equal(hostWindow.listeners.length, 0);
});

test("destroy sebelum siap menolak ready dan melepas listener", async function () {
  const { loader, hostWindow, doc, timers } = setup();
  loader.destroy();
  await assert.rejects(loader.ready, function (error) {
    return error.code === "destroyed";
  });
  assert.equal(loader.state, "destroyed");
  assert.equal(doc.body.children.length, 0);
  assert.equal(hostWindow.listeners.length, 0);
  assert.deepEqual(timers.cleared, [1]);
  assert.doesNotThrow(function () {
    loader.destroy();
  });
});

test("destroy setelah siap mengirim destroy ke sandbox dan melepas host", async function () {
  const { loader, target, hostWindow, doc } = setup();
  hostWindow.dispatch(
    eventFor(target, { version: 1, type: "vinyl-sandbox-ready" })
  );
  hostWindow.dispatch(
    eventFor(target, {
      version: 1,
      type: "vinyl-module-ready",
      token: "token-loader"
    })
  );
  await loader.ready;
  loader.destroy();
  assert.equal(loader.state, "destroyed");
  assert.equal(doc.body.children.length, 0);
  assert.equal(hostWindow.listeners.length, 0);
  assert.equal(lastPost(target).type, "vinyl-module-destroy");
  assert.equal(lastPost(target).token, "token-loader");
});

test("runtime-error dicatat, diteruskan ke pengawas, dan tidak menggagalkan modul siap", async function () {
  const log = [];
  const reported = [];
  const { loader, target, hostWindow } = setup({
    logger: {
      info: function () {},
      warn: function (message, detail) {
        log.push({ message: message, detail: detail });
      }
    },
    onRuntimeError: function (error) {
      reported.push(error);
    }
  });
  hostWindow.dispatch(
    eventFor(target, { version: 1, type: "vinyl-sandbox-ready" })
  );
  hostWindow.dispatch(
    eventFor(target, {
      version: 1,
      type: "vinyl-module-ready",
      token: "token-loader"
    })
  );
  await loader.ready;
  hostWindow.dispatch(
    eventFor(target, {
      version: 1,
      type: "vinyl-runtime-error",
      token: "token-loader",
      error: { code: "runtime-error", message: "setelah siap" }
    })
  );
  assert.equal(loader.state, "ready");
  assert.equal(log.length, 1);
  assert.equal(log[0].detail.message, "setelah siap");
  assert.deepEqual(JSON.parse(JSON.stringify(reported)), [
    { code: "runtime-error", message: "setelah siap" }
  ]);
  loader.destroy();
});

test("token dibuat otomatis saat tidak diberikan", function () {
  const AM = boot();
  const target = fakeTarget();
  const doc = fakeDocument(target);
  const hostWindow = fakeWindow();
  const loader = AM.ModuleLoader.create({
    document: doc,
    window: hostWindow,
    manifest: manifest(),
    source: "export default 1;",
    timers: fakeTimers()
  });
  assert.ok(loader);
  assert.equal(typeof loader.token, "string");
  assert.ok(loader.token.length >= 8);
  loader.ready.catch(function () {});
  loader.destroy();
});

async function readyLoader() {
  const context = setup();
  context.hostWindow.dispatch(
    eventFor(context.target, { version: 1, type: "vinyl-sandbox-ready" })
  );
  context.hostWindow.dispatch(
    eventFor(context.target, {
      version: 1,
      type: "vinyl-module-ready",
      token: "token-loader"
    })
  );
  await context.loader.ready;
  return context;
}

test("ping sandbox mengirim pesan bertoken dan menerima pong", async function () {
  const { loader, target, hostWindow } = await readyLoader();
  const promise = loader.ping(500);
  const sent = lastPost(target);
  assert.equal(sent.type, "vinyl-sandbox-ping");
  assert.equal(sent.token, "token-loader");
  assert.equal(typeof sent.id, "string");

  hostWindow.dispatch(
    eventFor(target, {
      version: 1,
      type: "vinyl-sandbox-pong",
      token: "token-loader",
      id: sent.id
    })
  );
  const result = await promise;
  assert.equal(result.ok, true);
  loader.destroy();
});

test("ping sandbox timeout saat pong tidak datang atau token salah", async function () {
  const { loader, target, hostWindow, timers } = await readyLoader();
  const promise = loader.ping(500);
  const sent = lastPost(target);

  hostWindow.dispatch(
    eventFor(target, {
      version: 1,
      type: "vinyl-sandbox-pong",
      token: "token-salah",
      id: sent.id
    })
  );
  const timer = timers.scheduled[timers.scheduled.length - 1];
  assert.equal(timer.delay, 500);
  timer.callback();
  const result = await promise;
  assert.equal(result.ok, false);
  assert.equal(result.code, "health-timeout");
  loader.destroy();
});

test("ping sebelum siap ditolak dan destroy membatalkan ping berjalan", async function () {
  const { loader, target, hostWindow } = setup();
  const before = await loader.ping(500);
  assert.equal(before.ok, false);
  assert.equal(before.code, "unavailable");

  hostWindow.dispatch(
    eventFor(target, { version: 1, type: "vinyl-sandbox-ready" })
  );
  hostWindow.dispatch(
    eventFor(target, {
      version: 1,
      type: "vinyl-module-ready",
      token: "token-loader"
    })
  );
  await loader.ready;

  const pending = loader.ping(500);
  loader.destroy();
  const result = await pending;
  assert.equal(result.ok, false);
  assert.equal(result.code, "destroyed");
});

test("runtime path asing jatuh ke path bawaan", function () {
  const AM = boot();
  const html = AM.ModuleLoader.sandboxDocument("https://evil.example/x.js");
  assert.match(html, /src="\/js\/module-sandbox.js"/);
  assert.ok(html.indexOf("evil.example") < 0);
  const nested = AM.ModuleLoader.sandboxDocument("/js/../evil.js");
  assert.match(nested, /src="\/js\/module-sandbox.js"/);
});
