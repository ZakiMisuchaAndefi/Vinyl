// SPDX-License-Identifier: GPL-3.0-or-later
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const PLAYS_KEY = "musik.online.plays.v1";

function memoryStorage(initial) {
  const data = new Map(Object.entries(initial || {}));
  return {
    getItem(key) {
      return data.has(key) ? data.get(key) : null;
    },
    setItem(key, value) {
      data.set(key, String(value));
    },
    removeItem(key) {
      data.delete(key);
    }
  };
}

function loadOnline(storage) {
  const source = fs.readFileSync(path.join(__dirname, "..", "js", "online.js"), "utf8");
  const window = {
    localStorage: storage || memoryStorage(),
    setTimeout,
    clearTimeout
  };
  window.window = window;

  const context = vm.createContext({
    window,
    console,
    AbortController,
    setTimeout,
    clearTimeout
  });
  vm.runInContext(source, context, { filename: "js/online.js" });
  return window.AM.Online;
}

function track(id, title) {
  return {
    id,
    online: true,
    provider: "youtube",
    providerLabel: "YouTube",
    sourceId: id.split(":")[1] || "",
    title: title || "Lagu",
    artist: "Artis",
    album: "YouTube",
    duration: 200,
    art: "",
    externalUrl: "",
    candidates: []
  };
}

function topRows(online) {
  return Array.from(online.topTracks(), (item) => ({
    id: item.id,
    playCount: item.playCount,
    title: item.title
  }));
}

test("markPlayed menambah jumlah putar lagu online", () => {
  const online = loadOnline();
  const id = "youtube:aaaaaaaaaaa";
  online.remember(track(id, "Pertama"));

  assert.equal(online.markPlayed(id), 1);
  assert.equal(online.markPlayed(id), 2);
  assert.equal(online.getPlayCount(id), 2);
  assert.equal(online.getTrack(id).playCount, 2);
});

test("markPlayed mengabaikan id lokal dan id kosong", () => {
  const online = loadOnline();
  assert.equal(online.markPlayed("local:abc"), 0);
  assert.equal(online.markPlayed(""), 0);
  assert.equal(online.markPlayed(null), 0);
  assert.deepEqual(topRows(online), []);
});

test("topTracks mengurutkan jumlah putar terbanyak lebih dulu", () => {
  const online = loadOnline();
  const a = "youtube:aaaaaaaaaaa";
  const b = "youtube:bbbbbbbbbbb";
  online.remember(track(a, "A"));
  online.remember(track(b, "B"));

  online.markPlayed(a);
  online.markPlayed(b);
  online.markPlayed(b);

  assert.deepEqual(topRows(online), [
    { id: b, playCount: 2, title: "B" },
    { id: a, playCount: 1, title: "A" }
  ]);
  assert.deepEqual(Array.from(online.topTrackIds(1)), [b]);
});

test("jumlah putar bertahan setelah modul dimuat ulang", () => {
  const storage = memoryStorage();
  const id = "youtube:ccccccccccc";

  const first = loadOnline(storage);
  first.remember(track(id, "Bertahan"));
  first.markPlayed(id);
  first.markPlayed(id);

  const second = loadOnline(storage);
  assert.equal(second.getPlayCount(id), 2);
  assert.equal(second.getTrack(id).playCount, 2);
  assert.equal(second.getTrack(id).title, "Bertahan");
  assert.deepEqual(topRows(second), [{ id, playCount: 2, title: "Bertahan" }]);
});

test("data statistik rusak diabaikan tanpa menggagalkan modul", () => {
  const storage = memoryStorage({ [PLAYS_KEY]: "{bukan json" });
  const online = loadOnline(storage);
  assert.deepEqual(topRows(online), []);
});

