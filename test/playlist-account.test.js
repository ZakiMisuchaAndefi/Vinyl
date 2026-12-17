"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const playlist = require("../api/playlist");
const account = require("../api/account");
const ratelimit = require("../api/_ratelimit");

function mockRes() {
  const headers = {};
  return {
    statusCode: 200,
    headers,
    body: null,
    setHeader(key, value) {
      headers[String(key).toLowerCase()] = value;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    }
  };
}

test("playlist.parseInput mengenali tautan dan ID YouTube, Spotify, dan Apple Music", () => {
  const yt = playlist.parseInput("https://music.youtube.com/playlist?list=PL1234567890abcdef");
  assert.equal(yt.source, "youtube");
  assert.equal(yt.id, "PL1234567890abcdef");

  const ytRaw = playlist.parseInput("VLPLabcdef12345678");
  assert.equal(ytRaw.source, "youtube");
  assert.equal(ytRaw.id, "PLabcdef12345678");

  const sp = playlist.parseInput("https://open.spotify.com/intl-id/playlist/37i9dQZF1DXcBWIGoYBM5M?si=xyz");
  assert.equal(sp.source, "spotify");
  assert.equal(sp.id, "37i9dQZF1DXcBWIGoYBM5M");

  const spUri = playlist.parseInput("spotify:playlist:37i9dQZF1DXcBWIGoYBM5M");
  assert.equal(spUri.source, "spotify");
  assert.equal(spUri.id, "37i9dQZF1DXcBWIGoYBM5M");

  const am = playlist.parseInput("https://user:pass@music.apple.com:8443/id/playlist/chill-vibes/pl.u-12345678?l=en#top");
  assert.equal(am.source, "apple");
  assert.equal(am.id, "pl.u-12345678");
  assert.equal(am.url, "https://music.apple.com/id/playlist/chill-vibes/pl.u-12345678");

  assert.throws(() => playlist.parseInput("https://example.com/playlist/123"), /belum didukung/i);
  assert.throws(() => playlist.parseInput(""), /Tempel tautan/i);
});

test("playlist.parseSpotifyHtml mengekstrak daftar lagu dan melewati episode/tidak tersedia", () => {
  const nextData = {
    props: {
      pageProps: {
        state: {
          data: {
            entity: {
              name: "Lagu Malam",
              subtitle: "Tester",
              coverArt: { sources: [{ url: "https://i.scdn.co/image/abc" }] },
              trackList: [
                { title: "Hujan", subtitle: "Band A", duration: 215000, uri: "spotify:track:1", isPlayable: true },
                { title: "Podcast", subtitle: "Host", duration: 600000, uri: "spotify:episode:2", isPlayable: true },
                { title: "Hilang", subtitle: "Band B", duration: 180000, uri: "spotify:track:3", isPlayable: false }
              ]
            }
          }
        }
      }
    }
  };
  const html = '<html><script id="__NEXT_DATA__" type="application/json">' + JSON.stringify(nextData) + "</script></html>";
  const parsed = playlist.parseSpotifyHtml(html);
  assert.equal(parsed.title, "Lagu Malam");
  assert.equal(parsed.tracks.length, 1);
  assert.equal(parsed.tracks[0].title, "Hujan");
  assert.equal(parsed.tracks[0].artist, "Band A");
  assert.equal(parsed.tracks[0].duration, 215);
});

test("playlist.parseAppleHtml mendukung serialized-server-data bentuk array, objek, dan JSON-LD", () => {
  const sections = [
    {
      itemKind: "containerDetailHeaderLockup",
      items: [{ title: "Senja", subtitleLinks: [{ title: "Kurator" }] }]
    },
    {
      itemKind: "trackLockup",
      items: [
        { id: "101", title: "Pulang", artistName: "Artis X", duration: 240000 }
      ]
    }
  ];

  const htmlArray =
    '<script id="serialized-server-data" type="application/json">' +
    JSON.stringify([{ data: { sections } }]) +
    "</script>";
  const parsedArray = playlist.parseAppleHtml(htmlArray);
  assert.equal(parsedArray.title, "Senja");
  assert.equal(parsedArray.tracks.length, 1);
  assert.equal(parsedArray.tracks[0].title, "Pulang");
  assert.equal(parsedArray.tracks[0].duration, 240);

  const htmlObj =
    '<script id="serialized-server-data" type="application/json">' +
    JSON.stringify({ data: [{ data: { sections } }] }) +
    "</script>";
  const parsedObj = playlist.parseAppleHtml(htmlObj);
  assert.equal(parsedObj.title, "Senja");
  assert.equal(parsedObj.tracks.length, 1);

  const htmlLd =
    '<script type="application/ld+json">' +
    JSON.stringify({
      "@type": "MusicPlaylist",
      name: "Fallback LD",
      track: [{ name: "Malam", byArtist: { name: "Artis Y" }, duration: "PT3M12S" }]
    }) +
    "</script>";
  const parsedLd = playlist.parseAppleHtml(htmlLd);
  assert.equal(parsedLd.title, "Fallback LD");
  assert.equal(parsedLd.tracks[0].duration, 192);
});

