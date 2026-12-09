// SPDX-License-Identifier: GPL-3.0-or-later
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const WRAPPED_SOURCE = fs.readFileSync(
  path.join(ROOT, "js", "wrapped.js"),
  "utf8"
);
const CONTRACTS_SOURCE = fs.readFileSync(
  path.join(ROOT, "js", "contracts.js"),
  "utf8"
);

const FIXED_NOW = new Date(2026, 11, 8, 9, 0, 0).getTime();
const DAY_ONE = new Date(2026, 11, 7, 10, 0, 0).getTime();
const DAY_TWO = new Date(2026, 11, 8, 9, 0, 0).getTime();
const PREV_DAY = new Date(2025, 11, 20, 10, 0, 0).getTime();

function FixedDate(...args) {
  return args.length ? new Date(...args) : new Date(FIXED_NOW);
}
FixedDate.prototype = Date.prototype;
FixedDate.now = function () {
  return FIXED_NOW;
};
FixedDate.parse = Date.parse;
FixedDate.UTC = Date.UTC;

function fakeStorage(initial) {
  const map = new Map(Object.entries(initial || {}));
  const storage = {
    failWrites: false,
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      if (storage.failWrites) {
        const error = new Error("quota penuh");
        error.name = "QuotaExceededError";
        throw error;
      }
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
    dump() {
      return Object.fromEntries(map);
    }
  };
  return storage;
}

function boot(options) {
  const opts = options || {};
  const window = { localStorage: opts.storage || fakeStorage() };
  const sandbox = {
    window,
    console,
    Date: opts.freeze === false ? Date : FixedDate
  };
  vm.createContext(sandbox);
  if (opts.contracts) {
    vm.runInContext(CONTRACTS_SOURCE, sandbox, { filename: "js/contracts.js" });
  }
  vm.runInContext(WRAPPED_SOURCE, sandbox, { filename: "js/wrapped.js" });
  const wrapped = window.AM.Wrapped;
  if (opts.library) window.AM.Library = opts.library;
  if (opts.storageHealth) window.AM.StorageHealth = opts.storageHealth;
  return { wrapped, window, storage: window.localStorage };
}

function track(overrides) {
  return Object.assign(
    {
      id: "track-1",
      title: "Lagu Satu",
      artist: "Artis Satu",
      album: "Album Satu",
      duration: 210
    },
    overrides || {}
  );
}

test("recordPlay menambah hitungan, detik, dan metadata pada hari yang sama", function () {
  const { wrapped } = boot();
  const first = wrapped.recordPlay(track(), { at: DAY_ONE, seconds: 120 });
  assert.equal(first.date, "2026-12-07");
  assert.equal(first.plays, 1);
  assert.equal(first.seconds, 120);
  assert.equal(first.title, "Lagu Satu");
  assert.equal(first.provider, "local");

  const later = DAY_ONE + 60 * 60 * 1000;
  const second = wrapped.recordPlay(track(), { at: later, seconds: 30 });
  assert.equal(second.plays, 2);
  assert.equal(second.seconds, 150);
  assert.equal(second.firstAt, DAY_ONE);
  assert.equal(second.lastAt, later);
});

test("recordCompletion dan recordSkip tidak saling menimpa", function () {
  const { wrapped } = boot();
  wrapped.recordCompletion(track(), { at: DAY_ONE });
  const entry = wrapped.recordSkip(track(), { at: DAY_ONE });
  assert.equal(entry.plays, 0);
  assert.equal(entry.completions, 1);
  assert.equal(entry.skips, 1);
  const report = wrapped.report(2026, { now: DAY_TWO });
  assert.equal(report.totals.completions, 1);
  assert.equal(report.totals.skips, 1);
});

test("record menolak trek tanpa id dan mengembalikan null untuk jenis asing", function () {
  const { wrapped } = boot();
  assert.equal(wrapped.recordPlay(null, { at: DAY_ONE }), null);
  assert.equal(wrapped.recordPlay({}, { at: DAY_ONE }), null);
  assert.equal(wrapped.recordPlay({ id: "   " }, { at: DAY_ONE }), null);
  assert.equal(wrapped.recordPlay(track(), { at: DAY_ONE }).plays, 1);
});

test("nama, id, dan karakter kontrol dibersihkan", function () {
  const { wrapped } = boot();
  const entry = wrapped.recordPlay(
    {
      id: "x".repeat(400),
      title: "judul\nbaru",
      artist: "a".repeat(400),
      album: "album\u0001satu",
      duration: 90
    },
    { at: DAY_ONE }
  );
  assert.equal(entry.id.length, 200);
  assert.equal(entry.title, "judul baru");
  assert.equal(entry.artist.length, 200);
  assert.equal(entry.album, "album satu");
});

