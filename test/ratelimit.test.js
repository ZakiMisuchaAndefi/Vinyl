// SPDX-License-Identifier: GPL-3.0-or-later
const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");

const rl = require("../api/_ratelimit");

const WINDOW_MS = 60 * 1000;

function request(headers, remoteAddress) {
  return { headers: headers || {}, socket: { remoteAddress: remoteAddress || "" } };
}

function fakeResponse() {
  const state = { headers: {}, statusCode: 200, body: null };
  return {
    state,
    setHeader(name, value) {
      state.headers[name] = value;
    },
    status(code) {
      state.statusCode = code;
      return this;
    },
    json(payload) {
      state.body = payload;
      return this;
    }
  };
}

beforeEach(function () {
  rl._reset();
});

test("clientIp memilih IP pertama dari x-forwarded-for", function () {
  assert.equal(
    rl.clientIp(request({ "x-forwarded-for": "1.2.3.4, 5.6.7.8" })),
    "1.2.3.4"
  );
});

test("clientIp jatuh ke x-real-ip lalu socket", function () {
  assert.equal(rl.clientIp(request({ "x-real-ip": "9.9.9.9" })), "9.9.9.9");
  assert.equal(rl.clientIp(request({}, "127.0.0.1")), "127.0.0.1");
  assert.equal(rl.clientIp(request({})), "unknown");
});

test("take mengizinkan sampai batas lalu menolak", function () {
  const req = request({ "x-forwarded-for": "1.1.1.1" });
  const now = 1000;
  for (let i = 1; i <= 3; i += 1) {
    const result = rl.take(req, "search", 3, now);
    assert.equal(result.allowed, true);
    assert.equal(result.remaining, 3 - i);
  }
  const blocked = rl.take(req, "search", 3, now);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.remaining, 0);
  assert.ok(blocked.resetSeconds >= 1);
});

test("batas terpisah per endpoint dan per IP", function () {
  const now = 2000;
  const a = request({ "x-forwarded-for": "2.2.2.2" });
  const b = request({ "x-forwarded-for": "3.3.3.3" });
  assert.equal(rl.take(a, "search", 1, now).allowed, true);
  assert.equal(rl.take(a, "search", 1, now).allowed, false);
  // Endpoint lain tidak terpengaruh.
  assert.equal(rl.take(a, "radio", 1, now).allowed, true);
  // IP lain tidak terpengaruh.
  assert.equal(rl.take(b, "search", 1, now).allowed, true);
});

test("jendela hitung ulang setelah WINDOW_MS", function () {
  const req = request({ "x-forwarded-for": "4.4.4.4" });
  assert.equal(rl.take(req, "search", 1, 0).allowed, true);
  assert.equal(rl.take(req, "search", 1, 500).allowed, false);
  // Tepat setelah jendela berakhir, kuota pulih.
  assert.equal(rl.take(req, "search", 1, WINDOW_MS + 1).allowed, true);
});

test("guard mengirim 429 dan header saat batas terlampaui", function () {
  const req = request({ "x-forwarded-for": "5.5.5.5" });
  const res = fakeResponse();
  assert.equal(rl.guard(req, res, "download", 1), true);
  assert.equal(res.state.headers["X-RateLimit-Limit"], "1");
  assert.equal(res.state.headers["X-RateLimit-Remaining"], "0");

  assert.equal(rl.guard(req, res, "download", 1), false);
  assert.equal(res.state.statusCode, 429);
  assert.ok(res.state.body && typeof res.state.body.error === "string");
  assert.ok(res.state.headers["Retry-After"]);
});
