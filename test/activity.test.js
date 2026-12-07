// SPDX-License-Identifier: GPL-3.0-or-later
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const SOURCE = fs.readFileSync(
  path.join(__dirname, "..", "js", "activity.js"),
  "utf8"
);

function fakeStorage(initial) {
  const map = new Map(Object.entries(initial || {}));
  const storage = {
    failWrites: false,
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      if (storage.failWrites) {
        const error = new Error("quota penuh");
        error.name = "QuotaExceededError";
        throw error;
      }
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
    dump() {
      return Object.fromEntries(map);
    }
  };
  return storage;
}

function boot(options) {
  const opts = options || {};
  const window = { localStorage: opts.storage || fakeStorage() };
  const sandbox = { window, console };
  vm.createContext(sandbox);
  vm.runInContext(SOURCE, sandbox, { filename: "js/activity.js" });
  const activity = window.AM.Activity;
  if (opts.library) window.AM.Library = opts.library;
  if (opts.storageHealth) window.AM.StorageHealth = opts.storageHealth;
  return { activity, window, storage: window.localStorage };
}

const DAY_ONE = new Date(2026, 11, 7, 10, 0, 0);
const DAY_TWO = new Date(2026, 11, 8, 9, 0, 0);

test("recordPlay menambah hitungan hari yang sama", function () {
  const { activity } = boot();
  activity.recordPlay(DAY_ONE);
  activity.recordPlay(DAY_ONE);
  const summary = activity.summary(1, DAY_ONE);
  assert.equal(summary.days.length, 1);
  assert.equal(summary.days[0].date, "2026-12-07");
  assert.equal(summary.days[0].plays, 2);
  assert.equal(summary.totals.plays, 2);
});

test("ringkasan mengisi hari kosong dalam urutan lama ke baru", function () {
  const { activity } = boot();
  activity.recordPlay(DAY_ONE);
  activity.recordCompletion(DAY_ONE);
  activity.recordSkip(DAY_ONE);
  const summary = activity.summary(7, DAY_TWO);
  assert.equal(summary.days.length, 7);
  assert.equal(summary.days[6].date, "2026-12-08");
  assert.equal(summary.days[5].date, "2026-12-07");
  assert.equal(summary.days[5].date, "2026-12-07");
  assert.equal(summary.days[5].plays, 1);
  assert.equal(summary.days[5].completions, 1);
  assert.equal(summary.days[5].skips, 1);
  assert.equal(summary.days[6].date, "2026-12-08");
  assert.equal(summary.days[6].plays, 0);
  assert.equal(summary.days[6].completions, 0);
  assert.equal(summary.days[6].skips, 0);
});

test("tingkat selesai memakai selesai dibagi selesai tambah skip", function () {
  const { activity } = boot();
  for (let index = 0; index < 3; index += 1) {
    activity.recordCompletion(DAY_ONE);
  }
  activity.recordSkip(DAY_ONE);
  assert.equal(activity.summary(1, DAY_ONE).completionRate, 75);
});

test("hari tanpa selesai dan skip tidak punya tingkat selesai", function () {
  const { activity } = boot();
  activity.recordPlay(DAY_ONE);
  const summary = activity.summary(1, DAY_ONE);
  assert.equal(summary.completionRate, null);
});

test("data rusak diabaikan tanpa menggagalkan modul", function () {
  const storage = fakeStorage({ "musik.activity.v1": "{bukan json" });
  const { activity } = boot({ storage });
  assert.equal(activity.summary(1, DAY_ONE).totals.plays, 0);
  activity.recordPlay(DAY_ONE);
  assert.equal(activity.summary(1, DAY_ONE).totals.plays, 1);
});

test("entri dengan tanggal atau angka tidak valid dibuang", function () {
  const storage = fakeStorage({
    "musik.activity.v1": JSON.stringify({
      version: 1,
      days: {
        "2026-12-07": { plays: 2, completions: -1, skips: "x" },
        "bukan-tanggal": { plays: 9 },
        "2026-12-05": null
      }
    })
  });
  const { activity } = boot({ storage });
  const summary = activity.summary(3, DAY_ONE);
  assert.equal(summary.totals.plays, 2);
  assert.equal(summary.totals.completions, 0);
  assert.equal(summary.totals.skips, 0);
});

test("importData menggabungkan hari yang sama memakai nilai maksimum", function () {
  const { activity } = boot();
  activity.recordPlay(DAY_ONE);
  activity.recordPlay(DAY_ONE);
  const result = activity.importData(
    { days: { "2026-12-07": { plays: 5, completions: 2, skips: 1 } } },
    { mode: "merge" }
  );
  assert.equal(result.mode, "merge");
  const summary = activity.summary(1, DAY_ONE);
  assert.equal(summary.totals.plays, 5);
  assert.equal(summary.totals.completions, 2);
  assert.equal(summary.totals.skips, 1);
});

test("importData mode replace mengganti seluruh statistik", function () {
  const { activity } = boot();
  activity.recordPlay(DAY_ONE);
  activity.importData(
    { days: { "2026-12-08": { plays: 3, completions: 2, skips: 0 } } },
    { mode: "replace" }
  );
  const summary = activity.summary(2, DAY_TWO);
  assert.equal(summary.days[0].plays, 0);
  assert.equal(summary.days[1].plays, 3);
});

test("exportData dan importData bolak-balik mempertahankan angka", function () {
  const first = boot();
  first.activity.recordPlay(DAY_ONE);
  first.activity.recordCompletion(DAY_ONE);
  const exported = first.activity.exportData();

  const second = boot();
  second.activity.importData(exported, { mode: "replace" });
  const summary = second.activity.summary(1, DAY_ONE);
  assert.equal(summary.totals.plays, 1);
  assert.equal(summary.totals.completions, 1);
});

test("clear menghapus data dari memori dan localStorage", function () {
  const { activity, storage } = boot();
  activity.recordPlay(DAY_ONE);
  activity.clear();
  assert.equal(activity.summary(1, DAY_ONE).totals.plays, 0);
  assert.deepEqual(storage.dump(), {});
});

test("kuota penuh dilaporkan sebagai storagefull", function () {
  const events = [];
  const storage = fakeStorage();
  const { activity } = boot({
    storage,
    library: {
      emit(type, detail) {
        events.push({ type, detail });
      }
    },
    storageHealth: {
      isQuotaError(error) {
        return error && error.name === "QuotaExceededError";
      }
    }
  });
  storage.failWrites = true;
  activity.recordPlay(DAY_ONE);
  assert.equal(events.length, 1);
  assert.equal(events[0].type, "storagefull");
  assert.equal(events[0].detail.operation, "statistik aktivitas");
});

test("dayKey memakai tanggal lokal dan menolak nilai tidak valid", function () {
  const { activity } = boot();
  assert.equal(activity.dayKey(new Date(2026, 0, 2, 23, 30)), "2026-01-02");
  assert.equal(activity.dayKey("bukan tanggal"), "");
});
