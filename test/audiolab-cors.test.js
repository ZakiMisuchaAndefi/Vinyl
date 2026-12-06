// SPDX-License-Identifier: GPL-3.0-or-later
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const SOURCE = fs.readFileSync(path.join(__dirname, "..", "js", "audiolab.js"), "utf8");

function boot(settings) {
  const window = {
    location: { href: "https://app.example/library", origin: "https://app.example" },
    AM: {
      Library: {
        getSetting(key, fallback) {
          return Object.prototype.hasOwnProperty.call(settings || {}, key)
            ? settings[key]
            : fallback;
        }
      }
    }
  };
  const document = {
    addEventListener() {},
    removeEventListener() {}
  };
  const sandbox = { window, document, console, URL };
  vm.createContext(sandbox);
  vm.runInContext(SOURCE, sandbox, { filename: "js/audiolab.js" });
  return window.AM.AudioLab;
}

test("sumber same-origin, blob, dan relatif memakai rute graf", function () {
  const lab = boot({ eqEnabled: true });
  assert.equal(lab.routeFor("https://app.example/api/stream?id=abc"), "graph");
  assert.equal(lab.routeFor("/api/stream?id=abc"), "graph");
  assert.equal(lab.routeFor("blob:https://app.example/1234"), "graph");
});

test("sumber lintas-origin dicoba lewat CORS sampai terbukti gagal", function () {
  const lab = boot({ eqEnabled: true });
  assert.equal(lab.routeFor("https://cdn.example/a.webm"), "graph-cors");

  // Satu kegagalan menandai origin; lagu lain di origin yang sama langsung
  // memakai rute langsung tanpa mencoba CORS lagi.
  assert.equal(lab.markCors("https://cdn.example/a.webm", false), true);
  assert.equal(lab.routeFor("https://cdn.example/b.webm"), "direct");
  assert.equal(lab.routeFor("https://other.example/c.webm"), "graph-cors");

  // Keberhasilan berikutnya mengaktifkan rute CORS lagi untuk origin itu.
  lab.markCors("https://cdn.example/a.webm", true);
  assert.equal(lab.routeFor("https://cdn.example/b.webm"), "graph-cors");
});

test("iframe dan efek nonaktif selalu memakai rute langsung", function () {
  const lab = boot({ eqEnabled: true });
  assert.equal(lab.routeFor("yt:abcdefghijk"), "direct");

  const pasif = boot({});
  assert.equal(pasif.routeFor("https://cdn.example/a.webm"), "direct");
  assert.equal(pasif.routeFor("/api/stream?id=abc"), "direct");
});
