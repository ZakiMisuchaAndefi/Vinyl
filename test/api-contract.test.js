// SPDX-License-Identifier: GPL-3.0-or-later
const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");

const rl = require("../api/_ratelimit");

const handlers = {
  health: require("../api/health"),
  search: require("../api/search"),
  radio: require("../api/radio"),
  resolve: require("../api/resolve"),
  lossless: require("../api/lossless"),
  download: require("../api/download"),
  stream: require("../api/stream")
};

function fakeResponse() {
  const state = { headers: {}, statusCode: 200, body: null, ended: false };
  return {
    state,
    headersSent: false,
    writableEnded: false,
    setHeader(name, value) {
      state.headers[name] = value;
    },
    status(code) {
      state.statusCode = code;
      return this;
    },
    json(payload) {
      state.body = payload;
      this.headersSent = true;
      return this;
    },
    send(payload) {
      state.body = payload;
      this.headersSent = true;
      return this;
    },
    end(payload) {
      state.body = payload === undefined ? null : payload;
      this.ended = true;
      this.writableEnded = true;
      this.headersSent = true;
      return this;
    },
    destroy() {},
    on() {}
  };
}

async function call(name, query, headers) {
  const req = {
    method: "GET",
    query: query || {},
    headers: headers || {},
    socket: { remoteAddress: "203.0.113.9" }
  };
  const res = fakeResponse();
  await handlers[name](req, res);
  return res.state;
}

beforeEach(function () {
  rl._reset();
});

test("search menolak kueri kosong", async function () {
  const empty = await call("search", { q: "" });
  assert.equal(empty.statusCode, 400);
  assert.ok(empty.body && typeof empty.body.error === "string");

  const spaces = await call("search", { q: "   " });
  assert.equal(spaces.statusCode, 400);
});

test("radio dan resolve menolak ID video tidak valid", async function () {
  const radio = await call("radio", { id: "bukan-id" });
  assert.equal(radio.statusCode, 400);

  const resolve = await call("resolve", { id: "short" });
  assert.equal(resolve.statusCode, 400);
});

test("lossless menolak judul kosong", async function () {
  const result = await call("lossless", { title: "   " });
  assert.equal(result.statusCode, 400);
});

test("download menolak tanpa track atau video", async function () {
  const result = await call("download", {});
  assert.equal(result.statusCode, 400);
  assert.ok(result.body && typeof result.body.error === "string");
  // Header keamanan tetap dipasang sebelum validasi.
  assert.equal(result.headers["X-Content-Type-Options"], "nosniff");
});

test("stream menolak ID atau URL yang tidak valid", async function () {
  const badId = await call("stream", { id: "short" });
  assert.equal(badId.statusCode, 400);

  const noTarget = await call("stream", {});
  assert.equal(noTarget.statusCode, 400);
});

test("endpoint ber-rate-limit mengirim header batas", async function () {
  const result = await call("search", { q: "" });
  assert.equal(result.headers["X-RateLimit-Limit"], "60");
  assert.ok(result.headers["X-RateLimit-Remaining"] !== undefined);
});

test("stream tidak memasang header rate limit", async function () {
  const result = await call("stream", { id: "short" });
  assert.equal(result.headers["X-RateLimit-Limit"], undefined);
});

// I8: `innertube` menandakan pencarian/radio tersedia di server, sedangkan
// `engine` adalah jalur audio. Di server lokal engine = proxy dan audio
// same-origin bisa diproses Web Audio.
test("health non-Vercel: engine proxy dan audio bisa diproses", async function () {
  const previous = process.env.VERCEL;
  delete process.env.VERCEL;
  try {
    const result = await call("health", {});
    assert.equal(result.statusCode, 200);
    assert.equal(result.body.engine, "proxy");
    assert.equal(result.body.innertube, true);
    assert.equal(result.body.instance, null);
    assert.equal(result.body.canProcessAudio, true);
    assert.equal(result.body.downloads, true);
    assert.equal(result.body.sourcePolicy, "unverified-allowed");
    assert.deepEqual(result.body.engines, {
      iframe: true,
      invidious: true,
      proxy: true
    });
  } finally {
    if (previous === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = previous;
  }
});

test("health Vercel ketat: iframe resmi tanpa unduhan atau Invidious", async function () {
  const previous = {
    VERCEL: process.env.VERCEL,
    FLAG: process.env.VINYL_ALLOW_UNVERIFIED_STREAMING
  };
  process.env.VERCEL = "1";
  delete process.env.VINYL_ALLOW_UNVERIFIED_STREAMING;
  try {
    const result = await call("health", {});
    assert.equal(result.statusCode, 200);
    assert.equal(result.body.engine, "iframe");
    assert.equal(result.body.instance, null);
    assert.equal(result.body.downloads, false);
    assert.equal(result.body.canProcessAudio, false);
    assert.equal(result.body.sourcePolicy, "official-only");
    assert.deepEqual(result.body.engines, {
      iframe: true,
      invidious: false,
      proxy: false
    });
  } finally {
    if (previous.VERCEL === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = previous.VERCEL;
    if (previous.FLAG === undefined) delete process.env.VINYL_ALLOW_UNVERIFIED_STREAMING;
    else process.env.VINYL_ALLOW_UNVERIFIED_STREAMING = previous.FLAG;
  }
});

test("stream dan download menolak 403 di Vercel ketat", async function () {
  const previous = {
    VERCEL: process.env.VERCEL,
    FLAG: process.env.VINYL_ALLOW_UNVERIFIED_STREAMING
  };
  process.env.VERCEL = "1";
  delete process.env.VINYL_ALLOW_UNVERIFIED_STREAMING;
  try {
    const stream = await call("stream", { id: "dQw4w9WgXcQ" });
    assert.equal(stream.statusCode, 403);
    assert.equal(stream.body.code, "source-policy");

    const download = await call("download", { video: "dQw4w9WgXcQ" });
    assert.equal(download.statusCode, 403);
    assert.equal(download.body.code, "source-policy");
  } finally {
    if (previous.VERCEL === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = previous.VERCEL;
    if (previous.FLAG === undefined) delete process.env.VINYL_ALLOW_UNVERIFIED_STREAMING;
    else process.env.VINYL_ALLOW_UNVERIFIED_STREAMING = previous.FLAG;
  }
});
