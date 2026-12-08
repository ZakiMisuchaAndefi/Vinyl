// SPDX-License-Identifier: GPL-3.0-or-later
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const SOURCE = fs.readFileSync(
  path.join(__dirname, "..", "js", "wrapped-card.js"),
  "utf8"
);

function boot(options) {
  const opts = options || {};
  const window = {};
  const sandbox = { window, console };
  vm.createContext(sandbox);
  vm.runInContext(SOURCE, sandbox, { filename: "js/wrapped-card.js" });
  if (opts.i18n) window.AM.I18n = opts.i18n;
  return window.AM.WrappedCard;
}

function track(id, title, artist, album, plays) {
  return { id, title, artist, album, plays, seconds: 120 };
}

function report(overrides) {
  const base = {
    year: 2026,
    activeDays: 12,
    uniqueTracks: 6,
    totals: { plays: 24, completions: 18, skips: 4, seconds: 7200 },
    listenedMinutes: 120,
    completionRate: 82,
    months: [],
    topTracks: [
      track("a", "Satu", "Artis A", "Album A", 9),
      track("b", "Dua", "Artis B", "Album B", 8),
      track("c", "Tiga", "Artis C", "Album C", 7),
      track("d", "Empat", "Artis D", "Album D", 6),
      track("e", "Lima", "Artis E", "Album E", 5),
      track("f", "Enam", "Artis F", "Album F", 4)
    ],
    topArtists: [],
    topAlbums: []
  };
  return Object.assign(base, overrides || {});
}

test("kartu Wrapped berisi tahun, ringkasan, dan maksimal lima trek", function () {
  const Card = boot();
  const svg = Card.build(report());
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.match(svg, /width="1080" height="1350"/);
  assert.match(svg, />2026</);
  assert.match(svg, /120 menit mendengarkan/);
  assert.match(svg, /Trek teratas/);
  assert.match(svg, /Vinyl · hanya di perangkat ini/);
  assert.equal((svg.match(/<rect x="\d+" y="548" width="280" height="138"/g) || []).length, 3);
  // Lima trek pertama saja; trek keenam tidak digambar.
  assert.match(svg, />Lima</);
  assert.ok(!/>Enam</.test(svg));
});

test("teks pengguna di-escape dan karakter kendali dibuang", function () {
  const Card = boot();
  const svg = Card.build(
    report({
      topTracks: [
        track("x", 'A & <B> "C" \'D\' \u0000', "Artis & <Rek>", "", 2)
      ]
    })
  );
  assert.ok(!/<B>/.test(svg), "tag dari data pengguna tidak boleh menjadi markup");
  assert.match(svg, /A &amp; &lt;B&gt; &quot;C&quot; &apos;D&apos;/);
  assert.match(svg, /Artis &amp; &lt;Rek&gt;/);
  assert.ok(!/\u0000/.test(svg));
});

test("judul yang panjang dipotong dengan elipsis", function () {
  const Card = boot();
  const long = "Judul yang sangat panjang sekali ".repeat(4).trim();
  const svg = Card.build(
    report({ topTracks: [track("long", long, "Artis", "Album", 1)] })
  );
  assert.match(svg, /…</);
  assert.ok(!svg.includes(long));
});

test("laporan kosong tetap menghasilkan kartu yang sah", function () {
  const Card = boot();
  const svg = Card.build({
    year: 2025,
    activeDays: 0,
    uniqueTracks: 0,
    totals: { plays: 0, completions: 0, skips: 0, seconds: 0 },
    listenedMinutes: 0,
    topTracks: []
  });
  assert.match(svg, />2025</);
  assert.match(svg, /0 putaran/);
  assert.match(svg, /Belum ada trek yang diputar\./);
  assert.equal((svg.match(/<svg/g) || []).length, 1);
  assert.equal((svg.match(/<\/svg>/g) || []).length, 1);
});

test("detik dipakai saat total masih di bawah satu menit", function () {
  const Card = boot();
  const svg = Card.build(
    report({
      listenedMinutes: 0,
      totals: { plays: 1, completions: 1, skips: 0, seconds: 42 }
    })
  );
  assert.match(svg, /42 detik mendengarkan/);
});

test("label kartu memakai terjemahan bila tersedia", function () {
  const Card = boot({
    i18n: {
      translate(value) {
        const map = {
          "Trek teratas": "Top tracks",
          "Hari aktif": "Active days",
          "Trek unik": "Unique tracks",
          "Rekap tahunan": "Yearly recap",
          "hanya di perangkat ini": "on this device only",
          "Vinyl · hanya di perangkat ini": "Vinyl · on this device only"
        };
        return map[value] || value;
      }
    }
  });
  const svg = Card.build(report());
  assert.match(svg, />Top tracks</);
  assert.match(svg, />Active days</);
  assert.match(svg, />Unique tracks</);
  assert.match(svg, />Vinyl · on this device only</);
});