test("provider diturunkan dari id atau provider eksplisit", function () {
  const { wrapped } = boot();
  assert.equal(
    wrapped.recordPlay({ id: "youtube:abc", title: "x" }, { at: DAY_ONE }).provider,
    "youtube"
  );
  assert.equal(
    wrapped.recordPlay({ id: "itunes:7", title: "y" }, { at: DAY_ONE }).provider,
    "itunes"
  );
  assert.equal(
    wrapped.recordPlay(
      { id: "bebas", title: "z", provider: "audius" },
      { at: DAY_ONE }
    ).provider,
    "audius"
  );
});

test("provider memakai AM.Contracts saat tersedia", function () {
  const { wrapped } = boot({ contracts: true });
  const entry = wrapped.recordPlay(
    { id: "audius:track-9", title: "Kontrak" },
    { at: DAY_ONE }
  );
  assert.equal(entry.provider, "audius");
});

test("report mengagregasi setahun penuh", function () {
  const { wrapped } = boot();
  wrapped.recordPlay(track({ id: "a", artist: "Sama", title: "A" }), {
    at: DAY_ONE,
    seconds: 120
  });
  wrapped.recordPlay(track({ id: "a", artist: "Sama", title: "A" }), {
    at: DAY_TWO,
    seconds: 180
  });
  wrapped.recordCompletion(track({ id: "a", artist: "Sama", title: "A" }), {
    at: DAY_TWO
  });
  wrapped.recordPlay(track({ id: "b", artist: "Lain", title: "B" }), {
    at: DAY_ONE
  });
  wrapped.recordSkip(track({ id: "b", artist: "Lain", title: "B" }), {
    at: DAY_ONE
  });

  const report = wrapped.report(2026, { now: DAY_TWO });
  assert.equal(report.year, 2026);
  assert.equal(report.activeDays, 2);
  assert.equal(report.uniqueTracks, 2);
  assert.equal(report.totals.plays, 3);
  assert.equal(report.totals.completions, 1);
  assert.equal(report.totals.skips, 1);
  assert.equal(report.totals.seconds, 300);
  assert.equal(report.listenedMinutes, 5);
  assert.equal(report.completionRate, 50);
  assert.equal(report.months[11].plays, 3);
  assert.equal(report.months[0].plays, 0);
  assert.equal(report.topTracks[0].id, "a");
  assert.equal(report.topTracks[0].plays, 2);
  assert.equal(report.topTracks[0].days, 2);
  assert.equal(report.topTracks[1].id, "b");
  assert.equal(report.topArtists[0].name, "Sama");
  assert.equal(report.topArtists[0].plays, 2);
  assert.equal(report.topArtists[0].tracks, 1);
});

test("report mengagregasi album teratas per artis", function () {
  const { wrapped } = boot();
  wrapped.recordPlay(
    track({ id: "a1", title: "A1", artist: "Sama", album: "Album X" }),
    { at: DAY_ONE, seconds: 120 }
  );
  wrapped.recordPlay(
    track({ id: "a2", title: "A2", artist: "Sama", album: "Album X" }),
    { at: DAY_TWO, seconds: 60 }
  );
  // Nama album sama tetapi artis berbeda harus menjadi entri terpisah.
  wrapped.recordPlay(
    track({ id: "b1", title: "B1", artist: "Lain", album: "Album X" }),
    { at: DAY_ONE, seconds: 30 }
  );
  // Album kosong tidak membuat peringkat palsu.
  wrapped.recordPlay(
    track({ id: "c1", title: "C1", artist: "Tanpa", album: "" }),
    { at: DAY_ONE }
  );

  const report = wrapped.report(2026, { now: DAY_TWO });
  assert.equal(report.topAlbums.length, 2);
  assert.equal(report.topAlbums[0].name, "Album X");
  assert.equal(report.topAlbums[0].artist, "Sama");
  assert.equal(report.topAlbums[0].plays, 2);
  assert.equal(report.topAlbums[0].seconds, 180);
  assert.equal(report.topAlbums[0].tracks, 2);
  assert.equal(report.topAlbums[1].artist, "Lain");
  assert.equal(report.topAlbums[1].plays, 1);
});

