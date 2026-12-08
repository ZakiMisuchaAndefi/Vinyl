// SPDX-License-Identifier: GPL-3.0-or-later
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function loadYoutube(options) {
  const opts = options || {};
  const health = opts.health || { engine: "proxy", innertube: true };
  const source = fs.readFileSync(path.join(__dirname, "..", "js", "youtube.js"), "utf8");
  const window = {
    location: {
      search: opts.search || "",
      hostname: opts.hostname || "localhost",
      origin: opts.origin || "http://127.0.0.1:41730"
    },
    API_BASE: "",
    setTimeout,
    clearTimeout,
    fetch: () =>
      Promise.resolve({
        ok: true,
        json: () => Promise.resolve(health)
      })
  };
  window.window = window;

  const context = vm.createContext({
    window,
    console,
    URL,
    URLSearchParams,
    AbortController,
    fetch: window.fetch,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval
  });
  vm.runInContext(source, context, { filename: "js/youtube.js" });
  return window.AM.Youtube;
}

const YT = loadYoutube();

// Objek hasil VM berasal dari realm lain; salin ke objek lokal agar
// deepStrictEqual membandingkan struktur, bukan prototipe.
function parsed(title, uploader) {
  const info = YT.parseTrackInfo(title, uploader);
  return { artist: info.artist, song: info.song };
}

test("judul dengan tanda hubung memisahkan artis dan lagu", () => {
  assert.deepEqual(parsed("Artist - Song", "Artist"), {
    artist: "Artist",
    song: "Song"
  });
});

test("judul dengan en dash dan em dash juga dipisah", () => {
  assert.deepEqual(parsed("Artist – Song", "Artist"), {
    artist: "Artist",
    song: "Song"
  });
  assert.deepEqual(parsed("Artist — Song", "Artist"), {
    artist: "Artist",
    song: "Song"
  });
});

test("judul dengan titik dua juga dipisah", () => {
  assert.deepEqual(parsed("Artist: Song", "Artist"), {
    artist: "Artist",
    song: "Song"
  });
});

test("urutan terbalik tetap dikenali dari nama uploader", () => {
  assert.deepEqual(parsed("Song - Artist", "Artist"), {
    artist: "Artist",
    song: "Song"
  });
});

test("akhiran official dibuang sebelum pemisahan", () => {
  assert.deepEqual(parsed("Artist - Song (Official Video)", "Artist"), {
    artist: "Artist",
    song: "Song"
  });
});

test("judul tanpa pemisah memakai nama uploader", () => {
  assert.deepEqual(parsed("Song", "Artist"), {
    artist: "Artist",
    song: "Song"
  });
});

test("karakter non-pemisah tidak memotong judul", () => {
  // Dulu regex berisi U+00F9 dan U+FFFD yang membuat judul seperti ini
  // terpotong secara tidak sengaja.
  assert.deepEqual(parsed("DJ ù Song", "Someone"), {
    artist: "Someone",
    song: "DJ ù Song"
  });
});

test("judul beraksen tetap dipisah dengan benar", () => {
  assert.deepEqual(parsed("Café - Song", "Café"), {
    artist: "Café",
    song: "Song"
  });
});

test("extractVideoId menerima ID dan beberapa bentuk tautan", () => {
  assert.equal(YT.extractVideoId("dQw4w9WgXcQ"), "dQw4w9WgXcQ");
  assert.equal(
    YT.extractVideoId("https://www.youtube.com/watch?v=dQw4w9WgXcQ"),
    "dQw4w9WgXcQ"
  );
  assert.equal(YT.extractVideoId("https://youtu.be/dQw4w9WgXcQ"), "dQw4w9WgXcQ");
  assert.equal(YT.extractVideoId("bukan tautan"), null);
});

test("fallbackToIframe memindahkan mesin ke iframe untuk sisa sesi", async () => {
  const YT2 = loadYoutube({
    hostname: "vinyl.example",
    origin: "https://vinyl.example",
    health: { engine: "invidious", instance: "inv.example.com", innertube: true }
  });

  await YT2.checkLocalResolver();
  assert.equal(YT2.getStreamEngine(), "invidious");
  assert.equal(YT2.getInvidiousHost(), "inv.example.com");
  assert.match(
    YT2.audioStreamUrl("dQw4w9WgXcQ"),
    /^https:\/\/inv\.example\.com\/latest_version\?/
  );

  assert.equal(YT2.fallbackToIframe(), true);
  assert.equal(YT2.getStreamEngine(), "iframe");
  assert.equal(YT2.audioStreamUrl("dQw4w9WgXcQ"), "yt:dQw4w9WgXcQ");
  // Panggilan kedua tidak mengubah apa pun dan tidak memicu toast lagi.
  assert.equal(YT2.fallbackToIframe(), false);
});

test("web memulai dengan iframe resmi sebelum health selesai", () => {
  const YT2 = loadYoutube({
    hostname: "vinyl.example",
    origin: "https://vinyl.example",
    health: {
      engine: "invidious",
      instance: "inv.example.com",
      engines: { iframe: true, invidious: true, proxy: true },
      innertube: true
    }
  });
  assert.equal(YT2.getStreamEngine(), "iframe");
  assert.equal(YT2.audioStreamUrl("dQw4w9WgXcQ"), "yt:dQw4w9WgXcQ");
  // Sebelum health menjawab, web tidak menjanjikan unduhan.
  assert.equal(YT2.canDownload(), false);
});

test("override engine diabaikan saat kebijakan web ketat menolaknya", async () => {
  const YT2 = loadYoutube({
    search: "?engine=proxy",
    hostname: "vinyl.example",
    origin: "https://vinyl.example",
    health: {
      engine: "iframe",
      instance: null,
      downloads: false,
      sourcePolicy: "official-only",
      engines: { iframe: true, invidious: false, proxy: false },
      innertube: true
    }
  });

  await YT2.checkLocalResolver();
  assert.equal(YT2.getStreamEngine(), "iframe");
  assert.equal(YT2.audioStreamUrl("dQw4w9WgXcQ"), "yt:dQw4w9WgXcQ");
  assert.equal(YT2.canDownload(), false);
  assert.equal(YT2.getSourcePolicy(), "official-only");
});

test("override engine dipakai saat kebijakan mengizinkannya", async () => {
  const YT2 = loadYoutube({
    search: "?engine=proxy",
    hostname: "vinyl.example",
    origin: "https://vinyl.example",
    health: {
      engine: "invidious",
      instance: "inv.example.com",
      downloads: true,
      sourcePolicy: "unverified-allowed",
      engines: { iframe: true, invidious: true, proxy: true },
      innertube: true
    }
  });

  await YT2.checkLocalResolver();
  assert.equal(YT2.getStreamEngine(), "proxy");
  assert.equal(YT2.canDownload(), true);
  assert.equal(YT2.getSourcePolicy(), "unverified-allowed");
  assert.match(
    YT2.audioStreamUrl("dQw4w9WgXcQ"),
    /^\/api\/stream\?id=dQw4w9WgXcQ&quality=/
  );
});
