// SPDX-License-Identifier: GPL-3.0-or-later
const { test } = require("node:test");
const assert = require("node:assert/strict");

const lib = require("../api/_lib");

test("ID hanya menerima 11 karakter video YouTube", () => {
  assert.equal(lib.ID.test("dQw4w9WgXcQ"), true);
  assert.equal(lib.ID.test("dQw4w9WgXc"), false);
  assert.equal(lib.ID.test("dQw4w9WgXcQQ"), false);
  assert.equal(lib.ID.test("dQw4w9WgXc!"), false);
});

test("qualityOf memetakan nilai tidak dikenal ke best", () => {
  for (const value of ["low", "medium", "high", "best", "flac"]) {
    assert.equal(lib.qualityOf(value), value);
  }
  assert.equal(lib.qualityOf("ultra"), "best");
  assert.equal(lib.qualityOf(""), "best");
  assert.equal(lib.qualityOf(undefined), "best");
});

test("isAllowed hanya menerima HTTPS Google Video", () => {
  assert.equal(
    lib.isAllowed("https://rr1---sn-abc.googlevideo.com/videoplayback?expire=1"),
    true
  );
  assert.equal(lib.isAllowed("https://googlevideo.com/videoplayback"), true);
  assert.equal(lib.isAllowed("http://rr1---sn-abc.googlevideo.com/videoplayback"), false);
  assert.equal(lib.isAllowed("https://evil.example/googlevideo.com"), false);
  assert.equal(lib.isAllowed("https://notgooglevideo.com/videoplayback"), false);
  assert.equal(lib.isAllowed("bukan-url"), false);
  assert.equal(lib.isAllowed(""), false);
});
