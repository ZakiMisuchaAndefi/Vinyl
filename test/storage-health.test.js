// SPDX-License-Identifier: GPL-3.0-or-later
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const SOURCE = fs.readFileSync(
  path.join(__dirname, "..", "js", "storage-health.js"),
  "utf8"
);

function boot() {
  const window = {};
  const sandbox = { window };
  vm.createContext(sandbox);
  vm.runInContext(SOURCE, sandbox, { filename: "js/storage-health.js" });
  return window.AM.StorageHealth;
}

test("QuotaExceededError dikenali sebagai penyimpanan penuh", function () {
  const health = boot();
  assert.equal(health.isQuotaError({ name: "QuotaExceededError" }), true);
});

test("NS_ERROR_DOM_QUOTA_REACHED (Firefox) dikenali", function () {
  const health = boot();
  assert.equal(health.isQuotaError({ name: "NS_ERROR_DOM_QUOTA_REACHED" }), true);
});

test("kode DOMException 22 dan kode Firefox 1014 dikenali", function () {
  const health = boot();
  assert.equal(health.isQuotaError({ name: "UnknownError", code: 22 }), true);
  assert.equal(health.isQuotaError({ name: "UnknownError", code: 1014 }), true);
});

test("error lain dan nilai kosong bukan penyimpanan penuh", function () {
  const health = boot();
  assert.equal(health.isQuotaError({ name: "AbortError" }), false);
  assert.equal(health.isQuotaError({ name: "DataError", code: 0 }), false);
  assert.equal(health.isQuotaError(null), false);
  assert.equal(health.isQuotaError(undefined), false);
  assert.equal(health.isQuotaError("QuotaExceededError"), false);
});
