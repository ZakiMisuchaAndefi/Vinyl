// SPDX-License-Identifier: GPL-3.0-or-later
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const UTILS_SOURCE = fs.readFileSync(path.join(ROOT, "js", "utils.js"), "utf8");
const VIEWS_SOURCE = fs.readFileSync(path.join(ROOT, "js", "views.js"), "utf8");

const PAYLOAD = '<img src=x onerror="alert(1)">';
const SCRIPT_PAYLOAD = '"><script>alert(2)</script>';
const ATTR_PAYLOAD = "' onmouseover='alert(3)";

function boot() {
  const container = { innerHTML: "" };
  const window = {};
  const document = {
    getElementById(id) {
      return id === "searchResults" ? container : null;
    },
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
    createElement() {
      return { style: {}, getContext() { return null; } };
    }
  };
  const sandbox = { window, document, navigator: { platform: "" }, console };
  vm.createContext(sandbox);
  vm.runInContext(UTILS_SOURCE, sandbox, { filename: "js/utils.js" });

  const AM = window.AM;
  AM.Player = { state: { currentId: "", isPlaying: false } };
  AM.Library = {
    state: { playlists: [] },
    getSetting() {
      return "";
    },
    trackArt(track) {
      return (track && track.art) || "";
    },
    albumArt(album) {
      return (album && album.art) || "";
    },
    artistArt(artist) {
      return (artist && artist.art) || "";
    },
    playlistArt(playlist) {
      return (playlist && playlist.art) || "";
    },
    coverURL() {
      return "";
    },
    playlistTracks() {
      return [];
    },
    genres() {
      return [];
    },
    artists() {
      return [];
    },
    allTracks() {
      return [];
    },
    albums() {
      return [];
    },
    search() {
      return { total: 0, tracks: [], albums: [], artists: [], playlists: [] };
    }
  };
  AM.Online = {
    snapshot() {
      return {
        query: "uji",
        status: "ready",
        results: [
          {
            id: "youtube:abc",
            title: PAYLOAD,
            artist: SCRIPT_PAYLOAD,
            duration: 212,
            provider: "youtube",
            providerLabel: ATTR_PAYLOAD,
            art: PAYLOAD,
            liked: false
          }
        ],
        error: "",
        hasMore: false,
        loadingMore: false
      };
    },
    isOnlineId() {
      return true;
    }
  };

  vm.runInContext(VIEWS_SOURCE, sandbox, { filename: "js/views.js" });
  return { AM, container };
}

function assertNoActiveMarkup(html, label) {
  assert.ok(!/<script/i.test(html), label + " tidak boleh memuat tag script");
  assert.ok(!/onerror="/i.test(html), label + " tidak boleh memuat handler onerror mentah");
  assert.ok(!/onmouseover='/i.test(html), label + " tidak boleh memuat handler onmouseover mentah");
  assert.ok(!/<img\s+src=x/i.test(html), label + " tidak boleh memuat img payload mentah");
}

test("esc dan highlight menetralkan payload HTML", function () {
  const { AM } = boot();
  assert.equal(AM.Utils.esc(PAYLOAD), "&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
  assert.equal(AM.Utils.esc(SCRIPT_PAYLOAD), "&quot;&gt;&lt;script&gt;alert(2)&lt;/script&gt;");

  const highlighted = AM.Utils.highlight(PAYLOAD, "img");
  assertNoActiveMarkup(highlighted, "highlight");
  assert.match(highlighted, /<mark>img<\/mark>/);
});

test("tracklist lokal meng-escape metadata lagu yang tidak tepercaya", function () {
  const { AM } = boot();
  const html = AM.Views.tracklist(
    [
      {
        id: "track:1",
        title: PAYLOAD,
        artist: SCRIPT_PAYLOAD,
        album: ATTR_PAYLOAD,
        artistKey: ATTR_PAYLOAD,
        albumKey: ATTR_PAYLOAD,
        duration: 180,
        trackNo: 1,
        art: PAYLOAD
      }
    ],
    { queue: { type: "songs" }, sortable: true, sort: "title" }
  );
  assertNoActiveMarkup(html, "tracklist");
  assert.match(html, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);
});

test("kartu album, artis, playlist, dan genre meng-escape nama", function () {
  const { AM } = boot();
  const cards = [
    AM.Views.albumCard({ key: ATTR_PAYLOAD, name: PAYLOAD, artist: SCRIPT_PAYLOAD, art: PAYLOAD }),
    AM.Views.artistCard({ key: ATTR_PAYLOAD, name: PAYLOAD, art: PAYLOAD, tracks: [], albumCount: 0 }),
    AM.Views.playlistCard({ id: ATTR_PAYLOAD, name: PAYLOAD, art: PAYLOAD }),
    AM.Views.genreTile({ name: PAYLOAD, count: 3 })
  ];
  cards.forEach(function (html, index) {
    assertNoActiveMarkup(html, "card #" + index);
  });
});

test("hasil pencarian YouTube meng-escape judul, artis, dan URL sampul", function () {
  const { AM, container } = boot();
  AM.Views.updateSearch("uji");
  assert.ok(container.innerHTML.length > 0, "hasil pencarian harus dirender");
  assertNoActiveMarkup(container.innerHTML, "pencarian YouTube");
  assert.match(container.innerHTML, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);
});

test("halaman Sering Diputar menampilkan aktivitas mendengarkan", function () {
  const { AM, container } = boot();
  AM.Library.tracksByAdded = function () {
    return [
      {
        id: "track:1",
        title: "Lagu",
        artist: "Artis",
        duration: 120,
        playCount: 2,
        liked: false
      }
    ];
  };
  AM.Activity = {
    dayKey() {
      return "2026-12-07";
    },
    summary() {
      const days = [];
      for (let index = 0; index < 7; index += 1) {
        days.push({
          date: "2026-12-07",
          plays: index === 6 ? 2 : 0,
          completions: index === 6 ? 1 : 0,
          skips: index === 6 ? 1 : 0
        });
      }
      return {
        days,
        totals: { plays: 2, completions: 1, skips: 1 },
        completionRate: 50
      };
    }
  };
  AM.Views.render(container, { name: "top" });
  assert.match(container.innerHTML, /Aktivitas mendengarkan/);
  assert.match(container.innerHTML, /Tingkat selesai/);
  assert.match(container.innerHTML, /50%/);
  assertNoActiveMarkup(container.innerHTML, "halaman Sering Diputar");
});

test("render halaman memakai escaping yang sama", function () {
  const { AM, container } = boot();
  AM.Library.getAlbum = function () {
    return {
      key: "album:1",
      name: PAYLOAD,
      artist: SCRIPT_PAYLOAD,
      artistKey: ATTR_PAYLOAD,
      art: PAYLOAD,
      tracks: [
        {
          id: "track:1",
          title: PAYLOAD,
          artist: SCRIPT_PAYLOAD,
          album: ATTR_PAYLOAD,
          duration: 90,
          liked: false
        }
      ],
      duration: 90,
      addedAt: 0
    };
  };
  AM.Views.render(container, { name: "album", params: { key: "album:1" } });
  assertNoActiveMarkup(container.innerHTML, "halaman album");
});


