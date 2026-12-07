// SPDX-License-Identifier: GPL-3.0-or-later
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const SOURCE = fs.readFileSync(
  path.join(ROOT, "js", "module-lifecycle.js"),
  "utf8"
);

function boot() {
  const window = {};
  const sandbox = { window, console };
  vm.createContext(sandbox);
  vm.runInContext(SOURCE, sandbox, { filename: "js/module-lifecycle.js" });
  return window.AM.ModuleLifecycle;
}

function states(lifecycle) {
  return lifecycle.STATES;
}

function step(lifecycle, record, next, meta) {
  const result = lifecycle.transition(record, next, meta);
  assert.equal(result.ok, true, result.reason);
  return result.record;
}

test("create memulai dari discovered dengan riwayat awal", function () {
  const lifecycle = boot();
  const record = lifecycle.create("acme.source", { at: 1000 });
  assert.equal(record.moduleId, "acme.source");
  assert.equal(record.state, "discovered");
  assert.equal(record.createdAt, 1000);
  assert.equal(record.updatedAt, 1000);
  assert.equal(record.since, 1000);
  assert.equal(record.error, "");
  assert.deepEqual(
    Array.from(record.history).map(function (entry) {
      return [entry.state, entry.at, entry.note];
    }),
    [["discovered", 1000, ""]]
  );
});

test("create menolak id kosong dan menerima waktu string", function () {
  const lifecycle = boot();
  assert.equal(lifecycle.create(""), null);
  assert.equal(lifecycle.create(null), null);
  const record = lifecycle.create("acme.source", { at: "2026-12-08T00:00:00.000Z" });
  assert.equal(record.createdAt, Date.parse("2026-12-08T00:00:00.000Z"));
});

test("alur pemasangan normal sampai ready", function () {
  const lifecycle = boot();
  const S = states(lifecycle);
  let record = lifecycle.create("acme.source", { at: 1 });
  record = step(lifecycle, record, S.VALIDATING, { at: 2 });
  record = step(lifecycle, record, S.PERMISSION_PENDING, { at: 3 });
  record = step(lifecycle, record, S.INSTALLED, { at: 4 });
  record = step(lifecycle, record, S.STARTING, { at: 5 });
  record = step(lifecycle, record, S.READY, { at: 6 });
  assert.equal(record.state, "ready");
  assert.equal(record.since, 6);
  assert.equal(record.updatedAt, 6);
  assert.equal(record.history.length, 6);
  assert.deepEqual(
    Array.from(record.history).map(function (entry) {
      return entry.state;
    }),
    ["discovered", "validating", "permission-pending", "installed", "starting", "ready"]
  );
});

test("transisi terlarang ditolak dan record tidak berubah", function () {
  const lifecycle = boot();
  const S = states(lifecycle);
  let record = lifecycle.create("acme.source", { at: 1 });
  record = step(lifecycle, record, S.VALIDATING);
  record = step(lifecycle, record, S.INSTALLED);
  record = step(lifecycle, record, S.STARTING);
  record = step(lifecycle, record, S.READY);
  const result = lifecycle.transition(record, S.VALIDATING);
  assert.equal(result.ok, false);
  assert.equal(result.code, "invalid-transition");
  assert.equal(result.record, record);
  assert.match(result.reason, /ready -> validating/);
});

test("state tujuan atau record yang tidak dikenal ditolak", function () {
  const lifecycle = boot();
  for (const record of [null, {}, { state: "unknown" }, "ready"]) {
    const result = lifecycle.transition(record, "ready");
    assert.equal(result.ok, false);
    assert.equal(result.code, "invalid-state");
  }
  const record = lifecycle.create("acme.source");
  const result = lifecycle.transition(record, "sleeping");
  assert.equal(result.ok, false);
  assert.equal(result.code, "invalid-transition");
  assert.match(result.reason, /tidak dikenal/);
});

test("rejected dan uninstalled adalah terminal", function () {
  const lifecycle = boot();
  const S = states(lifecycle);
  for (const state of [S.REJECTED, S.UNINSTALLED]) {
    assert.equal(lifecycle.isTerminal(state), true);
    assert.deepEqual(Array.from(lifecycle.nextStates(state)), []);
    const record = { moduleId: "x", state: state, history: [] };
    for (const next of lifecycle.ALL_STATES) {
      assert.equal(lifecycle.canTransition(record, next), false);
    }
  }
});

test("failed menyimpan pesan error dan retry membersihkannya", function () {
  const lifecycle = boot();
  const S = states(lifecycle);
  let record = lifecycle.create("acme.source");
  record = step(lifecycle, record, S.VALIDATING);
  record = step(lifecycle, record, S.INSTALLED);
  record = step(lifecycle, record, S.STARTING);
  record = step(lifecycle, record, S.FAILED, { error: "modul crash" });
  assert.equal(record.state, "failed");
  assert.equal(record.error, "modul crash");
  record = step(lifecycle, record, S.STARTING);
  assert.equal(record.error, "");
});

