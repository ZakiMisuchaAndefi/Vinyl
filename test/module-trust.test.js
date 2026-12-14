// SPDX-License-Identifier: GPL-3.0-or-later
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const SOURCE = fs.readFileSync(path.join(ROOT, "js/module-trust.js"), "utf8");

function boot() {
  const window = {};
  const sandbox = { window: window, console: console };
  vm.createContext(sandbox);
  vm.runInContext(SOURCE, sandbox, { filename: "js/module-trust.js" });
  return window.AM;
}

function memoryBackend(initial) {
  const data = new Map(Object.entries(initial || {}));
  return {
    data: data,
    getItem: function (key) {
      return data.has(key) ? data.get(key) : null;
    },
    setItem: function (key, value) {
      data.set(key, String(value));
    }
  };
}

const FINGERPRINT = "a".repeat(64);

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

test("trust memerlukan backend dan memulai tanpa pin", function () {
  const AM = boot();
  assert.equal(AM.ModuleTrust.create(), null);
  const trust = AM.ModuleTrust.create({ backend: memoryBackend() });
  assert.ok(trust);
  assert.equal(trust.lookup("acme"), null);
  assert.equal(trust.isTrusted("acme", "kunci"), false);
});

test("pin menyimpan kunci publik dan menolak kunci berbeda", function () {
  const AM = boot();
  const backend = memoryBackend();
  const trust = AM.ModuleTrust.create({ backend: backend });
  const info = {
    keyId: "acme-2026",
    publicKey: "PUBLIC-KEY",
    fingerprint: FINGERPRINT,
    pinnedAt: 1000
  };
  assert.equal(trust.pin("acme", info), true);
  assert.deepEqual(plain(trust.lookup("acme")), info);
  assert.equal(trust.isTrusted("acme", "PUBLIC-KEY"), true);
  assert.equal(trust.isTrusted("acme", "PUBLIC-KEY-LAIN"), false);

  assert.equal(trust.forget("acme"), true);
  assert.equal(trust.lookup("acme"), null);
});

test("data pin rusak diabaikan dan tidak membuat kepercayaan palsu", function () {
  const AM = boot();
  const backend = memoryBackend({
    "vinyl.module.trust.v1": JSON.stringify({
      schema: 1,
      publishers: {
        rusak: { keyId: "", publicKey: "", fingerprint: "x" },
        "acme": {
          keyId: "acme-2026",
          publicKey: "PUBLIC-KEY",
          fingerprint: FINGERPRINT,
          pinnedAt: 1000
        }
      }
    })
  });
  const trust = AM.ModuleTrust.create({ backend: backend });
  assert.equal(trust.lookup("rusak"), null);
  assert.ok(trust.lookup("acme"));
  assert.equal(trust.isTrusted("acme", "PUBLIC-KEY"), true);
});

test("skema asing tidak dipercaya", function () {
  const AM = boot();
  const backend = memoryBackend({
    "vinyl.module.trust.v1": JSON.stringify({ schema: 9, publishers: {} })
  });
  const trust = AM.ModuleTrust.create({ backend: backend });
  assert.equal(trust.lookup("acme"), null);
});

test("pin menolak data tidak valid dan backend yang gagal menulis", function () {
  const AM = boot();
  const trust = AM.ModuleTrust.create({ backend: memoryBackend() });
  assert.equal(trust.pin("acme", { keyId: "", publicKey: "x", fingerprint: FINGERPRINT }), false);
  assert.equal(
    trust.pin("acme", { keyId: "x", publicKey: "PUBLIC", fingerprint: "bukan-hex" }),
    false
  );

  const failing = {
    getItem: function () {
      return null;
    },
    setItem: function () {
      throw new Error("penuh");
    }
  };
  const broken = AM.ModuleTrust.create({ backend: failing });
  assert.equal(broken.pin("acme", { keyId: "x", publicKey: "PUBLIC", fingerprint: FINGERPRINT }), false);
});