test("report memakai tahun sekarang untuk argumen kosong atau tidak valid", function () {
  const { wrapped } = boot();
  wrapped.recordPlay(track(), { at: DAY_TWO });
  assert.equal(wrapped.report().year, 2026);
  assert.equal(wrapped.report("bukan tahun").totals.plays, 1);
  assert.equal(wrapped.report(2026).totals.plays, 1);
});

test("availableYears mengurutkan tahun menurun", function () {
  const { wrapped } = boot();
  wrapped.recordPlay(track(), { at: DAY_TWO });
  assert.deepEqual(Array.from(wrapped.availableYears()), [2026]);
});

test("enforceLimits membuang hari di luar retensi", function () {
  const { wrapped } = boot();
  const days = {
    "2025-12-08": { a: { id: "a", plays: 1, firstAt: 1, lastAt: 1 } },
    "2025-12-09": { b: { id: "b", plays: 1, firstAt: 1, lastAt: 1 } },
    "2026-12-07": { c: { id: "c", plays: 1, firstAt: 1, lastAt: 1 } },
    "2026-12-08": { d: { id: "d", plays: 1, firstAt: 1, lastAt: 1 } }
  };
  const result = wrapped.enforceLimits(days, DAY_TWO);
  assert.deepEqual(Object.keys(result).sort(), [
    "2025-12-09",
    "2026-12-07",
    "2026-12-08"
  ]);
  assert.equal("2025-12-08" in result, false);
});

test("enforceLimits membatasi jumlah trek per hari sesuai opsi", function () {
  const { wrapped } = boot();
  const day = {};
  for (let index = 0; index < 10; index += 1) {
    day["t" + index] = {
      id: "t" + index,
      plays: 1,
      lastAt: index + 1,
      firstAt: index + 1
    };
  }
  const result = wrapped.enforceLimits(
    { "2026-12-08": day },
    DAY_TWO,
    { maxTracksPerDay: 3 }
  );
  const kept = Object.keys(result["2026-12-08"]);
  assert.equal(kept.length, 3);
  assert.deepEqual(kept.sort(), ["t7", "t8", "t9"]);
});

test("enforceLimits mengecilkan data sampai batas byte", function () {
  const { wrapped } = boot();
  const day = {};
  for (let index = 0; index < 20; index += 1) {
    day["t" + index] = {
      id: "t" + index,
      plays: 1,
      title: "judul panjang ".repeat(10),
      lastAt: index + 1,
      firstAt: index + 1
    };
  }
  const result = wrapped.enforceLimits(
    { "2026-12-08": day },
    DAY_TWO,
    { maxBytes: 400 }
  );
  const bytes = Buffer.byteLength(JSON.stringify(result), "utf8");
  assert.ok(bytes <= 400, "hasil " + bytes + " byte");

  const wiped = wrapped.enforceLimits(
    { "2026-12-08": day },
    DAY_TWO,
    { maxBytes: 1 }
  );
  assert.deepEqual(Object.keys(wiped), []);
});

test("importData menyaring tanggal dan angka yang tidak valid", function () {
  const { wrapped } = boot();
  const payload = {
    days: {
      "2026-12-07": {
        "ok-1": { id: "ok-1", plays: 2, seconds: -5, firstAt: "x" },
        "rusak-1": { id: "rusak-1", plays: -3 },
        "rusak-2": null
      },
      "2026-13-99": { "bad-month": { id: "bad-month", plays: 9 } },
      "2026-02-30": { "bad-day": { id: "bad-day", plays: 9 } },
      "bukan-tanggal": { x: { id: "x", plays: 9 } }
    }
  };
  const result = wrapped.importData(payload, { mode: "replace" });
  assert.equal(result.mode, "replace");
  assert.equal(result.days, 1);
  assert.equal(result.tracks, 1);
  const exported = wrapped.exportData();
  assert.deepEqual(Object.keys(exported.days), ["2026-12-07"]);
  assert.deepEqual(Object.keys(exported.days["2026-12-07"]), ["ok-1"]);
  assert.equal(exported.days["2026-12-07"]["ok-1"].plays, 2);
  assert.equal(exported.days["2026-12-07"]["ok-1"].seconds, 0);
});

test("importData merge idempoten dan memakai nilai maksimum", function () {
  const { wrapped } = boot();
  wrapped.recordPlay(track(), { at: DAY_ONE });
  wrapped.recordPlay(track(), { at: DAY_ONE });
  const payload = {
    days: { "2026-12-07": { "track-1": { id: "track-1", plays: 5 } } }
  };
  wrapped.importData(payload, { mode: "merge" });
  wrapped.importData(payload, { mode: "merge" });
  assert.equal(wrapped.report(2026, { now: DAY_TWO }).totals.plays, 5);

  wrapped.importData(
    { days: { "2026-12-07": { "track-1": { id: "track-1", plays: 1 } } } },
    { mode: "merge" }
  );
  assert.equal(wrapped.report(2026, { now: DAY_TWO }).totals.plays, 5);
});

