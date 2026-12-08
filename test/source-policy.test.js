// SPDX-License-Identifier: GPL-3.0-or-later
const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");

const policy = require("../api/_source-policy");

const ORIGINAL = {
  VERCEL: process.env.VERCEL,
  FLAG: process.env.VINYL_ALLOW_UNVERIFIED_STREAMING
};

function restore() {
  if (ORIGINAL.VERCEL === undefined) delete process.env.VERCEL;
  else process.env.VERCEL = ORIGINAL.VERCEL;
  if (ORIGINAL.FLAG === undefined) delete process.env.VINYL_ALLOW_UNVERIFIED_STREAMING;
  else process.env.VINYL_ALLOW_UNVERIFIED_STREAMING = ORIGINAL.FLAG;
}

beforeEach(function () {
  delete process.env.VERCEL;
  delete process.env.VINYL_ALLOW_UNVERIFIED_STREAMING;
});

afterEach(restore);

test("server lokal selalu boleh memakai proxy dan unduhan", function () {
  assert.equal(policy.isServerless(), false);
  assert.equal(policy.allowUnverifiedStreaming(), true);
  assert.equal(policy.canUseStreamEndpoint(), true);
  assert.equal(policy.canDownload(), true);
  assert.equal(policy.policyName(), "unverified-allowed");
  assert.deepEqual(policy.engines(), {
    iframe: true,
    invidious: true,
    proxy: true
  });
});

test("web ketat hanya mengizinkan iframe resmi", function () {
  process.env.VERCEL = "1";
  assert.equal(policy.isServerless(), true);
  assert.equal(policy.allowUnverifiedStreaming(), false);
  assert.equal(policy.canUseStreamEndpoint(), false);
  assert.equal(policy.canDownload(), false);
  assert.equal(policy.policyName(), "official-only");
  assert.deepEqual(policy.engines(), {
    iframe: true,
    invidious: false,
    proxy: false
  });
});

test("flag eksplisit membuka kembali proxy dan Invidious di web", function () {
  process.env.VERCEL = "1";
  for (const value of ["1", "true", "YES", "on"]) {
    process.env.VINYL_ALLOW_UNVERIFIED_STREAMING = value;
    assert.equal(policy.allowUnverifiedStreaming(), true, value);
    assert.equal(policy.canUseStreamEndpoint(), true, value);
    assert.equal(policy.canDownload(), true, value);
    assert.equal(policy.policyName(), "unverified-allowed", value);
    assert.deepEqual(policy.engines(), {
      iframe: true,
      invidious: true,
      proxy: true
    });
  }
});

test("nilai flag lain tetap menutup ekstraksi di web", function () {
  process.env.VERCEL = "1";
  for (const value of ["", "0", "false", "no", "off", "iya"]) {
    process.env.VINYL_ALLOW_UNVERIFIED_STREAMING = value;
    assert.equal(policy.allowUnverifiedStreaming(), false, value);
    assert.equal(policy.engines().proxy, false, value);
    assert.equal(policy.engines().invidious, false, value);
  }
});