test("update dan enable/disable mengikuti tabel transisi", function () {
  const lifecycle = boot();
  const S = states(lifecycle);
  let record = lifecycle.create("acme.source");
  record = step(lifecycle, record, S.VALIDATING);
  record = step(lifecycle, record, S.INSTALLED);
  record = step(lifecycle, record, S.STARTING);
  record = step(lifecycle, record, S.READY);
  record = step(lifecycle, record, S.UPDATING);
  record = step(lifecycle, record, S.READY);
  record = step(lifecycle, record, S.DISABLED);
  record = step(lifecycle, record, S.STARTING);
  assert.equal(record.state, "starting");
});

test("penolakan paket dan izin berakhir di rejected atau disabled", function () {
  const lifecycle = boot();
  const S = states(lifecycle);
  let rejected = lifecycle.create("bad.module");
  rejected = step(lifecycle, rejected, S.VALIDATING);
  rejected = step(lifecycle, rejected, S.REJECTED, { note: "manifest tidak valid" });
  assert.equal(rejected.state, "rejected");

  let pending = lifecycle.create("ok.module");
  pending = step(lifecycle, pending, S.VALIDATING);
  pending = step(lifecycle, pending, S.PERMISSION_PENDING);
  pending = step(lifecycle, pending, S.DISABLED);
  assert.equal(pending.state, "disabled");
  assert.equal(lifecycle.isInstalled("disabled"), true);
});

test("helper keadaan membedakan aktif, terpasang, dan terminal", function () {
  const lifecycle = boot();
  for (const state of ["starting", "ready", "updating"]) {
    assert.equal(lifecycle.isActive(state), true, state);
  }
  assert.equal(lifecycle.isActive("installed"), false);
  for (const state of ["installed", "starting", "ready", "disabled", "updating", "failed"]) {
    assert.equal(lifecycle.isInstalled(state), true, state);
  }
  assert.equal(lifecycle.isInstalled("validating"), false);
  assert.equal(lifecycle.isInstalled("rejected"), false);
});

test("semua transisi di tabel menghasilkan record yang konsisten", function () {
  const lifecycle = boot();
  Object.keys(lifecycle.TRANSITIONS).forEach(function (from) {
    lifecycle.TRANSITIONS[from].forEach(function (to) {
      const record = { moduleId: "x", state: from, history: [], createdAt: 1 };
      assert.equal(lifecycle.canTransition(record, to), true, from + " -> " + to);
      const result = lifecycle.transition(record, to, { at: 2, note: "ok" });
      assert.equal(result.ok, true, from + " -> " + to);
      assert.equal(result.record.state, to);
      assert.equal(result.record.history.length, 1);
    });
  });
});

test("riwayat dibatasi 50 entri dan catatan dipotong", function () {
  const lifecycle = boot();
  const S = states(lifecycle);
  let record = lifecycle.create("acme.source", { at: 0 });
  record = step(lifecycle, record, S.VALIDATING, { at: 1 });
  record = step(lifecycle, record, S.INSTALLED, { at: 2 });
  for (let index = 0; index < 80; index += 1) {
    record = step(lifecycle, record, S.STARTING, {
      at: 10 + index,
      note: "n".repeat(300)
    });
    record = step(lifecycle, record, S.FAILED, { at: 11 + index, error: "e".repeat(600) });
  }
  assert.equal(record.history.length, lifecycle.MAX_HISTORY);
  assert.equal(record.history[record.history.length - 1].state, "failed");
  record.history.forEach(function (entry) {
    assert.ok(entry.note.length <= 200);
  });
  assert.ok(record.error.length <= 500);
});

test("restore membersihkan state dan riwayat yang tidak valid", function () {
  const lifecycle = boot();
  const restored = lifecycle.restore(
    {
      moduleId: "acme.source",
      state: "unknown",
      createdAt: 10,
      updatedAt: 20,
      history: [
        { state: "discovered", at: 10 },
        { state: "sleeping", at: 15 },
        "rusak",
        { state: "validating", at: 12, note: "x".repeat(300) }
      ]
    },
    { at: 30 }
  );
  assert.equal(restored.state, "discovered");
  assert.equal(restored.createdAt, 10);
  assert.equal(restored.updatedAt, 20);
  assert.equal(restored.history.length, 3);
  assert.equal(restored.history[1].state, "validating");
  assert.equal(restored.history[2].state, "discovered");
  assert.equal(restored.history[1].note.length, 200);
});

test("restore menolak data tanpa moduleId dan mempertahankan error hanya saat failed", function () {
  const lifecycle = boot();
  for (const value of [null, undefined, [], "x", {}, { moduleId: "" }]) {
    assert.equal(lifecycle.restore(value), null);
  }
  const ready = lifecycle.restore({
    moduleId: "x",
    state: "ready",
    error: "bocor"
  });
  assert.equal(ready.error, "");
  const failed = lifecycle.restore({
    moduleId: "x",
    state: "failed",
    error: "e".repeat(700)
  });
  assert.equal(failed.error.length, 500);
});

test("restore menambahkan state terakhir bila riwayat tidak cocok", function () {
  const lifecycle = boot();
  const restored = lifecycle.restore(
    {
      moduleId: "x",
      state: "ready",
      createdAt: 1,
      updatedAt: 5,
      history: [{ state: "validating", at: 2 }]
    },
    { at: 9 }
  );
  assert.equal(restored.history[restored.history.length - 1].state, "ready");
  assert.equal(restored.since, 5);
});
