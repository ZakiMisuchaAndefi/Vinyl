// SPDX-License-Identifier: GPL-3.0-or-later
// Regresi untuk keluhan "tidak ada lagu yang bisa diputar" setelah
// pembaruan: halaman tidak boleh berjalan dengan campuran kode lama/baru,
// dan tombol putar tidak boleh diam menunggu pemuatan yang menggantung.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const SW = fs.readFileSync(path.join(ROOT, "sw.js"), "utf8");
const INDEX = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
const BOOTSTRAP = fs.readFileSync(path.join(ROOT, "js", "sw-bootstrap.js"), "utf8");
const PLAYER = fs.readFileSync(path.join(ROOT, "js", "player.js"), "utf8");

test("service worker menyajikan JS/CSS dengan network-first", function () {
  assert.match(SW, /function isCodeAsset\(url\)/);
  assert.match(SW, /networkFirstCode\(request\)/);
  assert.match(SW, /url\.pathname\.startsWith\("\/js\/"\)/);
  assert.match(SW, /url\.pathname\.startsWith\("\/css\/"\)/);
});

test("halaman memuat ulang sekali saat service worker baru mengambil alih", function () {
  // Berkas bootstrap baru selalu diambil dari versi terbaru, berbeda dengan
  // app.js yang bisa tersaji dari cache service worker versi lama.
  assert.match(INDEX, /<script src="\/js\/sw-bootstrap\.js" defer><\/script>/);
  assert.match(BOOTSTRAP, /navigator\.serviceWorker\.controller/);
  assert.match(BOOTSTRAP, /"controllerchange"/);
  assert.match(BOOTSTRAP, /window\.location\.reload\(\)/);
  // Hanya satu kali: pendengar tidak boleh memicu reload berulang.
  assert.match(BOOTSTRAP, /if \(reloading\) return;/);
  assert.ok(
    INDEX.indexOf("/js/sw-bootstrap.js") < INDEX.indexOf("/js/app.js"),
    "bootstrap harus dimuat sebelum app.js"
  );
});

test("tombol putar memuat ulang trek bila pemuatan menggantung", function () {
  assert.match(PLAYER, /const LOAD_WATCHDOG_MS = \d+;/);
  assert.match(PLAYER, /state\.loadStartedAt = Date\.now\(\);/);
  assert.match(PLAYER, /Date\.now\(\) - state\.loadStartedAt > LOAD_WATCHDOG_MS/);
});

test("metadata format diminta saat trek dimuat, bukan hanya saat berbunyi", function () {
  // Satu panggilan di event "playing", satu lagi tepat setelah audio.src
  // disetel agar lagu yang dipulihkan dalam keadaan jeda tidak berchip
  // "Mendeteksi." selamanya.
  const calls = PLAYER.match(/refreshFormat\(trackId, token\)/g) || [];
  assert.ok(calls.length >= 2, "refreshFormat harus dipanggil saat memuat dan saat berbunyi");
});
