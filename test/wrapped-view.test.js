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

function months() {
  return Array.from({ length: 12 }, function (_, index) {
    return {
      month: index + 1,
      plays: index,
      completions: 0,
      skips: 0,
      seconds: index * 60
    };
  });
}

function boot(options) {
  const opts = options || {};
  const container = { innerHTML: "" };
  const window = {};
  const document = {
    getElementById() {
      return null;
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

  const calls = [];
  const years = opts.years || [2026];
  AM.WrappedCard = {
    download() {},
    share() {},
    canShare() {
      return opts.share !== false;
    }
  };
  AM.Wrapped = {
    availableYears() {
      return years;
    },
    report(year) {
      calls.push(year);
      if (opts.empty) {
        return {
          year,
          activeDays: 0,
          uniqueTracks: 0,
          totals: { plays: 0, completions: 0, skips: 0, seconds: 0 },
          listenedMinutes: 0,
          completionRate: null,
          months: months(),
          topTracks: [],
          topArtists: [],
          topAlbums: []
        };
      }
      return {
        year,
        activeDays: 12,
        uniqueTracks: 3,
        totals: { plays: 9, completions: 5, skips: 2, seconds: 7200 },
        listenedMinutes: 120,
        completionRate: 71,
        months: months(),
        topTracks: [
          {
            id: "track-1",
            provider: "local",
            title: PAYLOAD,
            artist: "Artis Satu",
            album: "Album Satu",
            plays: 4,
            completions: 2,
            skips: 1,
            seconds: 3000,
            days: 3
          }
        ],
        topArtists: [
          { name: "Artis Satu", plays: 4, seconds: 3000, tracks: 1 }
        ],
        topAlbums: [
          {
            name: "Album Satu",
            artist: "Artis Satu",
            plays: 4,
            seconds: 3000,
            tracks: 1
          }
        ]
      };
    },
    compare(year) {
      if (typeof opts.compare === "function") return opts.compare(year);
      return opts.compare || null;
    }
  };

  vm.runInContext(VIEWS_SOURCE, sandbox, { filename: "js/views.js" });
  return { AM, container, calls };
}

function render(options, route) {
  const booted = boot(options);
  const result = booted.AM.Views.render(
    booted.container,
    route || { name: "wrapped", params: {}, query: {} }
  );
  return { result, html: booted.container.innerHTML, calls: booted.calls };
}

test("halaman Wrapped menampilkan ringkasan, 12 bulan, dan peringkat", function () {
  const { result, html } = render();
  assert.equal(result.title, "Wrapped");
  assert.match(html, /class="wrapped-hero"/);
  assert.match(html, /2026/);
  assert.match(html, /120 menit/);
  assert.match(html, /Trek teratas/);
  assert.match(html, /Artis teratas/);
  assert.match(html, /Album teratas/);
  assert.equal((html.match(/class="wrapped-month"/g) || []).length, 12);
  assert.equal((html.match(/class="wrapped-stat"/g) || []).length, 5);
});

test("halaman Wrapped memilih tahun dari query dan menyediakan chip tahun", function () {
  const { html, calls } = render(
    { years: [2026, 2025] },
    { name: "wrapped", params: {}, query: { year: "2025" } }
  );
  assert.deepEqual(calls, [2025]);
  assert.match(html, /href="\/wrapped\?year=2026"/);
  assert.match(html, /href="\/wrapped\?year=2025"/);
  assert.match(html, /class="wrapped-year is-active"[^>]*aria-current="page">2025/);
});

test("tahun yang tidak tersedia jatuh ke tahun terbaru", function () {
  const { calls } = render(
    { years: [2026, 2025] },
    { name: "wrapped", params: {}, query: { year: "1999" } }
  );
  assert.deepEqual(calls, [2026]);
});

test("judul trek dari data pengguna di-escape dan ditandai agar tidak diterjemahkan", function () {
  const { html } = render();
  assert.ok(!/<img\s+src=x/i.test(html), "payload tidak boleh menjadi markup aktif");
  assert.match(html, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);
  assert.match(html, /<strong data-i18n-skip>&lt;img/);
  // Sub artis adalah teks antarmuka (jumlah lagu), jadi tetap diterjemahkan.
  assert.match(html, /<small>1 lagu<\/small>/);
});

test("hanya peringkat trek yang bisa diklik untuk diputar", function () {
  const { html } = render();
  assert.equal((html.match(/data-action="wrapped-play"/g) || []).length, 1);
  assert.match(
    html,
    /class="wrapped-rank is-playable" data-action="wrapped-play" data-track-id="track-1"/
  );
  assert.match(html, /role="button" tabindex="0" title="Putar lagu"/);
});

test("halaman Wrapped menyediakan tombol unduh kartu saat ada data", function () {
  const { html } = render();
  assert.match(html, /data-action="wrapped-card"/);
  assert.match(html, /Unduh kartu/);
  const empty = render({ empty: true }).html;
  assert.ok(!/data-action="wrapped-card"/.test(empty));
});

test("tombol bagikan hanya muncul bila berbagi berkas didukung", function () {
  const supported = render().html;
  assert.match(supported, /data-action="wrapped-share"/);
  assert.match(supported, />Bagikan</);
  const unsupported = render({ share: false }).html;
  assert.ok(!/data-action="wrapped-share"/.test(unsupported));
  assert.match(unsupported, /data-action="wrapped-card"/);
});

test("halaman Wrapped menampilkan keadaan kosong saat belum ada data", function () {
  const { html } = render({ empty: true });
  assert.match(html, /Wrapped belum tersedia/);
  assert.ok(!/class="wrapped-hero"/.test(html));
  assert.ok(!/class="wrapped-months"/.test(html));
});

test("detik ditampilkan saat total masih di bawah satu menit", function () {
  const { AM, container } = boot();
  const original = AM.Wrapped.report;
  AM.Wrapped.report = function (year) {
    const report = original(year);
    report.totals.seconds = 42;
    report.listenedMinutes = 1;
    return report;
  };
  AM.Views.render(container, { name: "wrapped", params: {}, query: {} });
  assert.match(container.innerHTML, /42 detik mendengarkan/);
  assert.match(container.innerHTML, /42 detik/);
});

function comparison() {
  return {
    year: 2026,
    previousYear: 2025,
    hasPrevious: true,
    delta: { minutes: 30, plays: -2, uniqueTracks: 1, activeDays: 0 },
    tracks: [
      {
        id: "track-1",
        rank: 1,
        previousRank: 3,
        change: 2,
        isNew: false,
        title: PAYLOAD,
        artist: "Artis Satu"
      },
      {
        id: "track-2",
        rank: 2,
        previousRank: null,
        change: null,
        isNew: true,
        title: "Lagu Baru",
        artist: "Artis Dua"
      }
    ],
    previous: {
      listenedMinutes: 90,
      activeDays: 12,
      uniqueTracks: 2,
      totals: { plays: 11 }
    }
  };
}

test("panel perbandingan menampilkan selisih dan pergerakan peringkat", function () {
  const { html } = render({ compare: comparison() });
  assert.match(html, /Dibanding tahun lalu/);
  assert.match(html, /class="wrapped-compare"/);
  assert.match(html, /2025 · hanya di perangkat ini/);
  assert.match(html, /\+30 menit/);
  assert.match(html, /-2 putaran/);
  assert.match(html, /Tidak berubah/);
  assert.match(html, /Tahun lalu/);
  assert.equal((html.match(/class="wrapped-compare__track"/g) || []).length, 2);
  assert.match(html, /Naik 2/);
  assert.match(html, />Baru</);
  assert.ok(!/<img\s+src=x/i.test(html), "payload tidak boleh menjadi markup aktif");
  assert.match(html, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);
});

test("panel perbandingan disembunyikan tanpa data tahun sebelumnya", function () {
  const hidden = render({
    compare: {
      year: 2026,
      previousYear: 2025,
      hasPrevious: false,
      delta: { minutes: 0, plays: 0, uniqueTracks: 0, activeDays: 0 },
      tracks: [],
      previous: { listenedMinutes: 0, activeDays: 0, uniqueTracks: 0, totals: { plays: 0 } }
    }
  }).html;
  assert.ok(!/wrapped-compare/.test(hidden));
  assert.ok(!/Dibanding tahun lalu/.test(hidden));
});