test("importData mode replace mengganti seluruh data", function () {
  const { wrapped } = boot();
  wrapped.recordPlay(track({ id: "lama" }), { at: DAY_ONE });
  wrapped.importData(
    { days: { "2026-12-08": { baru: { id: "baru", plays: 3 } } } },
    { mode: "replace" }
  );
  const exported = wrapped.exportData();
  assert.deepEqual(Object.keys(exported.days), ["2026-12-08"]);
  assert.equal(wrapped.report(2026, { now: DAY_TWO }).totals.plays, 3);
});

test("exportData dan importData bolak-balik mempertahankan angka", function () {
  const first = boot();
  first.wrapped.recordPlay(track(), { at: DAY_ONE, seconds: 60 });
  first.wrapped.recordCompletion(track(), { at: DAY_ONE });
  const exported = first.wrapped.exportData();
  assert.equal(exported.version, 1);

  const second = boot();
  second.wrapped.importData(exported, { mode: "replace" });
  const report = second.wrapped.report(2026, { now: DAY_TWO });
  assert.equal(report.totals.plays, 1);
  assert.equal(report.totals.completions, 1);
  assert.equal(report.totals.seconds, 60);
});

test("clear menghapus data dari memori dan localStorage", function () {
  const { wrapped, storage } = boot();
  wrapped.recordPlay(track(), { at: DAY_ONE });
  assert.ok(storage.dump()["musik.wrapped.v1"]);
  wrapped.clear();
  assert.equal(wrapped.report(2026, { now: DAY_TWO }).totals.plays, 0);
  assert.deepEqual(storage.dump(), {});
});

test("data rusak di localStorage tidak menggagalkan modul", function () {
  const storage = fakeStorage({ "musik.wrapped.v1": "{bukan json" });
  const { wrapped } = boot({ storage });
  assert.equal(wrapped.report(2026, { now: DAY_TWO }).totals.plays, 0);
  assert.equal(wrapped.recordPlay(track(), { at: DAY_ONE }).plays, 1);
});

test("load membuang hari kedaluwarsa dan memangkas 200 trek per hari", function () {
  const today = "2026-12-08";
  const day = {};
  for (let index = 0; index < 201; index += 1) {
    day["t" + index] = {
      id: "t" + index,
      plays: 1,
      firstAt: index + 1,
      lastAt: index + 1
    };
  }
  const storage = fakeStorage({
    "musik.wrapped.v1": JSON.stringify({
      version: 1,
      days: {
        "2000-01-01": { kuno: { id: "kuno", plays: 1, firstAt: 1, lastAt: 1 } },
        [today]: day
      }
    })
  });
  const { wrapped } = boot({ storage });
  assert.deepEqual(Array.from(wrapped.availableYears()), [2026]);
  const exported = wrapped.exportData();
  assert.deepEqual(Object.keys(exported.days), [today]);
  assert.equal(Object.keys(exported.days[today]).length, 200);
});

test("kuota penuh dilaporkan sebagai storagefull", function () {
  const events = [];
  const storage = fakeStorage();
  const { wrapped } = boot({
    storage,
    library: {
      emit(type, detail) {
        events.push({ type, detail });
      }
    },
    storageHealth: {
      isQuotaError(error) {
        return error && error.name === "QuotaExceededError";
      }
    }
  });
  storage.failWrites = true;
  wrapped.recordPlay(track(), { at: DAY_ONE });
  assert.equal(events.length, 1);
  assert.equal(events[0].type, "storagefull");
  assert.equal(events[0].detail.operation, "statistik wrapped");
});

test("impor tidak mencemari prototipe objek biasa", function () {
  const { wrapped } = boot();
  const payload = {
    days: JSON.parse(
      '{"2026-12-07":{"__proto__":{"id":"__proto__","plays":1},' +
        '"aman":{"id":"aman","plays":2}}}'
    )
  };
  wrapped.importData(payload, { mode: "replace" });
  assert.equal({}.plays, undefined);
  const exported = wrapped.exportData();
  assert.deepEqual(Object.keys(exported.days["2026-12-07"]), ["aman"]);
});

