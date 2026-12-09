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

test("teks halaman Wrapped diterjemahkan", function () {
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
  assert.equal(I18n.translate("Rekap mendengarkan"), "Listening recap");
  assert.equal(I18n.translate("Trek teratas"), "Top tracks");
  assert.equal(I18n.translate("Artis teratas"), "Top artists");
  assert.equal(I18n.translate("Album teratas"), "Top albums");
  assert.equal(I18n.translate("Hari aktif"), "Active days");
  assert.equal(I18n.translate("120 menit mendengarkan"), "120 minutes listened");
  assert.equal(I18n.translate("1 menit mendengarkan"), "1 minute listened");
  assert.equal(I18n.translate("42 detik mendengarkan"), "42 seconds listened");
  assert.equal(I18n.translate("12 hari aktif"), "12 active days");
  assert.equal(
    I18n.translate("2026 · hanya di perangkat ini"),
    "2026 · on this device only"
  );
  assert.equal(I18n.translate("12 menit · 4 putaran"), "12 minutes · 4 plays");
  assert.equal(I18n.translate("Dibanding tahun lalu"), "Compared to last year");
  assert.equal(I18n.translate("Tahun lalu"), "Last year");
  assert.equal(I18n.translate("Pergerakan peringkat"), "Rank movement");
  assert.equal(I18n.translate("+30 menit"), "+30 minutes");
  assert.equal(I18n.translate("-2 putaran"), "-2 plays");
  assert.equal(I18n.translate("+1 hari aktif"), "+1 active day");
  assert.equal(I18n.translate("-3 lagu"), "-3 songs");
  assert.equal(I18n.translate("Naik 2"), "Up 2");
  assert.equal(I18n.translate("Turun 3"), "Down 3");
  assert.equal(I18n.translate("Tetap"), "No change");
  assert.equal(I18n.translate("Baru"), "New");
  assert.equal(I18n.translate("Tidak berubah"), "No change");
});
