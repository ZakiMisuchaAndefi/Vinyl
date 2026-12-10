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
  expect(outcome.stopState).toBe("disabled");
  expect(outcome.afterStop).toBe("stopped");
  expect(outcome.iframesAfterStop).toBe(0);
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
