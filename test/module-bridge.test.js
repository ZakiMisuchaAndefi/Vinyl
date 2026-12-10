// SPDX-License-Identifier: GPL-3.0-or-later
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const SOURCES = ["js/module-storage.js", "js/module-rpc.js", "js/module-bridge.js"].map(
  function (file) {
    return {
      file: file,
      source: fs.readFileSync(path.join(ROOT, file), "utf8")
    };
  }
);

function boot(overrides) {
  const window = {};
  const sandbox = {
    window: window,
    console: console,
    URL: URL,
    TextDecoder: TextDecoder,
    setTimeout: setTimeout,
    clearTimeout: clearTimeout
  };
  vm.createContext(sandbox);
  SOURCES.forEach(function (entry) {
    vm.runInContext(entry.source, sandbox, { filename: entry.file });
  });
  const AM = window.AM;
  const stubs = overrides || {};
  AM.Library = stubs.library || {};
  AM.Player = stubs.player || {};
  AM.Lyrics = stubs.lyrics || {};
  return AM;
}

function manifest(id) {
  return {
    id: id || "acme.bridge",
    name: "Bridge Uji",
    version: "1.0.0",
    apiVersion: "^1.0.0"
  };
}

function fakeBackend() {
  const data = new Map();
  return {
    data: data,
    getItem: function (key) {
      return data.has(key) ? data.get(key) : null;
    },
    setItem: function (key, value) {
      data.set(key, String(value));
    },
    removeItem: function (key) {
      data.delete(key);
    }
  };
}

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

function responseOf(text, headers, status, url) {
  const lower = {};
  Object.keys(headers || {}).forEach(function (key) {
    lower[key.toLowerCase()] = headers[key];
  });
  return {
    status: status == null ? 200 : status,
    url: url || "https://example.com/data.json",
    headers: {
      get: function (name) {
        return Object.prototype.hasOwnProperty.call(lower, String(name).toLowerCase())
          ? lower[String(name).toLowerCase()]
          : null;
      }
    },
    text: function () {
      return Promise.resolve(text);
    }
  };
}

test("create menolak manifest yang tidak lengkap", function () {
  const AM = boot();
  assert.equal(AM.ModuleBridge.create(), null);
  assert.equal(AM.ModuleBridge.create({}), null);
  assert.equal(AM.ModuleBridge.create({ manifest: {} }), null);
  assert.equal(AM.ModuleBridge.create({ manifest: { id: "  " } }), null);
});

test("semua metode kontrak punya handler", function () {
  const AM = boot();
  const bridge = AM.ModuleBridge.create({ manifest: manifest() });
  assert.ok(bridge);
  assert.deepEqual(
    Object.keys(bridge.handlers).sort(),
    plain(
      AM.ModuleRpc.methodNames().filter(function (name) {
        return name !== "ping";
      })
    ).sort()
  );
});

test("library.search memvalidasi query dan limit lalu mendelegasikan", function () {
  const calls = [];
  const AM = boot({
    library: {
      search: function (query, limit) {
        calls.push({ query: query, limit: limit });
        return { query: query, tracks: [], total: 0 };
      }
    }
  });
  const bridge = AM.ModuleBridge.create({ manifest: manifest() });
  const handlers = bridge.handlers;

  assert.deepEqual(plain(handlers["library.search"]({ query: "  punk  " })), {
    query: "punk",
    tracks: [],
    total: 0
  });
  assert.deepEqual(plain(calls[0]), { query: "punk", limit: 24 });

  handlers["library.search"]({ q: "ska", limit: 999 });
  assert.deepEqual(plain(calls[1]), { query: "ska", limit: 50 });

  assert.throws(
    function () {
      handlers["library.search"]({ query: "x".repeat(201) });
    },
    function (error) {
      return error.code === "invalid-params";
    }
  );
  assert.throws(
    function () {
      handlers["library.search"]({ query: "x", limit: 0 });
    },
    function (error) {
      return error.code === "invalid-params";
    }
  );
  assert.throws(
    function () {
      handlers["library.search"]({ query: [] });
    },
    function (error) {
      return error.code === "invalid-params";
    }
  );
});

test("handler melaporkan unavailable bila API inti tidak ada", function () {
  const AM = boot({ library: {}, player: {} });
  const bridge = AM.ModuleBridge.create({ manifest: manifest() });
  assert.throws(
    function () {
      bridge.handlers["library.search"]({ query: "x" });
    },
    function (error) {
      return error.code === "unavailable";
    }
  );
  assert.throws(
    function () {
      bridge.handlers["player.getState"]({});
    },
    function (error) {
      return error.code === "unavailable";
    }
  );
});

