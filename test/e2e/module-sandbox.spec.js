// SPDX-License-Identifier: GPL-3.0-or-later
/* ==========================================================================
   module-sandbox.spec.js — E2E sandbox modul nyata (Phase 3).

   Skenario:
   1. Buat sandbox lewat AM.ModuleLoader.create() dengan kode modul asli.
   2. Pastikan iframe memakai sandbox="allow-scripts" tanpa same-origin.
   3. Pastikan modul tidak bisa menyentuh parent.document, localStorage,
      jaringan, atau token RPC.
   4. Pastikan RPC `ping` dan `library.search` (dengan grant) berhasil,
      sedangkan metode tanpa permission ditolak.
   5. destroy() melepas iframe dan kanal RPC.
   ========================================================================== */

"use strict";

const { test, expect } = require("@playwright/test");

const MODULE_SOURCE = [
  "globalThis.__moduleRan = true;",
  "export const name = 'sandbox-uji';"
].join("\n");

function manifest() {
  return {
    id: "acme.sandbox",
    name: "Sandbox Uji",
    version: "1.0.0",
    apiVersion: "^1.0.0",
    permissions: [
      { name: "library.read", reason: "Uji pencarian." },
      { name: "storage.module", reason: "Uji penyimpanan modul." }
    ]
  };
}

function grants() {
  return {
    moduleId: "acme.sandbox",
    permissions: {
      "library.read": { scopes: [] },
      "storage.module": { scopes: [] }
    }
  };
}

async function openApp(page) {
  await page.goto("/");
  await page.waitForFunction(function () {
    return (
      window.AM &&
      window.AM.ModuleLoader &&
      typeof window.AM.ModuleLoader.create === "function"
    );
  });
}

async function createLoader(page) {
  return page.evaluate(function (input) {
    const bridge = window.AM.ModuleBridge.create({
      manifest: input.manifest,
      backend: window.localStorage
    });
    const loader = window.AM.ModuleLoader.create({
      manifest: input.manifest,
      grants: input.grants,
      source: input.source,
      handlers: bridge.handlers
    });
    if (!loader) return { ok: false };
    window.__loader = loader;
    return loader.ready.then(
      function (info) {
        return { ok: true, moduleId: info.moduleId, state: loader.state };
      },
      function (error) {
        return {
          ok: false,
          code: error && error.code,
          message: error && error.message
        };
      }
    );
  }, { manifest: manifest(), grants: grants(), source: MODULE_SOURCE });
}

async function sandboxFrame(page) {
  const handle = await page.locator('iframe[sandbox="allow-scripts"]').first().elementHandle();
  expect(handle).not.toBeNull();
  const frame = await handle.contentFrame();
  expect(frame).not.toBeNull();
  return { handle, frame };
}

test("runtime menghubungkan lifecycle, loader, dan jembatan sampai ready", async function ({ page }) {
  await openApp(page);

  const outcome = await page.evaluate(async function () {
    const manifest = {
      id: "acme.runtime",
      name: "Runtime Uji",
      version: "1.0.0",
      apiVersion: "^1.0.0",
      permissions: [{ name: "library.read", reason: "Uji runtime." }]
    };
    let record = window.AM.ModuleLifecycle.create(manifest.id);
    record = window.AM.ModuleLifecycle.transition(record, "validating").record;
    record = window.AM.ModuleLifecycle.transition(record, "installed").record;
    const runtime = window.AM.ModuleRuntime.create({
      manifest: manifest,
      record: record,
      source: "globalThis.__runtimeRan = true;",
      grants: {
        moduleId: manifest.id,
        permissions: { "library.read": { scopes: [] } }
      },
      backend: window.localStorage
    });
    if (!runtime) return { ok: false, code: "create-null" };
    window.__runtime = runtime;
    const started = await runtime.start();
    const snapshot = {
      ok: started.ok,
      code: started.code,
      state: started.record && started.record.state,
      phase: runtime.phase,
      iframes: document.querySelectorAll('iframe[sandbox="allow-scripts"]').length
    };
    const health = await runtime.health(1000);
    snapshot.healthOk = health.ok;
    snapshot.healthCode = health.code;
    const stopped = runtime.stop();
    snapshot.stopState = stopped.record && stopped.record.state;
    snapshot.afterStop = runtime.phase;
    snapshot.iframesAfterStop = document.querySelectorAll(
      'iframe[sandbox="allow-scripts"]'
    ).length;
    return snapshot;
  });

  expect(outcome.ok, JSON.stringify(outcome)).toBe(true);
  expect(outcome.state).toBe("ready");
  expect(outcome.phase).toBe("ready");
  expect(outcome.iframes).toBe(1);
  expect(outcome.healthOk, JSON.stringify(outcome)).toBe(true);
  expect(outcome.healthCode, JSON.stringify(outcome)).toBe("ok");
  expect(outcome.stopState).toBe("disabled");
  expect(outcome.afterStop).toBe("stopped");
  expect(outcome.iframesAfterStop).toBe(0);
});

