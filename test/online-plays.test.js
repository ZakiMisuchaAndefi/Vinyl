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