test("library.getTrack mengembalikan trek atau null", function () {
  const track = { id: "t1", songTitle: "Lagu" };
  const AM = boot({
    library: {
      getTrack: function (id) {
        return id === "t1" ? track : null;
      }
    }
  });
  const handlers = AM.ModuleBridge.create({ manifest: manifest() }).handlers;
  assert.equal(handlers["library.getTrack"]({ id: "t1" }), track);
  assert.equal(handlers["library.getTrack"]({ id: "t2" }), null);
  assert.throws(
    function () {
      handlers["library.getTrack"]({ id: "" });
    },
    function (error) {
      return error.code === "invalid-params";
    }
  );
});

test("playlist.list hanya mengembalikan ringkasan", function () {
  const AM = boot({
    library: {
      listPlaylists: function () {
        return [
          {
            id: "pl1",
            name: "Favorit",
            trackIds: ["a", "b", "c"],
            createdAt: 10,
            updatedAt: 20,
            secret: "jangan-bocor"
          }
        ];
      }
    }
  });
  const handlers = AM.ModuleBridge.create({ manifest: manifest() }).handlers;
  assert.deepEqual(plain(handlers["playlist.list"]({})), {
    playlists: [
      {
        id: "pl1",
        name: "Favorit",
        trackCount: 3,
        createdAt: 10,
        updatedAt: 20
      }
    ]
  });
});

test("playlist.addTracks membersihkan dan mendeduplikasi id", async function () {
  const calls = [];
  const AM = boot({
    library: {
      addToPlaylist: function (playlistId, ids) {
        calls.push({ playlistId: playlistId, ids: ids });
        return ids.length;
      }
    }
  });
  const handlers = AM.ModuleBridge.create({ manifest: manifest() }).handlers;
  const result = await handlers["playlist.addTracks"]({
    playlistId: "pl1",
    trackIds: ["a", "a", " b ", "c"]
  });
  assert.deepEqual(plain(result), { added: 3 });
  assert.deepEqual(plain(calls[0]), {
    playlistId: "pl1",
    ids: ["a", "b", "c"]
  });
  await assert.rejects(
    handlers["playlist.addTracks"]({ playlistId: "pl1", trackIds: "a" }),
    function (error) {
      return error.code === "invalid-params";
    }
  );
});

test("player.getState diteruskan apa adanya", function () {
  const state = { isPlaying: true, volume: 0.5 };
  const AM = boot({
    player: {
      getState: function () {
        return state;
      }
    }
  });
  const handlers = AM.ModuleBridge.create({ manifest: manifest() }).handlers;
  assert.equal(handlers["player.getState"]({}), state);
});

test("queue.add meneruskan opsi next ke pemutar", async function () {
  const calls = [];
  const AM = boot({
    player: {
      getState: function () {
        return {};
      },
      addToQueue: function (ids, options) {
        calls.push({ ids: ids, options: options });
        return ids.length;
      }
    }
  });
  const handlers = AM.ModuleBridge.create({ manifest: manifest() }).handlers;
  assert.deepEqual(plain(await handlers["queue.add"]({ trackIds: ["a", "b"], next: true })), {
    added: 2
  });
  assert.deepEqual(plain(calls[0]), { ids: ["a", "b"], options: { next: true } });
  await handlers["queue.add"]({ trackIds: ["c"] });
  assert.deepEqual(plain(calls[1].options), { next: false });
});

test("lyrics.get mencari trek lebih dulu lalu memanggil lookup", async function () {
  const calls = [];
  const track = { id: "t1", songTitle: "Lagu" };
  const AM = boot({
    library: {
      getTrack: function (id) {
        return id === "t1" ? track : null;
      }
    },
    lyrics: {
      lookup: function (value, options) {
        calls.push({ track: value, options: options });
        return { lines: ["halo"] };
      }
    }
  });
  const handlers = AM.ModuleBridge.create({ manifest: manifest() }).handlers;
  assert.deepEqual(plain(await handlers["lyrics.get"]({ id: "t1", force: true })), {
    lines: ["halo"]
  });
  assert.equal(calls[0].track, track);
  assert.deepEqual(plain(calls[0].options), { force: true });
  assert.equal(await handlers["lyrics.get"]({ id: "t2" }), null);
  assert.equal(calls.length, 1);
});

test("storage get/set/remove memakai namespace modul", function () {
  const backend = fakeBackend();
  const AM = boot();
  const bridge = AM.ModuleBridge.create({
    manifest: manifest(),
    backend: backend,
    quotaBytes: 4096
  });
  const handlers = bridge.handlers;

  const setResult = handlers["storage.set"]({ key: "tema", value: { dark: true } });
  assert.equal(setResult.ok, true);
  assert.equal(setResult.quota, 4096);
  assert.ok(setResult.usage > 0);
  assert.deepEqual(Array.from(backend.data.keys()), [
    "vinyl.module.v1:acme.bridge:tema"
  ]);
  assert.equal(handlers["storage.get"]({ key: "tema" }).value.dark, true);
  assert.equal(handlers["storage.remove"]({ key: "tema" }).removed, true);
  assert.equal(handlers["storage.get"]({ key: "tema" }).value, null);
  assert.equal(handlers["storage.remove"]({ key: "tema" }).removed, false);
  assert.equal(backend.data.size, 0);
});

