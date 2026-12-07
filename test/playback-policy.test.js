// SPDX-License-Identifier: GPL-3.0-or-later
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const SOURCE = fs.readFileSync(
  path.join(__dirname, "..", "js", "playback-policy.js"),
  "utf8"
);

function boot() {
  const window = {};
  const sandbox = { window, Number };
  vm.createContext(sandbox);
  vm.runInContext(SOURCE, sandbox, { filename: "js/playback-policy.js" });
  return window.AM.PlaybackPolicy;
}

test("skip di bawah 30 detik tidak dihitung sebagai putar", function () {
  const policy = boot();
  assert.equal(policy.shouldCountPlay(0, false), false);
  assert.equal(policy.shouldCountPlay(29.9, false), false);
});

test("lagu yang melewati ambang 30 detik dihitung", function () {
  const policy = boot();
  assert.equal(policy.shouldCountPlay(30, false), true);
  assert.equal(policy.shouldCountPlay(120, false), true);
  assert.equal(policy.COUNT_AFTER_SECONDS, 30);
});

test("lagu pendek dihitung saat benar-benar selesai", function () {
  const policy = boot();
  assert.equal(policy.shouldCountPlay(0, true), true);
  assert.equal(policy.shouldCountPlay(12, true), true);
});

test("posisi tidak valid tidak pernah dihitung tanpa ended", function () {
  const policy = boot();
  assert.equal(policy.shouldCountPlay(NaN, false), false);
  assert.equal(policy.shouldCountPlay(undefined, false), false);
  assert.equal(policy.shouldCountPlay("bukan angka", false), false);
});

test("resumePosition melanjutkan sedikit sebelum posisi gagal", function () {
  const policy = boot();
  assert.equal(policy.RESUME_ROLLBACK_SECONDS, 1);
  assert.equal(policy.resumePosition(45.7, 200), 44.7);
  assert.equal(policy.resumePosition(120, 0), 119);
});

test("resumePosition tidak memundurkan lagu yang baru mulai atau sudah hampir habis", function () {
  const policy = boot();
  assert.equal(policy.resumePosition(0, 200), 0);
  assert.equal(policy.resumePosition(1.9, 200), 0);
  assert.equal(policy.resumePosition(NaN, 200), 0);
  assert.equal(policy.resumePosition(299.8, 300), 0);
});
