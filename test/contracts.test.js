// SPDX-License-Identifier: GPL-3.0-or-later
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const POLICY_SOURCE = fs.readFileSync(
  path.join(ROOT, "js", "playback-policy.js"),
  "utf8"
);
const CONTRACTS_SOURCE = fs.readFileSync(
  path.join(ROOT, "js", "contracts.js"),
  "utf8"
);

function boot() {
  const window = {};
  const sandbox = { window, console };
  vm.createContext(sandbox);
  vm.runInContext(POLICY_SOURCE, sandbox, { filename: "js/playback-policy.js" });
  vm.runInContext(CONTRACTS_SOURCE, sandbox, { filename: "js/contracts.js" });
  return window.AM.Contracts;
}

test("isOnlineId mengenali prefiks provider online dan menolak id lokal", function () {
  const contracts = boot();
  assert.equal(contracts.isOnlineId("youtube:4D7u5KF7SP8"), true);
  assert.equal(contracts.isOnlineId("itunes:12345"), true);
  assert.equal(contracts.isOnlineId("audius:track-1"), true);
  assert.equal(contracts.isOnlineId("trk_abc123"), false);
  assert.equal(contracts.isOnlineId(""), false);
  assert.equal(contracts.isOnlineId(null), false);
});

test("providerOf memakai provider eksplisit, prefiks id, lalu status online", function () {
  const contracts = boot();
  assert.equal(contracts.providerOf({ provider: "youtube", id: "x" }), "youtube");
  assert.equal(contracts.providerOf({ id: "audius:abc" }), "audius");
  assert.equal(contracts.providerOf({ id: "trk_1", online: true }), "youtube");
  assert.equal(contracts.providerOf({ id: "trk_1" }), "local");
  assert.equal(contracts.providerOf("itunes:99"), "itunes");
  assert.equal(contracts.providerOf("trk_1"), "local");
});

test("sourceRef mengambil sourceId dari prefiks dan membatasi kandidat", function () {
  const contracts = boot();
  const ref = contracts.sourceRef({
    id: "youtube:4D7u5KF7SP8",
    candidates: [
      "4D7u5KF7SP8",
      "4D7u5KF7SP8",
      "aaaaaaaaaaa",
      "bbbbbbbbbbb",
      "ccccccccccc",
      "ddddddddddd",
      "eeeeeeeeeee",
      "fffffffffff"
    ],
    externalUrl: "https://www.youtube.com/watch?v=4D7u5KF7SP8"
  });
  assert.equal(ref.provider, "youtube");
  assert.equal(ref.online, true);
  assert.equal(ref.sourceId, "4D7u5KF7SP8");
  assert.equal(ref.audioId, "4D7u5KF7SP8");
  assert.deepEqual(Array.from(ref.candidates), [
    "4D7u5KF7SP8",
    "aaaaaaaaaaa",
    "bbbbbbbbbbb",
    "ccccccccccc",
    "ddddddddddd",
    "eeeeeeeeeee"
  ]);
  assert.equal(
    ref.externalUrl,
    "https://www.youtube.com/watch?v=4D7u5KF7SP8"
  );
});

test("sourceRef menolak track tanpa id", function () {
  const contracts = boot();
  assert.equal(contracts.sourceRef(null), null);
  assert.equal(contracts.sourceRef({ title: "Tanpa id" }), null);
});

test("normalizeTrack mengisi default lagu online", function () {
  const contracts = boot();
  const track = contracts.normalizeTrack({
    id: "youtube:4D7u5KF7SP8",
    duration: 369.641,
    playCount: 2.9,
    lastPlayedAt: "1700000000000"
  });
  assert.equal(track.online, true);
  assert.equal(track.provider, "youtube");
  assert.equal(track.providerLabel, "YouTube");
  assert.equal(track.sourceId, "4D7u5KF7SP8");
  assert.equal(track.title, "YouTube");
  assert.equal(track.artist, "YouTube");
  assert.equal(track.duration, 370);
  assert.equal(track.playCount, 2);
  assert.equal(track.lastPlayedAt, 1700000000000);
  assert.deepEqual(Array.from(track.candidates), []);
});

test("normalizeTrack mempertahankan lagu lokal dan statusnya", function () {
  const contracts = boot();
  const track = contracts.normalizeTrack({
    id: "trk_abc123",
    title: "Lagu Lokal",
    artist: "Artis",
    duration: -5,
    playCount: -1,
    liked: true
  });
  assert.equal(track.online, false);
  assert.equal(track.provider, "local");
  assert.equal(track.providerLabel, "Perpustakaan");
  assert.equal(track.sourceId, "trk_abc123");
  assert.equal(track.title, "Lagu Lokal");
  assert.equal(track.artist, "Artis");
  assert.equal(track.duration, 0);
  assert.equal(track.playCount, 0);
  assert.equal(track.liked, true);
});

