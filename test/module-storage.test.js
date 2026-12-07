// SPDX-License-Identifier: GPL-3.0-or-later
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const SOURCE = fs.readFileSync(
  path.join(ROOT, "js", "module-storage.js"),
  "utf8"
);

function boot() {
  const window = {};
  const sandbox = { window, console };
  vm.createContext(sandbox);
  vm.runInContext(SOURCE, sandbox, { filename: "js/module-storage.js" });
  return window.AM.ModuleStorage;
}

function backend(options) {
  const opts = options || {};
  const map = opts.map || new Map();
  const failing = opts.failing || {};
  return {
    map: map,
    keys: function () {
      return Array.from(map.keys());
    },
    getItem: function (key) {
      if (failing.get) throw failing.get;
      return map.has(key) ? map.get(key) : null;
    },
    setItem: function (key, value) {
      if (failing.set) throw failing.set;
      map.set(key, value);
    },
    removeItem: function (key) {
      if (failing.remove) throw failing.remove;
      map.delete(key);
    }
  };
}

function store(moduleStorage, options) {
  return moduleStorage.createStore(
    Object.assign(
      { moduleId: "acme.source", backend: backend(), quotaBytes: 1024 },
      options || {}
    )
  );
}

test("namespaceFor memvalidasi id modul", function () {
  const storage = boot();
  assert.equal(storage.namespaceFor("acme.source"), "vinyl.module.v1:acme.source:");
  assert.equal(storage.namespaceFor(""), "");
  assert.equal(storage.namespaceFor("../evil"), "");
  assert.equal(storage.namespaceFor("a:b"), "");
  assert.equal(storage.namespaceFor("a".repeat(65)), "");
});

test("createStore menolak opsi atau backend yang tidak lengkap", function () {
  const storage = boot();
  for (const value of [null, undefined, [], "x", {}]) {
    assert.equal(storage.createStore(value), null);
  }
  assert.equal(storage.createStore({ moduleId: "", backend: backend() }), null);
  assert.equal(storage.createStore({ moduleId: "acme.source" }), null);
  assert.equal(
    storage.createStore({ moduleId: "acme.source", backend: { getItem: function () {} } }),
    null
  );
});

test("set dan get menyimpan JSON dengan tipe yang sama", function () {
  const storage = boot();
  const s = store(storage);
  const values = [
    ["string", "halo"],
    ["number", 42],
    ["boolean", false],
    ["null", null],
    ["object", { a: 1, b: [2, 3] }],
    ["array", ["x", { y: true }]]
  ];
  values.forEach(function (pair) {
    const result = s.set(pair[0], pair[1]);
    assert.equal(result.ok, true, pair[0]);
    assert.equal(JSON.stringify(s.get(pair[0], "fallback")), JSON.stringify(pair[1]));
  });
  assert.equal(s.get("missing", "fallback"), "fallback");
});

test("kunci tidak valid ditolak dan tidak menulis apa pun", function () {
  const storage = boot();
  const s = store(storage);
  for (const key of ["", "a".repeat(65), "a b", "a/b", "../a", null, 3]) {
    const result = s.set(key, 1);
    assert.equal(result.ok, false);
    assert.equal(result.code, "invalid-key");
  }
  assert.deepEqual(Array.from(s.keys()), []);
});

test("nilai yang tidak bisa diserialisasi ditolak", function () {
  const storage = boot();
  const s = store(storage);
  const circular = {};
  circular.self = circular;
  for (const value of [undefined, function () {}, Symbol("x"), circular]) {
    const result = s.set("key", value);
    assert.equal(result.ok, false);
    assert.equal(result.code, "invalid-value");
  }
});

test("usage menghitung byte kunci dan nilai JSON", function () {
  const storage = boot();
  const s = store(storage, { quotaBytes: 4096 });
  assert.equal(s.usage(), 0);
  s.set("a", "héllo");
  const expected =
    storage.utf8Length("a") + storage.utf8Length(JSON.stringify("héllo"));
  assert.equal(s.usage(), expected);
  s.set("b", { x: 1 });
  assert.equal(
    s.usage(),
    expected + storage.utf8Length("b") + storage.utf8Length(JSON.stringify({ x: 1 }))
  );
});

