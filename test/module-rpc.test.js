// SPDX-License-Identifier: GPL-3.0-or-later
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const SOURCE = fs.readFileSync(path.join(ROOT, "js", "module-rpc.js"), "utf8");

function boot() {
  const window = {};
  const sandbox = { window, console };
  vm.createContext(sandbox);
  vm.runInContext(SOURCE, sandbox, { filename: "js/module-rpc.js" });
  return window.AM.ModuleRpc;
}

function request(overrides) {
  return Object.assign(
    {
      version: 1,
      type: "request",
      id: "req-1",
      method: "ping",
      params: {},
      token: "token-uji"
    },
    overrides || {}
  );
}

function response(overrides) {
  return Object.assign(
    {
      version: 1,
      type: "response",
      id: "req-1",
      ok: true,
      result: { pong: true }
    },
    overrides || {}
  );
}

test("permintaan valid dinormalisasi", function () {
  const rpc = boot();
  const result = rpc.validateRequest(request({ params: undefined, token: undefined }));
  assert.equal(result.ok, true);
  assert.deepEqual(JSON.parse(JSON.stringify(result.request)), {
    id: "req-1",
    method: "ping",
    params: {},
    token: ""
  });
});

test("pesan bukan objek, versi asing, dan jenis salah ditolak", function () {
  const rpc = boot();
  for (const value of [null, undefined, [], "x", 3]) {
    assert.equal(rpc.validateRequest(value).code, rpc.CODES.INVALID);
  }
  assert.equal(
    rpc.validateRequest(request({ version: 2 })).code,
    rpc.CODES.UNSUPPORTED_VERSION
  );
  assert.equal(
    rpc.validateRequest(request({ type: "response" })).code,
    rpc.CODES.INVALID
  );
  assert.equal(
    rpc.validateResponse(response({ type: "request" })).code,
    rpc.CODES.INVALID
  );
});

test("id wajib ada dan tidak boleh melewati batas", function () {
  const rpc = boot();
  assert.equal(rpc.validateRequest(request({ id: "" })).code, rpc.CODES.INVALID);
  assert.equal(rpc.validateRequest(request({ id: "   " })).code, rpc.CODES.INVALID);
  assert.equal(
    rpc.validateRequest(request({ id: "x".repeat(rpc.MAX_ID_LENGTH + 1) })).code,
    rpc.CODES.INVALID
  );
  assert.equal(
    rpc.validateRequest(request({ id: "x".repeat(rpc.MAX_ID_LENGTH) })).ok,
    true
  );
});

test("metode asing dan metode kosong ditolak", function () {
  const rpc = boot();
  assert.equal(
    rpc.validateRequest(request({ method: "admin.exec" })).code,
    rpc.CODES.UNKNOWN_METHOD
  );
  assert.equal(
    rpc.validateRequest(request({ method: "" })).code,
    rpc.CODES.INVALID
  );
  assert.equal(
    rpc.validateRequest(request({ method: "x".repeat(65) })).code,
    rpc.CODES.INVALID
  );
});

test("parameter harus objek atau array", function () {
  const rpc = boot();
  for (const value of ["x", 3, true]) {
    const result = rpc.validateRequest(request({ params: value }));
    assert.equal(result.ok, false);
    assert.equal(result.code, rpc.CODES.INVALID_PARAMS);
  }
  assert.equal(rpc.validateRequest(request({ params: [] })).ok, true);
  assert.equal(rpc.validateRequest(request({ params: null })).ok, true);
});

test("token yang terlalu panjang ditolak", function () {
  const rpc = boot();
  const result = rpc.validateRequest(
    request({ token: "x".repeat(rpc.MAX_TOKEN_LENGTH + 1) })
  );
  assert.equal(result.ok, false);
  assert.equal(result.code, rpc.CODES.INVALID_TOKEN);
});

test("pesan melewati batas ukuran ditolak sebelum handler", function () {
  const rpc = boot();
  const result = rpc.validateRequest(
    request({ params: { text: "x".repeat(rpc.MAX_MESSAGE_BYTES + 1) } })
  );
  assert.equal(result.ok, false);
  assert.equal(result.code, rpc.CODES.TOO_LARGE);
});

test("byteLength menghitung UTF-8 dan menolak nilai yang tidak bisa diserialisasi", function () {
  const rpc = boot();
  assert.equal(rpc.utf8Length("abc"), 3);
  assert.equal(rpc.utf8Length("é"), 2);
  assert.equal(rpc.utf8Length("😀"), 4);
  assert.equal(rpc.utf8Length("a😀b"), 6);
  assert.equal(rpc.byteLength({ a: 1 }), 7);
  const circular = {};
  circular.self = circular;
  assert.equal(rpc.byteLength(circular), -1);
  assert.equal(rpc.byteLength(undefined), -1);
});

test("respons sukses dan gagal divalidasi", function () {
  const rpc = boot();
  const ok = rpc.validateResponse(response());
  assert.equal(ok.ok, true);
  assert.deepEqual(JSON.parse(JSON.stringify(ok.response)), {
    id: "req-1",
    ok: true,
    result: { pong: true }
  });

  const empty = rpc.validateResponse(response({ result: undefined }));
  assert.equal(empty.ok, true);
  assert.equal(empty.response.result, null);

  const failed = rpc.validateResponse(
    response({ ok: false, result: undefined, error: { code: "x", message: "gagal" } })
  );
  assert.equal(failed.ok, true);
  assert.deepEqual(JSON.parse(JSON.stringify(failed.response)), {
    id: "req-1",
    ok: false,
    error: { code: "x", message: "gagal" }
  });
});

test("respons dengan status, error, atau ukuran tidak valid ditolak", function () {
  const rpc = boot();
  assert.equal(
    rpc.validateResponse(response({ ok: "yes" })).code,
    rpc.CODES.INVALID_RESPONSE
  );
  assert.equal(
    rpc.validateResponse(response({ ok: false, result: undefined })).code,
    rpc.CODES.INVALID_RESPONSE
  );
  assert.equal(
    rpc.validateResponse(
      response({ ok: false, result: undefined, error: { code: "", message: "x" } })
    ).code,
    rpc.CODES.INVALID_RESPONSE
  );
  assert.equal(
    rpc.validateResponse(
      response({
        ok: false,
        result: undefined,
        error: { code: "x".repeat(201), message: "x" }
      })
    ).code,
    rpc.CODES.INVALID_RESPONSE
  );
  assert.equal(
    rpc.validateResponse(response({ result: "x".repeat(rpc.MAX_MESSAGE_BYTES + 1) })).code,
    rpc.CODES.TOO_LARGE
  );
});

test("pemetaan metode dan permission konsisten", function () {
  const rpc = boot();
  assert.equal(rpc.permissionFor("ping"), null);
  assert.equal(rpc.permissionFor("library.search"), "library.read");
  assert.equal(rpc.permissionFor("playlist.addTracks"), "playlist.write");
  assert.equal(rpc.permissionFor("storage.set"), "storage.module");
  assert.equal(rpc.permissionFor("network.fetch"), "network");
  assert.equal(rpc.permissionFor("admin.exec"), undefined);
  assert.equal(rpc.isKnownMethod("ping"), true);
  assert.equal(rpc.isKnownMethod(" ping "), true);
  assert.equal(rpc.isKnownMethod("admin.exec"), false);
  assert.deepEqual(
    Array.from(rpc.methodNames()),
    Array.from(rpc.methodNames()).slice().sort()
  );
  assert.ok(rpc.methodNames().indexOf("queue.add") >= 0);
});