test("normalizeTrack menolak data tanpa id", function () {
  const contracts = boot();
  assert.equal(contracts.normalizeTrack(null), null);
  assert.equal(contracts.normalizeTrack({ title: "Tanpa id" }), null);
});

test("normalizePlaylist membuang id ganda/kosong dan mengisi waktu", function () {
  const contracts = boot();
  const playlist = contracts.normalizePlaylist({
    id: "pl_1",
    name: "  ",
    description: "  Deskripsi  ",
    trackIds: ["trk_1", "trk_1", "", null, "trk_2"],
    createdAt: 1000,
    updatedAt: 0
  });
  assert.equal(playlist.id, "pl_1");
  assert.equal(playlist.name, "Playlist tanpa judul");
  assert.equal(playlist.description, "Deskripsi");
  assert.deepEqual(Array.from(playlist.trackIds), ["trk_1", "trk_2"]);
  assert.equal(playlist.createdAt, 1000);
  assert.equal(playlist.updatedAt, 1000);
  assert.equal(contracts.normalizePlaylist({ name: "Tanpa id" }), null);
});

test("normalizePlayEvent menghasilkan snapshot riwayat yang konsisten", function () {
  const contracts = boot();
  const event = contracts.normalizePlayEvent(
    {
      id: "youtube:4D7u5KF7SP8",
      title: "Get Lucky",
      duration: 369.6,
      candidates: ["4D7u5KF7SP8", "aaaaaaaaaaa"],
      externalUrl: "https://www.youtube.com/watch?v=4D7u5KF7SP8"
    },
    1700000000000
  );
  assert.equal(event.trackId, "youtube:4D7u5KF7SP8");
  assert.equal(event.playedAt, 1700000000000);
  assert.equal(event.provider, "youtube");
  assert.equal(event.online, true);
  assert.equal(event.title, "Get Lucky");
  assert.equal(event.duration, 370);
  assert.deepEqual(Array.from(event.candidates), ["4D7u5KF7SP8", "aaaaaaaaaaa"]);
  assert.equal(contracts.normalizePlayEvent(null, 1), null);
  assert.equal(contracts.normalizePlayEvent({ title: "Tanpa id" }, 1), null);
});

test("validateProvider menerima antarmuka lengkap dan menandai yang kurang", function () {
  const contracts = boot();
  const complete = {
    id: "local",
    label: "Local",
    search() {},
    getTrack() {},
    getAvailability() {},
    resolvePlayback() {}
  };
  const completeResult = contracts.validateProvider(complete);
  assert.equal(completeResult.valid, true);
  assert.equal(completeResult.missing.length, 0);
  assert.equal(completeResult.invalid.length, 0);

  const partial = { id: "x", search() {}, resolvePlayback: "bukan fungsi" };
  const result = contracts.validateProvider(partial);
  assert.equal(result.valid, false);
  assert.deepEqual(Array.from(result.missing), ["getTrack", "getAvailability"]);
  assert.deepEqual(Array.from(result.invalid), ["resolvePlayback"]);

  const nothing = contracts.validateProvider(null);
  assert.equal(nothing.valid, false);
  assert.deepEqual(Array.from(nothing.missing), [
    "search",
    "getTrack",
    "getAvailability"
  ]);
});

test("createError memakai retryable sesuai kode dan bisa ditimpa", function () {
  const contracts = boot();
  const missing = contracts.createError("track-missing", "Hilang");
  assert.equal(missing.code, "track-missing");
  assert.equal(missing.retryable, false);

  const stalled = contracts.createError("stalled", "Lambat", { provider: "youtube" });
  assert.equal(stalled.retryable, true);
  assert.equal(stalled.provider, "youtube");

  const forced = contracts.createError("track-missing", "Hilang", { retryable: true });
  assert.equal(forced.retryable, true);
  assert.equal(contracts.isRetryable("media-error"), true);
  assert.equal(contracts.isRetryable("file-missing"), false);
});

test("shouldCountPlay mendelegasikan aturan ke PlaybackPolicy", function () {
  const contracts = boot();
  assert.equal(contracts.shouldCountPlay(29, false), false);
  assert.equal(contracts.shouldCountPlay(30, false), true);
  assert.equal(contracts.shouldCountPlay(2, true), true);
});

test("registry provider beku dan berisi label yang dipakai UI", function () {
  const contracts = boot();
  assert.equal(contracts.VERSION, 1);
  assert.equal(contracts.MAX_CANDIDATES, 6);
  assert.equal(Object.isFrozen(contracts.PROVIDERS), true);
  assert.equal(contracts.PROVIDERS.youtube.prefix, "youtube:");
  assert.equal(contracts.providerInfo("tidak-dikenal").id, "local");
});
