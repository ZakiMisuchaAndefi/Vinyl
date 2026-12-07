// SPDX-License-Identifier: GPL-3.0-or-later
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const SOURCE = fs.readFileSync(path.join(__dirname, "..", "js", "i18n.js"), "utf8");

function dictSource() {
  const start = SOURCE.indexOf("const DICT = {");
  const end = SOURCE.indexOf("\n  };", start);
  assert.ok(start >= 0 && end > start, "blok DICT tidak ditemukan");
  return SOURCE.slice(start, end);
}

test("kamus i18n tidak memiliki kunci duplikat", function () {
  const body = dictSource();
  const keyLine = /^[ \t]*"((?:[^"\\]|\\.)*)"[ \t]*:/gm;
  const counts = new Map();
  let match;
  while ((match = keyLine.exec(body))) {
    const key = match[1];
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const duplicates = [];
  for (const [key, count] of counts) {
    if (count > 1) duplicates.push(key + " (" + count + "x)");
  }
  assert.deepEqual(duplicates, [], "kunci duplikat akan diam-diam menimpa terjemahan");
  assert.ok(counts.size > 500, "jumlah kunci terlalu sedikit: " + counts.size);
});

test("kamus i18n tidak memiliki nilai kosong pada baris yang sama", function () {
  const body = dictSource();
  const emptyValue = /^[ \t]*"(?:[^"\\]|\\.)*"[ \t]*:[ \t]*""[ \t]*,?[ \t]*$/gm;
  const offenders = body.match(emptyValue) || [];
  assert.deepEqual(offenders, [], "ada terjemahan kosong");
});

test("modul i18n memetakan teks inti ke bahasa Inggris", function () {
  const window = {};
  const document = {
    readyState: "loading",
    addEventListener() {},
    documentElement: { setAttribute() {}, getAttribute() { return ""; } }
  };
  const sandbox = { window, document, console };
  vm.createContext(sandbox);
  vm.runInContext(SOURCE, sandbox, { filename: "js/i18n.js" });

  const I18n = window.AM.I18n;
  assert.ok(I18n && typeof I18n.translate === "function", "AM.I18n.translate tidak tersedia");
  assert.equal(I18n.translate("Pengaturan"), "Settings");
  assert.equal(I18n.translate("Perpustakaan"), "Library");
  assert.equal(I18n.translate("Lagu"), "Songs");
  assert.equal(
    I18n.translate(
      "Penyimpanan browser hampir penuh. Perubahan terbaru mungkin tidak tersimpan. Cadangkan data lalu kosongkan sebagian ruang, misalnya dengan menghapus lagu yang tidak dipakai."
    ),
    "Browser storage is almost full. Recent changes may not be saved. Back up your data, then free up some space, for example by deleting songs you no longer use."
  );
  // Teks yang tidak ada di kamus dikembalikan apa adanya.
  assert.equal(I18n.translate("Teks yang tidak ada di kamus"), "Teks yang tidak ada di kamus");
});