test("nama berkas memakai tahun dan bisa ditimpa", function () {
  const Card = boot();
  assert.equal(Card.filename(report()), "vinyl-wrapped-2026.png");
  assert.equal(
    Card.filename(report(), { filename: "kartu.png" }),
    "kartu.png"
  );
});

test("unduh menolak dengan jelas saat bukan browser", async function () {
  const Card = boot();
  await assert.rejects(
    Card.download(report()),
    /hanya tersedia di browser/
  );
});

function bootBrowser(options) {
  const opts = options || {};
  const state = { shared: null, clicks: 0 };
  const nav = opts.navigator;
  const sandbox = {
    window: {},
    console,
    setTimeout() {
      return 0;
    },
    Blob,
    File,
    navigator: nav,
    URL: {
      createObjectURL() {
        return "blob:wrapped-card";
      },
      revokeObjectURL() {}
    },
    Image: class FakeImage {
      set src(value) {
        this._src = value;
        Promise.resolve().then(() => {
          if (opts.failImage) this.onerror();
          else this.onload();
        });
      }
    },
    document: {
      createElement(tag) {
        if (tag === "canvas") {
          return {
            width: 0,
            height: 0,
            getContext() {
              return { drawImage() {} };
            },
            toBlob(callback) {
              callback(new Blob(["png"], { type: "image/png" }));
            }
          };
        }
        if (tag === "a") {
          return {
            style: {},
            click() {
              state.clicks += 1;
            }
          };
        }
        return {};
      },
      body: { appendChild() {}, removeChild() {} }
    }
  };
  vm.createContext(sandbox);
  vm.runInContext(SOURCE, sandbox, { filename: "js/wrapped-card.js" });
  return { Card: sandbox.window.AM.WrappedCard, state };
}

test("canShare menghormati dukungan berbagi berkas", function () {
  assert.equal(boot().canShare(), false);
  const unsupported = bootBrowser({
    navigator: {
      share() {},
      canShare() {
        return false;
      }
    }
  });
  assert.equal(unsupported.Card.canShare(), false);
  const supported = bootBrowser({
    navigator: {
      share() {},
      canShare() {
        return true;
      }
    }
  });
  assert.equal(supported.Card.canShare(), true);
});

test("bagikan mengirim berkas PNG lewat navigator.share", async function () {
  let shared = null;
  const nav = {
    canShare() {
      return true;
    },
    share(data) {
      shared = data;
      return Promise.resolve();
    }
  };
  const { Card, state } = bootBrowser({ navigator: nav });
  const result = await Card.share(report());
  assert.equal(result.shared, true);
  assert.equal(result.format, "png");
  assert.equal(shared.files.length, 1);
  assert.equal(shared.files[0].name, "vinyl-wrapped-2026.png");
  assert.equal(shared.files[0].type, "image/png");
  assert.match(shared.title, /Wrapped 2026/);
  assert.equal(state.clicks, 0, "tidak ada unduhan saat berbagi berhasil");
});

test("bagikan jatuh ke unduhan bila berbagi berkas tidak didukung", async function () {
  let called = 0;
  const nav = {
    canShare() {
      return false;
    },
    share() {
      called += 1;
      return Promise.resolve();
    }
  };
  const { Card, state } = bootBrowser({ navigator: nav });
  const result = await Card.share(report());
  assert.equal(result.shared, false);
  assert.equal(result.fallback, true);
  assert.equal(result.format, "png");
  assert.equal(called, 0, "navigator.share tidak dipanggil tanpa dukungan berkas");
  assert.equal(state.clicks, 1);
});

test("berbagi yang dibatalkan pengguna tidak memicu unduhan atau error", async function () {
  const nav = {
    canShare() {
      return true;
    },
    share() {
      const error = new Error("dibatalkan");
      error.name = "AbortError";
      return Promise.reject(error);
    }
  };
  const { Card, state } = bootBrowser({ navigator: nav });
  const result = await Card.share(report());
  assert.equal(result.cancelled, true);
  assert.equal(state.clicks, 0);
});

test("bagikan memakai unduhan SVG bila render PNG gagal", async function () {
  const nav = {
    canShare() {
      return true;
    },
    share() {
      return Promise.resolve();
    }
  };
  const { Card, state } = bootBrowser({ navigator: nav, failImage: true });
  const result = await Card.share(report());
  assert.equal(result.shared, false);
  assert.equal(result.format, "svg");
  assert.equal(result.filename, "vinyl-wrapped-2026.svg");
  assert.equal(state.clicks, 1);
});
