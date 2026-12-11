// SPDX-License-Identifier: GPL-3.0-or-later
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");

function boot(extra) {
  const window = {};
  const sandbox = { window: window, console: console };
  vm.createContext(sandbox);
  vm.runInContext(
    fs.readFileSync(path.join(ROOT, "js", "module-autostart.js"), "utf8"),
    sandbox,
    { filename: "js/module-autostart.js" }
  );
  if (extra) extra(window.AM, sandbox);
  return window.AM;
}

function fakeManager(calls) {
  return {
    recover: function () {
      calls.push("recover");
      return Promise.resolve({ ok: true, fixed: ["acme.lama"] });
    },
    autoStart: function () {
      calls.push("autoStart");
      return Promise.resolve({
        ok: true,
        started: ["acme.satu", "acme.dua"],
        failed: [],
        skipped: []
      });
    }
  };
}

test("start menjalankan pemulihan lalu auto-start dan memberi toast", async function () {
  const AM = boot();
  const calls = [];
  const result = await AM.ModuleAutoStart.start({
    manager: fakeManager(calls),
    notify: function (message, options) {
      calls.push({ message: message, options: options });
    }
  });

  assert.equal(result.ok, true);
  assert.deepEqual(calls.slice(0, 2), ["recover", "autoStart"]);
  assert.equal(calls[2].message, "Beberapa modul dijalankan otomatis.");
  assert.deepEqual(result.recovered.fixed, ["acme.lama"]);
  assert.deepEqual(result.started.started, ["acme.satu", "acme.dua"]);
});

test("start hanya berjalan sekali untuk satu sesi", async function () {
  const calls = [];
  let sharedCalls = 0;
  const AM = boot(function (AM) {
    AM.ModuleRuntimeManager = {
      shared: function () {
        sharedCalls += 1;
        return fakeManager(calls);
      },
      resetShared: function () {}
    };
  });

  const first = await AM.ModuleAutoStart.start({ quiet: true });
  const second = await AM.ModuleAutoStart.start({ quiet: true });
  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  assert.equal(sharedCalls, 1);
  assert.deepEqual(calls, ["recover", "autoStart"]);
});

test("start melaporkan kegagalan pemulihan tanpa menghentikan auto-start", async function () {
  const AM = boot();
  const calls = [];
  const manager = {
    recover: function () {
      return Promise.reject(new Error("db rusak"));
    },
    autoStart: function () {
      calls.push("autoStart");
      return Promise.resolve({ ok: true, started: [], failed: [], skipped: [] });
    }
  };

  const result = await AM.ModuleAutoStart.start({ manager: manager, quiet: true });
  assert.equal(result.ok, true);
  assert.equal(result.recovered.ok, false);
  assert.match(result.recovered.reason, /db rusak/);
  assert.deepEqual(calls, ["autoStart"]);
});

test("reset membolehkan boot berikutnya membuat manager baru", async function () {
  const AM = boot(function (AM) {
    let count = 0;
    AM.ModuleRuntimeManager = {
      shared: function () {
        count += 1;
        return fakeManager([]);
      },
      resetShared: function () {
        count = 0;
      }
    };
    AM.__sharedCount = function () {
      return count;
    };
  });

  await AM.ModuleAutoStart.start({ quiet: true });
  assert.equal(AM.__sharedCount(), 1);
  AM.ModuleAutoStart.reset();
  assert.equal(AM.__sharedCount(), 0);
  await AM.ModuleAutoStart.start({ quiet: true });
  assert.equal(AM.__sharedCount(), 1);
});
