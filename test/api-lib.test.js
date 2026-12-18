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

test("rankAudioFormats mengurutkan WebM/Opus lebih dulu dan tetap menyediakan kandidat cadangan", () => {
  const formats = [
    {
      itag: 140,
      mimeType: 'audio/mp4; codecs="mp4a.40.2"',
      bitrate: 128000,
      url: "https://rr1---sn-a.googlevideo.com/videoplayback?itag=140"
    },
    {
      itag: 251,
      mimeType: 'audio/webm; codecs="opus"',
      bitrate: 160000,
      url: "https://rr1---sn-a.googlevideo.com/videoplayback?itag=251"
    },
    {
      itag: 249,
      mimeType: 'audio/webm; codecs="opus"',
      bitrate: 50000,
      url: "https://rr1---sn-a.googlevideo.com/videoplayback?itag=249"
    },
    {
      itag: 999,
      mimeType: "audio/webm",
      bitrate: 200000,
      url: "https://evil.example/audio.webm"
    }
  ];

  const high = lib.rankAudioFormats(formats, "high");
  assert.deepEqual(
    high.map((f) => f.itag),
    [251, 249, 140]
  );

  const low = lib.rankAudioFormats(formats, "low");
  assert.equal(low[0].itag, 249);
  assert.equal(low.length, 3);
});