test("entri tanpa jumlah putar valid tidak dimasukkan", () => {
  const storage = memoryStorage({
    [PLAYS_KEY]: JSON.stringify({
      version: 1,
      tracks: [
        { id: "youtube:ddddddddddd", playCount: 0, title: "Nol" },
        { id: "local:abc", playCount: 5, title: "Lokal" },
        { id: "youtube:eeeeeeeeeee", playCount: 3, title: "Sah" }
      ]
    })
  });
  const online = loadOnline(storage);
  assert.deepEqual(topRows(online), [
    { id: "youtube:eeeeeeeeeee", playCount: 3, title: "Sah" }
  ]);
});

test("exportData memuat lagu suka dan statistik putar", () => {
  const online = loadOnline();
  const likedId = "youtube:aaaaaaaaaaa";
  const playedId = "youtube:bbbbbbbbbbb";
  online.remember(track(likedId, "Suka"));
  online.remember(track(playedId, "Main"));
  online.toggleLike(likedId);
  online.markPlayed(playedId);

  const data = online.exportData();
  assert.equal(data.likes.length, 1);
  assert.equal(data.likes[0].id, likedId);
  assert.equal(data.likes[0].liked, true);
  assert.equal(data.plays.length, 1);
  assert.equal(data.plays[0].id, playedId);
  assert.equal(data.plays[0].playCount, 1);
});

test("importData menggabungkan data tanpa menggandakan statistik", () => {
  const online = loadOnline();
  const likedId = "youtube:aaaaaaaaaaa";
  const playedId = "youtube:bbbbbbbbbbb";
  const played = track(playedId, "Main");
  played.playCount = 2;
  played.lastPlayedAt = 100;

  online.importData(
    { likes: [track(likedId, "Suka")], plays: [played] },
    { mode: "merge" }
  );
  assert.equal(online.isLiked(likedId), true);
  assert.equal(online.getPlayCount(playedId), 2);

  const lower = track(playedId, "Main");
  lower.playCount = 1;
  lower.lastPlayedAt = 50;
  online.importData(
    { likes: [track(likedId, "Suka")], plays: [lower] },
    { mode: "merge" }
  );
  assert.equal(online.getPlayCount(playedId), 2);
  assert.equal(online.likesCount(), 1);
});

test("importData mode replace mengganti data lama", () => {
  const online = loadOnline();
  const oldId = "youtube:aaaaaaaaaaa";
  const newId = "youtube:bbbbbbbbbbb";
  online.remember(track(oldId, "Lama"));
  online.toggleLike(oldId);
  online.markPlayed(oldId);

  const fresh = track(newId, "Baru");
  fresh.playCount = 3;
  fresh.lastPlayedAt = 200;
  online.importData(
    { likes: [track(newId, "Baru")], plays: [fresh] },
    { mode: "replace" }
  );

  assert.equal(online.isLiked(oldId), false);
  assert.equal(online.isLiked(newId), true);
  assert.equal(online.getPlayCount(oldId), 0);
  assert.equal(online.getPlayCount(newId), 3);
});

test("importData mode replace dengan data kosong membersihkan penyimpanan", () => {
  const storage = memoryStorage();
  const online = loadOnline(storage);
  const id = "youtube:aaaaaaaaaaa";
  const played = track(id, "Lama");
  played.playCount = 4;
  played.lastPlayedAt = 100;
  online.remember(track(id, "Lama"));
  online.toggleLike(id);
  online.importData(
    { likes: [track(id, "Lama")], plays: [played] },
    { mode: "merge" }
  );

  assert.ok(storage.getItem("musik.online.likes.v1"));
  assert.ok(storage.getItem(PLAYS_KEY));

  online.importData({ likes: [], plays: [] }, { mode: "replace" });

  assert.equal(online.isLiked(id), false);
  assert.equal(online.getPlayCount(id), 0);
  assert.deepEqual(JSON.parse(storage.getItem("musik.online.likes.v1")).tracks, []);
  assert.deepEqual(JSON.parse(storage.getItem(PLAYS_KEY)).tracks, []);
});