test("kuota per modul menolak tulisan yang melewati batas", function () {
  const storage = boot();
  const b = backend();
  const s = storage.createStore({ moduleId: "acme.source", backend: b, quotaBytes: 32 });
  const first = s.set("a", "1234567890");
  assert.equal(first.ok, true);
  const usage = s.usage();

  const tooBig = s.set("b", "x".repeat(50));
  assert.equal(tooBig.ok, false);
  assert.equal(tooBig.code, "quota");
  assert.equal(tooBig.usage, usage);
  assert.equal(s.get("b", null), null);
  assert.equal(s.usage(), usage);
});

test("mengganti nilai menyesuaikan usage dan bisa mengecil", function () {
  const storage = boot();
  const s = store(storage, { quotaBytes: 4096 });
  s.set("a", "panjang sekali");
  const afterFirst = s.usage();
  s.set("a", "x");
  const afterSmall = s.usage();
  assert.ok(afterSmall < afterFirst);
  assert.equal(s.get("a"), "x");
});

test("remove dan clear hanya menyentuh namespace modul sendiri", function () {
  const storage = boot();
  const b = backend();
  const one = storage.createStore({ moduleId: "one.module", backend: b, quotaBytes: 4096 });
  const two = storage.createStore({ moduleId: "two.module", backend: b, quotaBytes: 4096 });
  one.set("a", 1);
  one.set("b", 2);
  two.set("a", 3);
  assert.deepEqual(Array.from(one.keys()).sort(), ["a", "b"]);
  assert.deepEqual(Array.from(two.keys()), ["a"]);

  assert.equal(one.remove("a"), true);
  assert.equal(one.remove("a"), false);
  assert.equal(one.get("a", null), null);
  assert.equal(two.get("a"), 3);

  one.clear();
  assert.deepEqual(Array.from(one.keys()), []);
  assert.equal(two.get("a"), 3);
});

test("store baru membaca data lama dari backend yang sama", function () {
  const storage = boot();
  const b = backend();
  const first = storage.createStore({ moduleId: "acme.source", backend: b });
  first.set("token", { value: "abc" });
  const second = storage.createStore({ moduleId: "acme.source", backend: b });
  assert.equal(JSON.stringify(second.get("token")), JSON.stringify({ value: "abc" }));
  assert.equal(second.usage(), first.usage());
});

test("kuota penuh dari backend dilaporkan sebagai storage-full", function () {
  const storage = boot();
  const error = new Error("penuh");
  error.name = "QuotaExceededError";
  const s = storage.createStore({
    moduleId: "acme.source",
    backend: backend({ failing: { set: error } }),
    quotaBytes: 1024
  });
  const result = s.set("a", 1);
  assert.equal(result.ok, false);
  assert.equal(result.code, "storage-full");
});

test("error backend lain tidak melempar ke pemanggil", function () {
  const storage = boot();
  const b = backend({ failing: { get: new Error("rusak") } });
  const s = storage.createStore({ moduleId: "acme.source", backend: b });
  assert.equal(s.get("a", "fallback"), "fallback");
});

test("data rusak di backend dikembalikan sebagai fallback", function () {
  const storage = boot();
  const b = backend();
  b.map.set("vinyl.module.v1:acme.source:bad", "{bukan json");
  const s = storage.createStore({ moduleId: "acme.source", backend: b });
  assert.equal(s.get("bad", "fallback"), "fallback");
  assert.ok(s.usage() > 0);
});

test("batas kuota dirapikan ke nilai aman", function () {
  const storage = boot();
  const tiny = store(storage, { quotaBytes: 0 });
  assert.equal(tiny.quota, 0);
  assert.equal(tiny.set("a", 1).code, "quota");

  const huge = store(storage, { quotaBytes: 999999999 });
  assert.equal(huge.quota, storage.MAX_QUOTA_BYTES);

  const fallback = store(storage, { quotaBytes: "besar" });
  assert.equal(fallback.quota, storage.DEFAULT_QUOTA_BYTES);
});

test("utf8Length menghitung ASCII, aksen, dan emoji", function () {
  const storage = boot();
  assert.equal(storage.utf8Length("abc"), 3);
  assert.equal(storage.utf8Length("é"), 2);
  assert.equal(storage.utf8Length("😀"), 4);
  assert.equal(storage.utf8Length("a😀b"), 6);
});