test("watchdog menghentikan modul setelah kesalahan runtime berulang", async function ({ page }) {
  await openApp(page);

  const started = await page.evaluate(async function () {
    const id = "acme.watchdog";
    const manifest = {
      id: id,
      name: "Watchdog Uji",
      version: "1.0.0",
      apiVersion: "^1.0.0",
      permissions: []
    };
    let record = window.AM.ModuleLifecycle.create(id);
    record = window.AM.ModuleLifecycle.transition(record, "validating").record;
    record = window.AM.ModuleLifecycle.transition(record, "installed").record;
    const module = {
      id: id,
      manifest: manifest,
      grants: { moduleId: id, permissions: {} },
      record: record,
      source: [
        "setTimeout(function () { throw new Error('watchdog-uji'); }, 250);",
        "setTimeout(function () { throw new Error('watchdog-uji'); }, 400);",
        "setTimeout(function () { throw new Error('watchdog-uji'); }, 550);",
        "export default true;"
      ].join("\n")
    };
    const registry = {
      get: function () {
        return Promise.resolve({ ok: true, module: module });
      },
      list: function () {
        return Promise.resolve({ ok: true, modules: [module], invalid: 0 });
      },
      updateRecord: function (next) {
        module.record = next;
        return Promise.resolve({ ok: true, module: module });
      }
    };
    const manager = window.AM.ModuleRuntimeManager.create({
      registry: registry,
      runtimeFactory: window.AM.ModuleRuntime.create,
      backend: window.localStorage,
      watchdogThreshold: 3,
      notify: function () {}
    });
    if (!manager) return { ok: false, code: "manager-null" };
    window.__watchdogManager = manager;
    window.__watchdogModule = module;
    const result = await manager.start(id);
    return {
      ok: result.ok,
      code: result.code,
      state: module.record.state,
      iframes: document.querySelectorAll('iframe[sandbox="allow-scripts"]').length
    };
  });
  expect(started.ok, JSON.stringify(started)).toBe(true);
  expect(started.state).toBe("ready");
  expect(started.iframes).toBe(1);

  await page.waitForFunction(function () {
    return (
      window.__watchdogModule &&
      window.__watchdogModule.record &&
      window.__watchdogModule.record.state === "failed"
    );
  });

  const outcome = await page.evaluate(function () {
    return {
      state: window.__watchdogModule.record.state,
      error: window.__watchdogModule.record.error,
      note: window.__watchdogModule.record.history.slice(-1)[0].note,
      active: window.__watchdogManager.isActive("acme.watchdog"),
      iframes: document.querySelectorAll('iframe[sandbox="allow-scripts"]').length
    };
  });
  expect(outcome.state).toBe("failed");
  expect(outcome.error).toMatch(/3 kesalahan runtime/);
  expect(outcome.error).toMatch(/watchdog-uji/);
  expect(outcome.note).toBe("watchdog");
  expect(outcome.active).toBe(false);
  expect(outcome.iframes).toBe(0);
});

