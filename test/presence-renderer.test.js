// SPDX-License-Identifier: GPL-3.0-or-later
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const SOURCE = fs.readFileSync(path.join(__dirname, "..", "js", "presence.js"), "utf8");

function boot(options) {
  const opts = options || {};
  const state = {
    settings: Object.assign(
      { discordPresence: true, discordClientId: "123456789012345678" },
      opts.settings || {}
    ),
    player: opts.player || {
      track: {
        title: "Sewindu",
        artist: "Mocca",
        album: "Home",
        art: "https://i.ytimg.com/vi/abc/hqdefault.jpg"
      },
      isPlaying: true,
      currentTime: 12.5,
      duration: 210
    }
  };
  const sent = [];
  let presenceListener = null;
  const window = {
    setTimeout: setTimeout,
    clearTimeout: clearTimeout,
    vinylDesktop: {
      isDesktop: true,
      updatePresence: function (payload) {
        sent.push(payload);
        return Promise.resolve({ state: "connected" });
      },
      presenceStatus: function () {
        return Promise.resolve({ state: "disabled" });
      },
      onPresenceEvent: function (fn) {
        presenceListener = fn;
        return function () {};
      }
    },
    AM: {
      Library: {
        getSetting: function (key, fallback) {
          return Object.prototype.hasOwnProperty.call(state.settings, key) ? state.settings[key] : fallback;
        },
        on: function () {
          return function () {};
        }
      },
      Player: {
        getState: function () {
          return state.player;
        },
        on: function () {
          return function () {};
        }
      },
      I18n: {
        t: function (text) {
          return text;
        }
      }
    }
  };
  const sandbox = { window: window, console: console, Promise: Promise, Date: Date, setTimeout: setTimeout, clearTimeout: clearTimeout, Set: Set };
  vm.createContext(sandbox);
  vm.runInContext(SOURCE, sandbox, { filename: "js/presence.js" });
  return {
    Presence: window.AM.Presence,
    sent: sent,
    state: state,
    emitPresence: function (status) {
      if (presenceListener) presenceListener(status);
    }
  };
}

test("presence mengirim payload trek dan art HTTPS ke proses utama", async function () {
  const ctx = boot();
  assert.ok(ctx.Presence && typeof ctx.Presence.init === "function");
  ctx.Presence.init();
  await Promise.resolve();
  assert.ok(ctx.sent.length >= 1);
  const payload = ctx.sent[ctx.sent.length - 1];
  assert.equal(payload.enabled, true);
  assert.equal(payload.clientId, "123456789012345678");
  assert.equal(payload.track.title, "Sewindu");
  assert.equal(payload.track.artist, "Mocca");
  assert.equal(payload.track.album, "Home");
  assert.equal(payload.track.art, "https://i.ytimg.com/vi/abc/hqdefault.jpg");
  assert.equal(payload.isPlaying, true);
  assert.equal(payload.position, 12.5);
  assert.equal(payload.duration, 210);
});

test("presence menyaring art non-HTTPS dan meneruskan state jeda", async function () {
  const ctx = boot({
    player: {
      track: { title: "Lagu Lokal", artist: "Artis", album: "", art: "blob:http://127.0.0.1/x" },
      isPlaying: false,
      currentTime: 40,
      duration: 0
    }
  });
  ctx.Presence.init();
  await Promise.resolve();
  const payload = ctx.sent[ctx.sent.length - 1];
  assert.equal(payload.track.art, "");
  assert.equal(payload.isPlaying, false);
  assert.equal(payload.position, 40);
  const fallbackDuration = ctx.sent[ctx.sent.length - 1].duration;
  assert.equal(fallbackDuration, 0);
});

test("presence mengikuti pengaturan mati dan client id tidak valid", async function () {
  const ctx = boot({ settings: { discordPresence: false } });
  ctx.Presence.init();
  await Promise.resolve();
  let payload = ctx.sent[ctx.sent.length - 1];
  assert.equal(payload.enabled, false);
  assert.equal(payload.clientId, "123456789012345678");

  ctx.state.settings.discordPresence = true;
  ctx.state.settings.discordClientId = "bukan-angka";
  ctx.Presence.refresh();
  await Promise.resolve();
  payload = ctx.sent[ctx.sent.length - 1];
  assert.equal(payload.enabled, true);
  assert.equal(payload.clientId, ctx.Presence.defaultClientId);
});

test("presence aktif otomatis bila pengaturan belum pernah diubah", async function () {
  const ctx = boot({ settings: { discordPresence: true, discordClientId: "" } });
  ctx.state.settings = { discordClientId: "" };
  ctx.Presence.init();
  await Promise.resolve();
  const payload = ctx.sent[ctx.sent.length - 1];
  assert.equal(payload.enabled, true);
  assert.equal(payload.clientId, "1582732290868379781");
});

test("presence melaporkan status dan menerjemahkan deskripsi", function () {
  const ctx = boot();
  ctx.Presence.init();
  const seen = [];
  ctx.Presence.onStatus(function (status) {
    seen.push(status.state);
  });
  ctx.emitPresence({ state: "connected" });
  assert.deepEqual(seen, ["connected"]);
  assert.equal(ctx.Presence.status().state, "connected");
  assert.equal(ctx.Presence.describeStatus(), "Terhubung ke Discord");
  ctx.emitPresence({ state: "not-running" });
  assert.equal(ctx.Presence.describeStatus(), "Discord tidak berjalan");
  ctx.emitPresence({ state: "no-client-id" });
  assert.equal(ctx.Presence.describeStatus(), "Application ID belum diisi");
  ctx.emitPresence({ state: "disabled" });
  assert.equal(ctx.Presence.describeStatus(), "Nonaktif");
});

test("presence tanpa jembatan desktop tidak mengirim apa pun", function () {
  const window = {
    AM: {
      Library: { getSetting: function (key, fallback) { return fallback; }, on: function () {} },
      Player: { getState: function () { return null; }, on: function () {} }
    }
  };
  const sandbox = { window: window, console: console, Promise: Promise, Date: Date, setTimeout: setTimeout, clearTimeout: clearTimeout, Set: Set };
  vm.createContext(sandbox);
  vm.runInContext(SOURCE, sandbox, { filename: "js/presence.js" });
  assert.doesNotThrow(function () {
    window.AM.Presence.init();
    window.AM.Presence.refresh();
  });
  assert.equal(window.AM.Presence.status().state, "disabled");
});