test("addSeconds menambah detik tanpa menambah jumlah putar", function () {
  const { wrapped } = boot();
  const entry = wrapped.addSeconds(track(), 20);
  assert.equal(entry.plays, 0);
  assert.equal(entry.seconds, 20);
  const second = wrapped.addSeconds(track(), 15);
  assert.equal(second.plays, 0);
  assert.equal(second.seconds, 35);
  const report = wrapped.report(2026, { now: DAY_TWO });
  assert.equal(report.totals.plays, 0);
  assert.equal(report.totals.seconds, 35);
  assert.equal(wrapped.addSeconds(track(), 0), null);
  assert.equal(wrapped.addSeconds(null, 10), null);
});

test("addSeconds tidak menyimpan entri kosong", function () {
  const { wrapped } = boot();
  assert.equal(wrapped.addSeconds(track(), -5), null);
  assert.deepEqual(Object.keys(wrapped.exportData().days), []);
});

test("dayKey memakai tanggal lokal", function () {
  const { wrapped } = boot();
  assert.equal(wrapped.dayKey(new Date(2026, 0, 2, 23, 30)), "2026-01-02");
  assert.equal(wrapped.dayKey(DAY_ONE), "2026-12-07");
  assert.equal(wrapped.dayKey("bukan tanggal"), "");
});

test("compare menghitung selisih dan pergerakan peringkat", function () {
  const { wrapped } = boot();
  const a = track({ id: "a", title: "A", artist: "Sama" });
  const b = track({ id: "b", title: "B", artist: "Lain" });
  const c = track({ id: "c", title: "C", artist: "Baru" });

  for (let index = 0; index < 5; index += 1) {
    wrapped.recordPlay(a, { at: PREV_DAY, seconds: 60 });
  }
  for (let index = 0; index < 2; index += 1) {
    wrapped.recordPlay(b, { at: PREV_DAY, seconds: 60 });
  }
  for (let index = 0; index < 7; index += 1) {
    wrapped.recordPlay(a, { at: DAY_ONE, seconds: 60 });
  }
  wrapped.recordPlay(c, { at: DAY_TWO, seconds: 60 });

  const comparison = wrapped.compare(2026, { now: DAY_TWO });
  assert.equal(comparison.year, 2026);
  assert.equal(comparison.previousYear, 2025);
  assert.equal(comparison.hasPrevious, true);
  assert.equal(comparison.delta.minutes, 1);
  assert.equal(comparison.delta.plays, 1);
  assert.equal(comparison.delta.uniqueTracks, 0);
  assert.equal(comparison.delta.activeDays, 1);
  assert.equal(comparison.previous.totals.plays, 7);
  assert.equal(comparison.current.totals.plays, 8);

  assert.deepEqual(
    JSON.parse(
      JSON.stringify(
        comparison.tracks.map(function (item) {
          return {
            id: item.id,
            rank: item.rank,
            previousRank: item.previousRank,
            change: item.change,
            isNew: item.isNew
          };
        })
      )
    ),
    [
      { id: "a", rank: 1, previousRank: 1, change: 0, isNew: false },
      { id: "c", rank: 2, previousRank: null, change: null, isNew: true }
    ]
  );
});

test("compare menyembunyikan perbandingan saat tahun sebelumnya tanpa data", function () {
  const { wrapped } = boot();
  wrapped.recordPlay(track(), { at: DAY_TWO, seconds: 120 });

  const comparison = wrapped.compare(2026, { now: DAY_TWO });
  assert.equal(comparison.hasPrevious, false);
  assert.equal(comparison.delta.minutes, 2);
  assert.equal(comparison.delta.plays, 1);
  assert.equal(comparison.delta.uniqueTracks, 1);
  assert.equal(comparison.delta.activeDays, 1);
  assert.equal(comparison.tracks[0].isNew, true);

  const older = wrapped.compare(2025, { now: DAY_TWO });
  assert.equal(older.previousYear, 2024);
  assert.equal(older.hasPrevious, false);

  const oldest = wrapped.compare(1970, { now: DAY_TWO });
  assert.equal(oldest.year, 1970);
  assert.equal(oldest.previousYear, 1969);
  assert.equal(oldest.hasPrevious, false);
});

test("compare membatasi jumlah pergerakan trek", function () {
  const { wrapped } = boot();
  for (let index = 0; index < 4; index += 1) {
    wrapped.recordPlay(track({ id: "t" + index, title: "T" + index }), {
      at: DAY_ONE
    });
  }
  const comparison = wrapped.compare(2026, { now: DAY_TWO, limit: 2 });
  assert.equal(comparison.tracks.length, 2);
});