test("pemeriksaan kesehatan berkala menghentikan runtime yang tidak merespons", async function ({ page }) {
  await openApp(page);

  const started = await page.evaluate(async function () {
    const id = "acme.frozen";
    const manifest = {
      id: id,
      name: "Frozen Uji",
      version: "1.0.0",
      apiVersion: "^1.0.0",
      permissions: []
    };
    let record = window.AM.ModuleLifecycle.create(id);
    record = window.AM.ModuleLifecycle.transition(record, "validating").record;
    record = window.AM.ModuleLifecycle.transition(record, "installed").record;
    const module = {
      id: id,
      manifest: manifest,
      grants: { moduleId: id, permissions: {} },
      record: record,
      source: "export default true;"
    };
    const registry = {
      get: function () {
        return Promise.resolve({ ok: true, module: module });
      },
      list: function () {
        return Promise.resolve({ ok: true, modules: [module], invalid: 0 });
      },
      updateRecord: function (next) {
        module.record = next;
        return Promise.resolve({ ok: true, module: module });
      }
    };
    const runtimeFactory = function (input) {
      let current = input.record;
      function move(next, meta) {
        const outcome = window.AM.ModuleLifecycle.transition(current, next, meta);
        if (outcome.ok) current = outcome.record;
        return outcome;
      }
      return {
        start: function () {
          move("starting");
          move("ready");
          return Promise.resolve({ ok: true, record: current });
        },
        stop: function () {
          move("disabled");
          return { ok: true, record: current };
        },
        fail: function (code, reason, note) {
          const outcome = window.AM.ModuleLifecycle.transition(current, "failed", {
            error: reason,
            note: note
          });
          if (outcome.ok) current = outcome.record;
          return { ok: false, code: code, record: current };
        },
        health: function () {
          return Promise.resolve({
            ok: false,
            code: "health-timeout",
            message: "sandbox beku"
          });
        },
        get record() {
          return current;
        }
      };
    };
    const manager = window.AM.ModuleRuntimeManager.create({
      registry: registry,
      runtimeFactory: runtimeFactory,
      backend: null,
      notify: function () {},
      healthIntervalMs: 150,
      healthTimeoutMs: 100,
      healthFailureLimit: 2
    });
    if (!manager) return { ok: false, code: "manager-null" };
    window.__healthModule = module;
    window.__healthManager = manager;
    const result = await manager.start(id);
    return {
      ok: result.ok,
      state: result.record && result.record.state,
      active: manager.isActive(id)
    };
  });
  expect(started.ok, JSON.stringify(started)).toBe(true);
  expect(started.state).toBe("ready");
  expect(started.active).toBe(true);

  await page.waitForFunction(function () {
    return (
      window.__healthModule &&
      window.__healthModule.record &&
      window.__healthModule.record.state === "failed"
    );
  });

  const outcome = await page.evaluate(function () {
    return {
      state: window.__healthModule.record.state,
      error: window.__healthModule.record.error,
      note: window.__healthModule.record.history.slice(-1)[0].note,
      active: window.__healthManager.isActive("acme.frozen")
    };
  });
  expect(outcome.state).toBe("failed");
  expect(outcome.error).toMatch(/2 pemeriksaan kesehatan/);
  expect(outcome.error).toMatch(/sandbox beku/);
  expect(outcome.note).toBe("health");
  expect(outcome.active).toBe(false);
});

