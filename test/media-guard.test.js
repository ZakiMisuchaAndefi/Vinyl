// SPDX-License-Identifier: GPL-3.0-or-later
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const SOURCE = fs.readFileSync(path.join(__dirname, "..", "js", "media.js"), "utf8");

function fakeElement() {
  const listeners = new Map();
  return {
    ended: false,
    paused: false,
    error: null,
    pause() {},
    load() {},
    removeAttribute() {},
    getAttribute() {
      return null;
    },
    setAttribute() {},
    addEventListener(type, handler) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(handler);
    },
    removeEventListener(type, handler) {
      const set = listeners.get(type);
      if (set) set.delete(handler);
    }
  };
}

function boot() {
  const window = {
    YT: {
      PlayerState: {
        ENDED: 0,
        PLAYING: 1,
        PAUSED: 2,
        BUFFERING: 3,
        CUED: 5
      }
    },
    location: { origin: "http://127.0.0.1:41730" },
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval
  };
  const document = {
    getElementById() {
      return null;
    },
    createElement() {
      return fakeElement();
    },
    head: { appendChild() {} },
    body: { appendChild() {} }
  };
  const sandbox = { window, document, console };
  vm.createContext(sandbox);
  vm.runInContext(SOURCE, sandbox, { filename: "js/media.js" });
  return window.AM;
}

test("ENDED dari video lama diabaikan, ENDED ganda tidak memajukan dua kali", function () {
  const AM = boot();
  const engine = AM.Media.create(fakeElement());
  let ended = 0;
  engine.addEventListener("ended", function () {
    ended += 1;
  });

  engine.mode = "youtube";
  engine.videoId = "aaaaaaaaaaa";

  // Video baru belum pernah PLAYING: ENDED dari video lama harus diabaikan.
  engine.handleState(0);
  assert.equal(ended, 0);

  engine.handleState(1); // PLAYING video saat ini
  engine.handleState(0); // ENDED yang sah
  assert.equal(ended, 1);

  engine.handleState(0); // ENDED ganda
  assert.equal(ended, 1);
});

test("error pemutar YouTube dari mode audio diabaikan", function () {
  const AM = boot();
  const engine = AM.Media.create(fakeElement());
  let errors = 0;
  engine.addEventListener("error", function () {
    errors += 1;
  });

  engine.mode = "audio";
  engine.handlePlayerError({ data: 100 });
  assert.equal(errors, 0);
});

test("error pemutar YouTube untuk video lain diabaikan", function () {
  const AM = boot();
  const engine = AM.Media.create(fakeElement());
  let errors = 0;
  engine.addEventListener("error", function () {
    errors += 1;
  });

  engine.mode = "youtube";
  engine.videoId = "aaaaaaaaaaa";
  engine.player = {
    getVideoData() {
      return { video_id: "bbbbbbbbbbb" };
    }
  };
  engine.handlePlayerError({ data: 100 });
  assert.equal(errors, 0);
});

test("useRouted menyetel crossOrigin hanya saat rute CORS diminta", function () {
  const AM = boot();
  const engine = AM.Media.create(fakeElement());
  const routed = engine.routedElement();

  engine.useRouted(true, { crossOrigin: true });
  assert.equal(engine.element, routed);
  assert.equal(routed.crossOrigin, "anonymous");

  engine.useRouted(false);
  assert.equal(engine.element, engine.directElement);
  assert.equal(engine.element.crossOrigin, null);

  engine.useRouted(true, { crossOrigin: false });
  assert.equal(engine.element.crossOrigin, null);
});

test("getter paused mengikuti elemen audio dan status pemutar YouTube", function () {
  const AM = boot();
  const element = fakeElement();
  const engine = AM.Media.create(element);

  engine.mode = "audio";
  element.paused = true;
  assert.equal(engine.paused, true);
  element.paused = false;
  assert.equal(engine.paused, false);

  engine.mode = "youtube";
  engine.state = 1; // PLAYING
  assert.equal(engine.paused, false);
  engine.state = 2; // PAUSED
  assert.equal(engine.paused, true);
});
