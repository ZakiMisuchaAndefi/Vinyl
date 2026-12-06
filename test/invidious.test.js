// SPDX-License-Identifier: GPL-3.0-or-later
const { test } = require("node:test");
const assert = require("node:assert/strict");

const { parseHosts, resolveInstances, DEFAULT_HOSTS } = require("../api/_invidious");

test("parseHosts menerima host polos, skema, dan pemisah campuran", function () {
  assert.deepEqual(parseHosts("a.example,b.example;c.example d.example"), [
    "a.example",
    "b.example",
    "c.example",
    "d.example"
  ]);
  assert.deepEqual(parseHosts("https://invidious.example"), ["invidious.example"]);
  assert.deepEqual(parseHosts("https://invidious.example/"), ["invidious.example"]);
});

test("parseHosts membuang duplikat, entri kosong, dan nilai tidak valid", function () {
  assert.deepEqual(
    parseHosts("a.example, A.EXAMPLE , ,bad/host,https://a.example,ok.example:8443"),
    ["a.example", "ok.example:8443"]
  );
  assert.deepEqual(parseHosts(""), []);
  assert.deepEqual(parseHosts(undefined), []);
});

test("parseHosts menolak host dengan protokol ganda atau karakter asing", function () {
  assert.deepEqual(parseHosts("ftp://a.example"), []);
  assert.deepEqual(parseHosts("a.example?x=1"), []);
  assert.deepEqual(parseHosts("http://"), []);
});

test("resolveInstances memakai env bila valid, selain itu bawaan", function () {
  assert.deepEqual(resolveInstances(""), DEFAULT_HOSTS);
  assert.deepEqual(resolveInstances("   "), DEFAULT_HOSTS);
  assert.deepEqual(resolveInstances("saya.example"), ["saya.example"]);
  // Env tidak valid tidak boleh menghasilkan daftar kosong.
  assert.deepEqual(resolveInstances("bad/host"), DEFAULT_HOSTS);
});