test("playlist.pickBestVideo memilih kecocokan terbaik dan menolak hasil tidak relevan", () => {
  const best = playlist.pickBestVideo(
    { title: "Fix You", artist: "Coldplay" },
    [
      { id: "aaaaaaaaaaa", title: "Random Podcast", uploaderName: "Someone" },
      { id: "k4V3Mo61fJM", title: "Fix You", uploaderName: "Coldplay" }
    ]
  );
  assert.equal(best && best.id, "k4V3Mo61fJM");

  const none = playlist.pickBestVideo(
    { title: "Fix You", artist: "Coldplay" },
    [{ id: "bbbbbbbbbbb", title: "Cooking Tutorial", uploaderName: "Chef" }]
  );
  assert.equal(none, null);
});

test("account memakai scope baca-saja dan menolak start bila env OAuth belum diatur", async () => {
  ratelimit._reset();
  assert.equal(account._scope, "https://www.googleapis.com/auth/youtube.readonly");

  const prevId = process.env.YOUTUBE_OAUTH_CLIENT_ID;
  const prevSecret = process.env.YOUTUBE_OAUTH_CLIENT_SECRET;
  delete process.env.YOUTUBE_OAUTH_CLIENT_ID;
  delete process.env.YOUTUBE_OAUTH_CLIENT_SECRET;

  try {
    const resStatus = mockRes();
    await account({ method: "GET", headers: {} }, resStatus);
    assert.equal(resStatus.statusCode, 200);
    assert.equal(resStatus.body.configured, false);

    const resStart = mockRes();
    await account({ method: "POST", headers: {}, body: { action: "start" } }, resStart);
    assert.equal(resStart.statusCode, 503);

    const resNoToken = mockRes();
    await account({ method: "POST", headers: {}, body: { action: "playlists" } }, resNoToken);
    assert.equal(resNoToken.statusCode, 401);

    process.env.YOUTUBE_OAUTH_CLIENT_ID = "test-client-id";
    process.env.YOUTUBE_OAUTH_CLIENT_SECRET = "test-client-secret";
    const resConfigured = mockRes();
    await account({ method: "POST", headers: {}, body: { action: "status" } }, resConfigured);
    assert.equal(resConfigured.statusCode, 200);
    assert.equal(resConfigured.body.configured, true);
  } finally {
    if (prevId == null) delete process.env.YOUTUBE_OAUTH_CLIENT_ID;
    else process.env.YOUTUBE_OAUTH_CLIENT_ID = prevId;
    if (prevSecret == null) delete process.env.YOUTUBE_OAUTH_CLIENT_SECRET;
    else process.env.YOUTUBE_OAUTH_CLIENT_SECRET = prevSecret;
  }
});

test("account.parseIsoDuration mengonversi durasi ISO 8601 ke detik", () => {
  assert.equal(account.parseIsoDuration("PT3M45S"), 225);
  assert.equal(account.parseIsoDuration("PT1H2M3S"), 3723);
  assert.equal(account.parseIsoDuration("invalid"), 0);
});

