// SPDX-License-Identifier: GPL-3.0-or-later
const { test } = require("node:test");
const assert = require("node:assert/strict");

const { scoreCandidate, slug } = require("../api/_lossless");

test("slug menormalkan aksen dan tanda baca", () => {
  assert.equal(slug("Café del Mar (Live)"), "cafe del mar");
  assert.equal(slug("  Artist — Song  "), "artist song");
});

test("kandidat dengan judul dan artis sama mendapat skor positif", () => {
  const score = scoreCandidate(
    { title: "Example Song", artist: "Example Artist", duration: 201000 },
    { title: "Example Song", artist: "Example Artist", duration: 200 }
  );
  assert.ok(score > 0, "skor harus positif, diterima: " + score);
});

test("artis berbeda ditolak", () => {
  const score = scoreCandidate(
    { title: "Example Song", artist: "Artis Lain", duration: 200000 },
    { title: "Example Song", artist: "Example Artist", duration: 200 }
  );
  assert.equal(score, -Infinity);
});

test("judul berbeda ditolak", () => {
  const score = scoreCandidate(
    { title: "Lagu Lain", artist: "Example Artist", duration: 200000 },
    { title: "Example Song", artist: "Example Artist", duration: 200 }
  );
  assert.equal(score, -Infinity);
});

test("versi live tidak dicocokkan dengan versi studio", () => {
  const score = scoreCandidate(
    { title: "Example Song (Live)", artist: "Example Artist", duration: 200000 },
    { title: "Example Song", artist: "Example Artist", duration: 200 }
  );
  assert.equal(score, -Infinity);
});

test("selisih durasi terlalu besar ditolak", () => {
  const score = scoreCandidate(
    { title: "Example Song", artist: "Example Artist", duration: 220000 },
    { title: "Example Song", artist: "Example Artist", duration: 200 }
  );
  assert.equal(score, -Infinity);
});

test("ISRC yang sama menang walau judul berbeda", () => {
  const score = scoreCandidate(
    { isrc: "us-abc-12-34567", title: "Judul Berbeda" },
    { isrc: "USABC1234567", title: "Example Song" }
  );
  assert.equal(score, 400);
});
