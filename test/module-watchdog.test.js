// SPDX-License-Identifier: GPL-3.0-or-later
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const SOURCE = fs.readFileSync(path.join(ROOT, "js", "module-watchdog.js"), "utf8");

function boot() {
  const window = {};
  const sandbox = { window: window, console: console };
  vm.createContext(sandbox);
  vm.runInContext(SOURCE, sandbox, { filename: "js/module-watchdog.js" });
  return window.AM.ModuleWatchdog;
}

function clock(start) {
  let value = start || 0;
  return {
    now: function () {
      return value;
    },
    advance: function (ms) {
      value += ms;
    }
  };
}

test("report memanggil onTrip setelah ambang dalam jendela waktu", function () {
  const watchdog = boot();
  const time = clock(1000);
  const trips = [];
  const api = watchdog.create({
    threshold: 2,
    windowMs: 5000,
    now: time.now,
    onTrip: function (info) {
      trips.push(info);
    }
  });

  assert.equal(api.report("acme.modul", { message: "satu" }).tripped, false);
  assert.equal(api.count("acme.modul"), 1);
  time.advance(1000);
  const tripped = api.report("acme.modul", { code: "e", message: "dua" });
  assert.equal(tripped.tripped, true);
  assert.equal(tripped.count, 2);
  assert.equal(trips.length, 1);
  assert.equal(trips[0].moduleId, "acme.modul");
  assert.equal(trips[0].error.message, "dua");
  assert.equal(api.count("acme.modul"), 0);
});

test("kesalahan di luar jendela waktu tidak dihitung", function () {
  const watchdog = boot();
  const time = clock(1000);
  const api = watchdog.create({ threshold: 2, windowMs: 1000, now: time.now });

  api.report("acme.modul", { message: "lama" });
  time.advance(1001);
  const result = api.report("acme.modul", { message: "baru" });
  assert.equal(result.tripped, false);
  assert.equal(result.count, 1);
});

test("ID tidak aman diabaikan dan reset/forget membersihkan hitungan", function () {
  const watchdog = boot();
  const api = watchdog.create({ threshold: 3, now: clock(0).now });

  for (const id of ["", null, "../evil", "a".repeat(65), "a:b"]) {
    const result = api.report(id, { message: "x" });
    assert.equal(result.ok, false);
    assert.equal(result.count, 0);
  }

  api.report("acme.modul", { message: "satu" });
  assert.equal(api.count("acme.modul"), 1);
  assert.equal(api.reset("acme.modul"), true);
  assert.equal(api.count("acme.modul"), 0);
  api.report("acme.modul", { message: "dua" });
  assert.equal(api.forget("acme.modul"), true);
  assert.equal(api.count("acme.modul"), 0);
});

test("callback yang melempar tidak membuat report gagal", function () {
  const watchdog = boot();
  const api = watchdog.create({
    threshold: 1,
    now: clock(0).now,
    onTrip: function () {
      throw new Error("callback rusak");
    }
  });
  const result = api.report("acme.modul", { message: "x" });
  assert.equal(result.ok, true);
  assert.equal(result.tripped, true);
});

test("jumlah modul yang diawasi dibatasi dan entri tertua dibuang", function () {
  const watchdog = boot();
  const api = watchdog.create({ threshold: 10, maxModules: 2, now: clock(0).now });
  api.report("acme.satu", { message: "a" });
  api.report("acme.dua", { message: "b" });
  api.report("acme.tiga", { message: "c" });
  assert.equal(api.count("acme.satu"), 0);
  assert.equal(api.count("acme.dua"), 1);
  assert.equal(api.count("acme.tiga"), 1);
});
