// SPDX-License-Identifier: GPL-3.0-or-later
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  MAX_BYTES,
  formatLine,
  serializeError,
  appendLine
} = require("../electron/diagnostics");

test("formatLine menulis stempel ISO, level, pesan, dan detail JSON", function () {
  const date = new Date("2026-12-06T10:20:30.000Z");
  assert.equal(
    formatLine("error", "gagal", { code: 7 }, date),
    '[2026-12-06T10:20:30.000Z] ERROR gagal {"code":7}'
  );
  assert.equal(formatLine("info", "mulai", null, date), "[2026-12-06T10:20:30.000Z] INFO mulai");
});

test("formatLine tidak melempar untuk detail melingkar", function () {
  const circular = {};
  circular.self = circular;
  assert.doesNotThrow(function () {
    const line = formatLine("error", "melingkar", circular);
    assert.match(line, /ERROR melingkar/);
  });
});

test("serializeError menyalin nama, pesan, dan stack", function () {
  const data = serializeError(new TypeError("rusak"));
  assert.equal(data.name, "TypeError");
  assert.equal(data.message, "rusak");
  assert.ok(typeof data.stack === "string" && data.stack.length > 0);
  assert.equal(serializeError("teks"), "teks");
});

test("appendLine memutar log saat melewati batas ukuran", function () {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vinyl-log-"));
  const file = path.join(dir, "vinyl.log");
  try {
    fs.writeFileSync(file, "x".repeat(MAX_BYTES + 10));
    assert.equal(appendLine(file, "baris baru"), true);
    assert.equal(fs.readFileSync(file, "utf8"), "baris baru\n");
    assert.ok(fs.existsSync(file + ".1"));
    assert.equal(fs.statSync(file + ".1").size, MAX_BYTES + 10);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("appendLine menambah tanpa rotasi untuk berkas kecil", function () {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vinyl-log-"));
  const file = path.join(dir, "vinyl.log");
  try {
    assert.equal(appendLine(file, "satu"), true);
    assert.equal(appendLine(file, "dua"), true);
    assert.equal(fs.readFileSync(file, "utf8"), "satu\ndua\n");
    assert.equal(fs.existsSync(file + ".1"), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
