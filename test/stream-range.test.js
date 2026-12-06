// SPDX-License-Identifier: GPL-3.0-or-later
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { CHUNK, buildRange } = require("../api/_range");

const MIB = 1024 * 1024;

test("permintaan tanpa Range mengambil potongan pertama 1 MB", function () {
  const result = buildRange("", 10 * MIB);
  assert.equal(CHUNK, MIB);
  assert.equal(result.range, "bytes=0-" + (MIB - 1));
});

test("Range terbuka 0- tetap dibatasi 1 MB", function () {
  const result = buildRange("bytes=0-", 10 * MIB);
  assert.equal(result.range, "bytes=0-" + (MIB - 1));
});

test("Range eksplisit yang lebih besar dipotong ke 1 MB", function () {
  const result = buildRange("bytes=0-5000000", 10 * MIB);
  assert.equal(result.start, 0);
  assert.equal(result.end, MIB - 1);
});

test("potongan berikutnya mulai tepat setelah 1 MB", function () {
  const result = buildRange("bytes=" + MIB + "-" + (2 * MIB - 1), 10 * MIB);
  assert.equal(result.start, MIB);
  assert.equal(result.end, 2 * MIB - 1);
  assert.equal(result.range, "bytes=" + MIB + "-" + (2 * MIB - 1));
});

test("suffix range memakai N byte terakhir dan tetap dibatasi", function () {
  const small = buildRange("bytes=-100", 1000);
  assert.equal(small.range, "bytes=900-999");

  const large = buildRange("bytes=-2000000", 10 * MIB);
  assert.equal(large.start, 10 * MIB - MIB);
  assert.equal(large.end, 10 * MIB - 1);
});

test("suffix range tanpa ukuran total diteruskan apa adanya", function () {
  assert.equal(buildRange("bytes=-500", NaN).range, "bytes=-500");
});

test("awal melewati ukuran berkas ditandai tidak valid (416)", function () {
  const result = buildRange("bytes=1000-", 500);
  assert.equal(result.invalid, true);
  assert.equal(result.total, 500);
});

test("ukuran total kecil tidak melewati akhir berkas", function () {
  const result = buildRange("bytes=0-", 500);
  assert.equal(result.range, "bytes=0-499");
});