test("account mendukung alur Web OAuth 1-klik (redirect + cookie CSRF state)", async () => {
  ratelimit._reset();
  const prevWebId = process.env.YOUTUBE_WEB_CLIENT_ID;
  const prevWebSecret = process.env.YOUTUBE_WEB_CLIENT_SECRET;
  process.env.YOUTUBE_WEB_CLIENT_ID = "web-client-id";
  process.env.YOUTUBE_WEB_CLIENT_SECRET = "web-client-secret";

  try {
    const resStatus = mockRes();
    await account({ method: "GET", headers: {}, query: {} }, resStatus);
    assert.equal(resStatus.statusCode, 200);
    assert.equal(resStatus.body.configured, true);
    assert.equal(resStatus.body.webConfigured, true);

    const resLogin = mockRes();
    resLogin.end = function () {};
    await account(
      {
        method: "GET",
        headers: { host: "vinyl.my.id", "x-forwarded-proto": "https" },
        query: { mode: "login", state: "abcdef1234567890abcdef" }
      },
      resLogin
    );
    assert.equal(resLogin.statusCode, 302);
    assert.match(String(resLogin.headers.location || ""), /^https:\/\/accounts\.google\.com\/o\/oauth2\/v2\/auth\?/);
    assert.match(String(resLogin.headers.location || ""), /redirect_uri=https%3A%2F%2Fvinyl\.my\.id%2Fapi%2Faccount/);
    assert.match(String(resLogin.headers["set-cookie"] || ""), /vinyl_oauth_state=abcdef1234567890abcdef/);
  } finally {
    if (prevWebId == null) delete process.env.YOUTUBE_WEB_CLIENT_ID;
    else process.env.YOUTUBE_WEB_CLIENT_ID = prevWebId;
    if (prevWebSecret == null) delete process.env.YOUTUBE_WEB_CLIENT_SECRET;
    else process.env.YOUTUBE_WEB_CLIENT_SECRET = prevWebSecret;
  }
});

test("electron/server meneruskan /api/account ke server remote bila env OAuth lokal kosong", async () => {
  const http = require("node:http");
  const path = require("node:path");
  const { startServer } = require("../electron/server");

  const prevId = process.env.YOUTUBE_OAUTH_CLIENT_ID;
  const prevSecret = process.env.YOUTUBE_OAUTH_CLIENT_SECRET;
  const prevRemote = process.env.VINYL_ACCOUNT_API;
  delete process.env.YOUTUBE_OAUTH_CLIENT_ID;
  delete process.env.YOUTUBE_OAUTH_CLIENT_SECRET;

  const mockRemote = http.createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ configured: true, proxied: true, method: req.method }));
  });
  await new Promise((resolve) => mockRemote.listen(0, "127.0.0.1", resolve));
  const remotePort = mockRemote.address().port;
  process.env.VINYL_ACCOUNT_API = "http://127.0.0.1:" + remotePort + "/api/account";

  const local = await startServer({ root: path.join(__dirname, ".."), port: 0 });
  try {
    const res = await fetch(local.url + "/api/account");
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.equal(data.configured, true);
    assert.equal(data.proxied, true);
    assert.equal(data.method, "GET");
  } finally {
    if (local.server.closeAllConnections) local.server.closeAllConnections();
    local.server.close();
    if (mockRemote.closeAllConnections) mockRemote.closeAllConnections();
    mockRemote.close();
    if (prevId == null) delete process.env.YOUTUBE_OAUTH_CLIENT_ID;
    else process.env.YOUTUBE_OAUTH_CLIENT_ID = prevId;
    if (prevSecret == null) delete process.env.YOUTUBE_OAUTH_CLIENT_SECRET;
    else process.env.YOUTUBE_OAUTH_CLIENT_SECRET = prevSecret;
    if (prevRemote == null) delete process.env.VINYL_ACCOUNT_API;
    else process.env.VINYL_ACCOUNT_API = prevRemote;
  }
});

test("electron/server menangani siklus register, form callback, dan poll desktop OAuth", async () => {
  const path = require("node:path");
  const { startServer } = require("../electron/server");
  const local = await startServer({ root: path.join(__dirname, ".."), port: 0 });
  const state = "desktopstate1234567890";
  try {
    const reg = await fetch(local.url + "/api/account-callback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "register", state })
    });
    assert.equal(reg.status, 200);

    const pending = await fetch(local.url + "/api/account-callback?state=" + state);
    assert.equal((await pending.json()).status, "pending");

    const form = new URLSearchParams({
      state,
      status: "connected",
      authMode: "web",
      accessToken: "ya29.test-token-1234567890",
      refreshToken: "1//test-refresh",
      expiresIn: "3600",
      accountName: "Channel Test",
      accountAvatar: "https://yt3.ggpht.com/avatar.jpg"
    });
    const cb = await fetch(local.url + "/api/account-callback", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString()
    });
    assert.equal(cb.status, 200);

    const done = await fetch(local.url + "/api/account-callback?state=" + state);
    const payload = await done.json();
    assert.equal(payload.status, "connected");
    assert.equal(payload.accountName, "Channel Test");
    assert.equal(payload.accountAvatar, "https://yt3.ggpht.com/avatar.jpg");
  } finally {
    if (local.server.closeAllConnections) local.server.closeAllConnections();
    local.server.close();
  }
});
