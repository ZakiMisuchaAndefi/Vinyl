// SPDX-License-Identifier: GPL-3.0-or-later
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const SW = fs.readFileSync(path.join(ROOT, "sw.js"), "utf8");

function shellEntries() {
  return Array.from(SW.matchAll(/"\.\/([^"]+)"/g), function (match) {
    return match[1];
  });
}

function walkJs(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(function (entry) {
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) return walkJs(target);
    return /\.js$/.test(entry.name)
      ? [path.relative(ROOT, target).replace(/\\/g, "/")]
      : [];
  });
}

test("semua berkas js/ ikut diprecache service worker", function () {
  const shell = new Set(shellEntries());
  const missing = walkJs(path.join(ROOT, "js")).filter(function (file) {
    return !shell.has(file);
  });
  assert.deepEqual(missing, [], "berkas js belum ada di SHELL sw.js");
});

test("entri SHELL menunjuk berkas yang benar-benar ada", function () {
  const missingFiles = shellEntries()
    .filter(function (file) {
      return /^js\//.test(file);
    })
    .filter(function (file) {
      return !fs.existsSync(path.join(ROOT, file));
    });
  assert.deepEqual(missingFiles, [], "SHELL memuat berkas yang tidak ada");
});