test("sandbox modul mengisolasi DOM, storage, jaringan, dan token", async function ({ page }) {
  await openApp(page);

  const created = await createLoader(page);
  expect(created.ok, JSON.stringify(created)).toBe(true);
  expect(created.moduleId).toBe("acme.sandbox");
  expect(created.state).toBe("ready");

  const { frame } = await sandboxFrame(page);

  // Modul benar-benar dieksekusi sebagai ES module di dalam iframe.
  expect(await frame.evaluate(() => globalThis.__moduleRan === true)).toBe(true);
  expect(await frame.evaluate(() => typeof window.AM)).toBe("undefined");
  // Bahkan membaca properti `AM` di jendela induk diblokir origin opaque.
  expect(
    await frame.evaluate(() => {
      try {
        return typeof window.parent.AM;
      } catch (error) {
        return error.name;
      }
    })
  ).toBe("SecurityError");

  // Kode modul tidak boleh melihat token RPC.
  expect(await frame.evaluate(() => typeof window.vinyl)).toBe("object");
  expect(await frame.evaluate(() => typeof window.vinyl.rpc)).toBe("function");
  expect(await frame.evaluate(() => window.vinyl.token)).toBeUndefined();
  expect(await frame.evaluate(() => Object.keys(window.vinyl).includes("token"))).toBe(false);

  // DOM induk dan localStorage terhalang oleh origin opaque.
  expect(
    await frame.evaluate(() => {
      try {
        void window.parent.document.body;
        return "allowed";
      } catch (error) {
        return error.name;
      }
    })
  ).toBe("SecurityError");
  expect(
    await frame.evaluate(() => {
      try {
        void window.localStorage.length;
        return "allowed";
      } catch (error) {
        return error.name;
      }
    })
  ).toBe("SecurityError");
  expect(
    await frame.evaluate(() => {
      try {
        void window.parent.localStorage.length;
        return "allowed";
      } catch (error) {
        return error.name;
      }
    })
  ).toBe("SecurityError");

  // CSP srcdoc memblokir semua lalu lintas jaringan.
  expect(
    await frame.evaluate(async () => {
      try {
        await window.fetch("/api/health");
        return "allowed";
      } catch (error) {
        return "blocked";
      }
    })
  ).toBe("blocked");

  // Tanpa allow-same-origin, parent tidak bisa membaca isi dokumen iframe.
  expect(await page.evaluate(() => window.__loader.iframe.contentDocument === null)).toBe(true);

  // RPC ping adalah metode publik.
  const ping = await frame.evaluate(() => window.vinyl.rpc("ping"));
  expect(ping).toEqual(
    expect.objectContaining({ pong: true, moduleId: "acme.sandbox" })
  );

  // library.search berhasil karena grant library.read diberikan dan
  // jembatan meneruskannya ke AM.Library yang sebenarnya.
  const search = await frame.evaluate(() =>
    window.vinyl.rpc("library.search", { query: "uji" })
  );
  expect(search.query).toBe("uji");
  expect(Array.isArray(search.tracks)).toBe(true);
  expect(Array.isArray(search.playlists)).toBe(true);
  expect(typeof search.total).toBe("number");

  // Penyimpanan modul memakai namespace terpisah dan bisa dibaca kembali.
  const saved = await frame.evaluate(() =>
    window.vinyl.rpc("storage.set", { key: "uji", value: { a: 1 } })
  );
  expect(saved.ok).toBe(true);
  const stored = await frame.evaluate(() =>
    window.vinyl.rpc("storage.get", { key: "uji" })
  );
  expect(stored.value).toEqual({ a: 1 });
  const removed = await frame.evaluate(() =>
    window.vinyl.rpc("storage.remove", { key: "uji" })
  );
  expect(removed.removed).toBe(true);

  // playlist.list butuh playlist.read yang tidak dideklarasikan/diberikan.
  const denied = await frame.evaluate(async () => {
    try {
      await window.vinyl.rpc("playlist.list");
      return { ok: true };
    } catch (error) {
      return { ok: false, code: error.code, message: error.message };
    }
  });
  expect(denied.ok).toBe(false);
  expect(denied.code).toBe("permission-denied");
  expect(denied.message).toMatch(/permission/i);

  // Metode asing ditolak oleh validasi kontrak RPC.
  const unknown = await frame.evaluate(async () => {
    try {
      await window.vinyl.rpc("tidak.ada");
      return { ok: true };
    } catch (error) {
      return { ok: false, code: error.code };
    }
  });
  expect(unknown.ok).toBe(false);
  expect(unknown.code).toBe("unknown-method");

  // destroy() membersihkan iframe dan kanal.
  const afterDestroy = await page.evaluate(() => {
    const loader = window.__loader;
    loader.destroy();
    return {
      state: loader.state,
      attached: document.querySelector('iframe[sandbox="allow-scripts"]') !== null
    };
  });
  expect(afterDestroy.state).toBe("destroyed");
  expect(afterDestroy.attached).toBe(false);
});
