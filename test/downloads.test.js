// SPDX-License-Identifier: GPL-3.0-or-later
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const SOURCE = fs.readFileSync(path.join(__dirname, "..", "js", "downloads.js"), "utf8");

// Timer langsung agar backoff retry tidak memperlambat test.
function fastTimer(fn) {
  fn();
  return 0;
}

function okChunk(text, start, total, type) {
  const bytes = Buffer.from(text, "utf8");
  return {
    ok: true,
    status: 206,
    headers: {
      get(name) {
        const key = String(name).toLowerCase();
        if (key === "content-type") return type || "audio/webm";
        if (key === "content-range") {
          return "bytes " + start + "-" + (start + bytes.length - 1) + "/" + total;
        }
        return null;
      }
    },
    async arrayBuffer() {
      return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    },
    async json() {
      return null;
    }
  };
}

function statusResponse(status) {
  return {
    ok: false,
    status,
    body: null,
    headers: { get() { return null; } },
    async arrayBuffer() { return new ArrayBuffer(0); },
    async json() { return { error: "Server menolak (" + status + ")." }; }
  };
}

function boot(sequence) {
  const calls = [];
  const created = [];
  const fetch = async (url, options) => {
    calls.push({ url, headers: (options && options.headers) || {} });
    const next = sequence.shift();
    if (!next) throw new Error("fetch tak terduga untuk " + url);
    return next();
  };
  const window = {
    API_BASE: "",
    location: { hostname: "example.com" },
    setTimeout: fastTimer
  };
  const document = {
    createElement() {
      return { style: {}, click() {}, remove() {} };
    },
    body: { appendChild() {} }
  };
  const sandbox = {
    window,
    document,
    console,
    fetch,
    Blob,
    URL: {
      createObjectURL(blob) {
        created.push(blob);
        return "blob:test";
      },
      revokeObjectURL() {}
    },
    setTimeout: fastTimer,
    clearTimeout() {}
  };
  vm.createContext(sandbox);
  vm.runInContext(SOURCE, sandbox, { filename: "js/downloads.js" });

  const AM = window.AM;
  const handle = { el: null, dismiss() {}, progressAt: 0 };
  AM.UI = { toast() { return handle; } };
  AM.Library = { getSetting() { return "high"; } };
  return { AM, calls, created };
}

const TRACK = {
  id: "youtube:test",
  provider: "youtube",
  sourceId: "abcdefghijk",
  title: "Song",
  artist: "Artist",
  songTitle: "Song"
};

test("unduhan mengulang potongan yang gagal sementara lalu merangkainya", async function () {
  const { AM, calls, created } = boot([
    () => statusResponse(503),
    () => statusResponse(503),
    () => okChunk("abcd", 0, 8),
    () => okChunk("efgh", 4, 8)
  ]);

  const result = await AM.Downloads.download(TRACK, "high");
  assert.ok(result, "unduhan harus berhasil setelah retry");
  assert.equal(result.name, "Artist - Song.webm");
  assert.equal(result.format, "OPUS");

  assert.equal(calls.length, 4, "dua kegagalan diulang, lalu dua potongan sukses");
  assert.equal(calls[0].url, "/api/download?video=abcdefghijk&quality=high");
  assert.equal(calls[0].headers.Range, "bytes=0-4194303");
  assert.equal(calls[1].headers.Range, "bytes=0-4194303");
  assert.equal(calls[2].headers.Range, "bytes=0-4194303");
  assert.equal(calls[3].headers.Range, "bytes=4-4194307");

  assert.equal(created.length, 1, "blob disimpan sekali");
  const text = Buffer.from(await created[0].arrayBuffer()).toString("utf8");
  assert.equal(text, "abcdefgh");
});

test("penolakan permanen tidak diulang", async function () {
  const { AM, calls } = boot([() => statusResponse(404)]);
  const result = await AM.Downloads.download(TRACK, "high");
  assert.equal(result, null);
  assert.equal(calls.length, 1, "status 404 tidak boleh dicoba ulang");
});

test("kegagalan sementara berhenti setelah batas retry", async function () {
  const { AM, calls } = boot([
    () => statusResponse(503),
    () => statusResponse(503),
    () => statusResponse(503),
    () => statusResponse(503),
    () => statusResponse(503)
  ]);
  const result = await AM.Downloads.download(TRACK, "high");
  assert.equal(result, null);
  assert.equal(calls.length, 4, "satu percobaan awal + tiga retry");
});