test("storage.set menolak nilai undefined, kunci panjang, dan kuota penuh", function () {
  const AM = boot();
  const handlers = AM.ModuleBridge.create({
    manifest: manifest(),
    backend: fakeBackend()
  }).handlers;
  assert.throws(
    function () {
      handlers["storage.set"]({ key: "a", value: undefined });
    },
    function (error) {
      return error.code === "invalid-params";
    }
  );
  assert.throws(
    function () {
      handlers["storage.set"]({ key: "x".repeat(65), value: 1 });
    },
    function (error) {
      return error.code === "invalid-params";
    }
  );

  const full = AM.ModuleBridge.create({
    manifest: manifest("acme.penuh"),
    backend: fakeBackend(),
    quotaBytes: 0
  }).handlers;
  assert.throws(
    function () {
      full["storage.set"]({ key: "a", value: 1 });
    },
    function (error) {
      return error.code === "storage-full";
    }
  );
});

test("storage tidak tersedia tanpa backend", function () {
  const AM = boot();
  const handlers = AM.ModuleBridge.create({ manifest: manifest() }).handlers;
  assert.throws(
    function () {
      handlers["storage.get"]({ key: "a" });
    },
    function (error) {
      return error.code === "unavailable";
    }
  );
  assert.equal(AM.ModuleBridge.create({ manifest: manifest() }).store, null);
});

test("network.fetch membatasi HTTPS dan tidak mengirim kredensial", async function () {
  const calls = [];
  const AM = boot();
  const bridge = AM.ModuleBridge.create({
    manifest: manifest(),
    fetchImpl: function (url, init) {
      calls.push({ url: url, init: init });
      return Promise.resolve(
        responseOf('{"ok":true}', { "content-type": "application/json" })
      );
    }
  });
  const handlers = bridge.handlers;

  const result = await handlers["network.fetch"]({ url: "https://example.com/api" });
  assert.deepEqual(plain(result), {
    url: "https://example.com/data.json",
    status: 200,
    contentType: "application/json",
    text: '{"ok":true}'
  });
  assert.equal(calls[0].init.method, "GET");
  assert.equal(calls[0].init.credentials, "omit");
  assert.equal(calls[0].init.redirect, "error");
  assert.equal(calls[0].init.referrerPolicy, "no-referrer");

  await assert.rejects(
    handlers["network.fetch"]({ url: "http://example.com/api" }),
    function (error) {
      return error.code === "network-blocked";
    }
  );
  await assert.rejects(
    handlers["network.fetch"]({ url: "https://user:pass@example.com/api" }),
    function (error) {
      return error.code === "network-blocked";
    }
  );
  await assert.rejects(
    handlers["network.fetch"]({ url: "bukan-url" }),
    function (error) {
      return error.code === "invalid-params";
    }
  );
  for (const blocked of [
    "https://localhost/x",
    "https://127.0.0.1/x",
    "https://10.0.0.5/x",
    "https://192.168.1.1/x",
    "https://[::1]/x"
  ]) {
    await assert.rejects(
      handlers["network.fetch"]({ url: blocked }),
      function (error) {
        return error.code === "network-blocked" && /lokal atau privat/.test(error.message);
      }
    );
  }
  assert.equal(calls.length, 1);
});

test("network.fetch menolak respons kebesaran dan kegagalan jaringan", async function () {
  const AM = boot();
  const tooBig = AM.ModuleBridge.create({
    manifest: manifest(),
    fetchImpl: function () {
      return Promise.resolve(
        responseOf("x", { "content-length": String(AM.ModuleBridge.MAX_NETWORK_BYTES + 1) })
      );
    }
  }).handlers;
  await assert.rejects(
    tooBig["network.fetch"]({ url: "https://example.com/big" }),
    function (error) {
      return error.code === "network-too-large";
    }
  );

  const failing = AM.ModuleBridge.create({
    manifest: manifest(),
    fetchImpl: function () {
      return Promise.reject(new Error("CORS"));
    }
  }).handlers;
  await assert.rejects(
    failing["network.fetch"]({ url: "https://example.com/x" }),
    function (error) {
      return error.code === "unavailable" && /CORS/.test(error.message);
    }
  );

  const noFetch = AM.ModuleBridge.create({ manifest: manifest() }).handlers;
  await assert.rejects(
    noFetch["network.fetch"]({ url: "https://example.com/x" }),
    function (error) {
      return error.code === "unavailable";
    }
  );
});

test("destroy menolak semua handler berikutnya", function () {
  const AM = boot({
    library: {
      search: function () {
        return {};
      }
    }
  });
  const bridge = AM.ModuleBridge.create({ manifest: manifest() });
  bridge.destroy();
  assert.throws(
    function () {
      bridge.handlers["library.search"]({ query: "x" });
    },
    function (error) {
      return error.code === "destroyed";
    }
  );
});
