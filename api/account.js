// SPDX-License-Identifier: GPL-3.0-or-later
/* ==========================================================================
   account.js — akun YouTube opsional (device flow + playlist milik akun).

   Token OAuth tidak pernah disimpan di server: server hanya meneruskan
   permintaan device flow dan token jangka pendek dari klien, lalu klien
   menyimpannya di perangkat. Kredensial OAuth dibaca dari environment variable
   server (YOUTUBE_OAUTH_CLIENT_ID & YOUTUBE_OAUTH_CLIENT_SECRET), dengan scope
   baca-saja (`youtube.readonly`).

   Aksi:
   - GET atau POST { action: "status" } → { configured, scope }
   - POST { action: "start" }           → deviceCode, userCode, verificationUrl, interval, expiresIn
   - POST { action: "poll" }            → { status: "pending"|"denied"|"expired" } atau
                                          { status: "connected", accessToken, refreshToken, expiresIn, accountName }
   - POST { action: "refresh" }         → accessToken baru dari refreshToken
   - POST { action: "playlists" }       → daftar playlist milik akun (YouTube Data API v3)
   - POST { action: "playlist" }        → isi satu playlist akun (playlistItems + videos)
   ========================================================================== */

"use strict";

const { guard } = require("./_ratelimit");

const SCOPE = "https://www.googleapis.com/auth/youtube.readonly";
const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const DEVICE_CODE_URL = "https://oauth2.googleapis.com/device/code";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const API_BASE = "https://www.googleapis.com/youtube/v3/";
const STATE_COOKIE = "vinyl_oauth_state";
const REQUEST_TIMEOUT = 12000;
const MAX_PLAYLIST_ITEMS = 200;

function oauthConfig() {
  const clientId = String(process.env.YOUTUBE_OAUTH_CLIENT_ID || "").trim();
  const clientSecret = String(process.env.YOUTUBE_OAUTH_CLIENT_SECRET || "").trim();
  return {
    clientId,
    clientSecret,
    configured: Boolean(clientId && clientSecret)
  };
}

function webOAuthConfig() {
  const clientId = String(process.env.YOUTUBE_WEB_CLIENT_ID || "").trim();
  const clientSecret = String(process.env.YOUTUBE_WEB_CLIENT_SECRET || "").trim();
  return {
    clientId,
    clientSecret,
    configured: Boolean(clientId && clientSecret)
  };
}

function statusPayload() {
  const device = oauthConfig();
  const web = webOAuthConfig();
  return {
    configured: Boolean(web.configured || device.configured),
    webConfigured: web.configured,
    deviceConfigured: device.configured,
    scope: SCOPE
  };
}

function requireOAuthConfig() {
  const cfg = oauthConfig();
  if (!cfg.configured) {
    throw httpError("Integrasi akun YouTube belum dikonfigurasi di server.", 503);
  }
  return cfg;
}

function requireWebOAuthConfig() {
  const cfg = webOAuthConfig();
  if (!cfg.configured) {
    throw httpError("Login popup akun YouTube belum dikonfigurasi di server.", 503);
  }
  return cfg;
}

function parseCookies(header) {
  const map = {};
  String(header || "")
    .split(";")
    .forEach(function (part) {
      const idx = part.indexOf("=");
      if (idx <= 0) return;
      const key = part.slice(0, idx).trim();
      const val = part.slice(idx + 1).trim();
      if (key) map[key] = decodeURIComponent(val);
    });
  return map;
}

function requestOrigin(req) {
  const headers = (req && req.headers) || {};
  const host = String(headers["x-forwarded-host"] || headers.host || "").split(",")[0].trim();
  const rawProto = String(headers["x-forwarded-proto"] || "").split(",")[0].trim().toLowerCase();
  const isLocal = /^(?:127\.0\.0\.1|localhost)(?::\d+)?$/i.test(host);
  const proto = rawProto === "http" || rawProto === "https" ? rawProto : isLocal ? "http" : "https";
  if (!host) return "https://vinyl.my.id";
  return proto + "://" + host;
}

function sendPopupHtml(res, messagePayload, fallbackText) {
  const safeJson = JSON.stringify(messagePayload)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026");
  const safeText = String(fallbackText || "Selesai. Kamu bisa menutup jendela ini.")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  const html =
    "<!doctype html><meta charset=\"utf-8\"><title>Vinyl — Akun YouTube</title>" +
    "<body style=\"background:#0b0b0d;color:#f5f5f7;font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;text-align:center;padding:24px\">" +
    "<p>" + safeText + "</p>" +
    "<script>(function(){var d=" + safeJson + ";try{if(window.opener&&!window.opener.closed){window.opener.postMessage(d,window.location.origin);}}catch(e){}try{window.close();}catch(e){}})();</script>" +
    "</body>";
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  if (typeof res.send === "function") return res.status(200).send(html);
  res.statusCode = 200;
  res.end(html);
}

function httpError(message, status) {
  const error = new Error(message);
  error.status = status || 502;
  return error;
}

function formBody(fields) {
  const params = new URLSearchParams();
  Object.keys(fields).forEach(function (key) {
    if (fields[key] != null) params.set(key, String(fields[key]));
  });
  return params.toString();
}

async function requestJson(url, options) {
  const opts = options || {};
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT);
  try {
    const response = await fetch(url, {
      method: opts.method || "GET",
      headers: opts.headers || {},
      body: opts.body,
      signal: controller.signal
    });
    const text = await response.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch (error) {
      data = null;
    }
    return { ok: response.ok, status: response.status, data };
  } catch (error) {
    if (error && error.name === "AbortError") {
      throw httpError("Waktu permintaan habis. Periksa koneksi internet lalu coba lagi.", 504);
    }
    throw httpError("Gagal terhubung ke layanan Google. Periksa koneksi internet lalu coba lagi.", 502);
  } finally {
    clearTimeout(timer);
  }
}

function googleError(data, fallback) {
  if (data && data.error && typeof data.error === "object") {
    return String(data.error.message || fallback || "Permintaan ke Google gagal.");
  }
  if (data && typeof data.error === "string") return String(data.error_description || data.error);
  return fallback || "Permintaan ke Google gagal.";
}

function authHeaders(accessToken) {
  return { Authorization: "Bearer " + accessToken };
}

function validToken(value) {
  return typeof value === "string" && value.length >= 20 && value.length <= 2048 && /^[A-Za-z0-9._~+/=-]+$/.test(value);
}

function requireToken(body) {
  const token = body && (body.accessToken || body.access_token);
  if (!validToken(token)) throw httpError("Akun YouTube belum terhubung.", 401);
  return token;
}

function parseIsoDuration(value) {
  const match = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/i.exec(String(value || ""));
  if (!match) return 0;
  const days = Number(match[1]) || 0;
  const hours = Number(match[2]) || 0;
  const minutes = Number(match[3]) || 0;
  const seconds = Number(match[4]) || 0;
  return Math.round(days * 86400 + hours * 3600 + minutes * 60 + seconds);
}

function thumbFrom(snippet) {
  const thumbs = (snippet && snippet.thumbnails) || {};
  const candidates = [
    thumbs.maxres,
    thumbs.standard,
    thumbs.high,
    thumbs.medium,
    thumbs.default
  ];
  for (let i = 0; i < candidates.length; i += 1) {
    const url = candidates[i] && typeof candidates[i].url === "string" ? candidates[i].url.trim() : "";
    if (url && !/no_thumbnail/i.test(url)) return url;
  }
  return "";
}

function dataError(result, fallback) {
  if (result && result.status === 401) {
    throw httpError("Akun YouTube perlu dihubungkan ulang.", 401);
  }
  if (result && result.status === 403) {
    const reason =
      result.data && result.data.error && Array.isArray(result.data.error.errors)
        ? result.data.error.errors[0] && result.data.error.errors[0].reason
        : "";
    if (reason === "quotaExceeded" || reason === "dailyLimitExceeded") {
      throw httpError("Kuota YouTube Data API untuk saat ini habis. Coba lagi nanti.", 502);
    }
    throw httpError("Akses playlist YouTube ditolak. Hubungkan ulang akun atau periksa izin aplikasi.", 403);
  }
  throw httpError(googleError(result && result.data, fallback), 502);
}

async function dataGet(path, params, accessToken) {
  const search = new URLSearchParams();
  Object.keys(params || {}).forEach(function (key) {
    if (params[key] != null && params[key] !== "") search.set(key, String(params[key]));
  });
  const result = await requestJson(API_BASE + path + "?" + search.toString(), {
    method: "GET",
    headers: authHeaders(accessToken)
  });
  if (!result.ok) dataError(result, "Gagal mengambil data dari YouTube.");
  return result.data || {};
}

async function startDevice() {
  const cfg = requireOAuthConfig();
  const result = await requestJson(DEVICE_CODE_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: formBody({ client_id: cfg.clientId, scope: SCOPE })
  });
  if (!result.ok || !result.data || !result.data.device_code) {
    throw httpError(googleError(result.data, "Tidak dapat memulai koneksi akun YouTube."), 502);
  }
  const data = result.data;
  return {
    deviceCode: String(data.device_code),
    userCode: String(data.user_code || ""),
    verificationUrl: String(data.verification_url || data.verification_uri || "https://www.google.com/device"),
    interval: Math.max(1, Number(data.interval) || 5),
    expiresIn: Math.max(60, Number(data.expires_in) || 1800)
  };
}

async function pollDevice(deviceCode) {
  const cfg = requireOAuthConfig();
  const code = String(deviceCode || "").trim();
  if (!code || code.length > 512) throw httpError("Kode perangkat tidak valid.", 400);
  const result = await requestJson(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: formBody({
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      device_code: code,
      grant_type: "urn:ietf:params:oauth:grant-type:device_code"
    })
  });
  const data = result.data || {};
  if (result.ok && data.access_token) {
    let accountName = "";
    let accountAvatar = "";
    try {
      const channel = await requestJson(API_BASE + "channels?part=snippet&mine=true", {
        method: "GET",
        headers: authHeaders(String(data.access_token))
      });
      if (channel.ok && channel.data && Array.isArray(channel.data.items) && channel.data.items[0]) {
        const snippet = channel.data.items[0].snippet || {};
        accountName = String(snippet.title || "");
        accountAvatar = thumbFrom(snippet);
      }
    } catch (error) {
      accountName = "";
      accountAvatar = "";
    }
    return {
      status: "connected",
      accessToken: String(data.access_token),
      refreshToken: String(data.refresh_token || ""),
      expiresIn: Math.max(60, Number(data.expires_in) || 3600),
      tokenType: String(data.token_type || "Bearer"),
      scope: String(data.scope || SCOPE),
      accountName,
      accountAvatar
    };
  }
  const reason = String(data.error || "");
  if (reason === "authorization_pending") return { status: "pending" };
  if (reason === "slow_down") return { status: "pending", slowDown: true, interval: 5 };
  if (reason === "access_denied") return { status: "denied" };
  if (reason === "expired_token") return { status: "expired" };
  throw httpError(googleError(data, "Gagal memeriksa persetujuan akun YouTube."), 502);
}

async function refreshToken(refresh, authMode) {
  const mode = String(authMode || "").toLowerCase();
  const cfg =
    mode === "web"
      ? requireWebOAuthConfig()
      : mode === "device"
        ? requireOAuthConfig()
        : webOAuthConfig().configured
          ? webOAuthConfig()
          : requireOAuthConfig();
  const token = String(refresh || "").trim();
  if (!token || token.length > 2048) throw httpError("Token pembaruan tidak valid.", 400);
  const result = await requestJson(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: formBody({
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      refresh_token: token,
      grant_type: "refresh_token"
    })
  });
  const data = result.data || {};
  if (result.ok && data.access_token) {
    return {
      status: "connected",
      accessToken: String(data.access_token),
      refreshToken: String(data.refresh_token || token),
      expiresIn: Math.max(60, Number(data.expires_in) || 3600),
      tokenType: String(data.token_type || "Bearer"),
      scope: String(data.scope || SCOPE)
    };
  }
  if (result.status === 400 && (data.error === "invalid_grant" || /invalid_grant/i.test(String(data.error || "")))) {
    throw httpError("Sesi akun YouTube berakhir. Hubungkan ulang akun.", 401);
  }
  throw httpError(googleError(data, "Gagal memperbarui sesi akun YouTube."), 502);
}

async function accountProfileFor(accessToken) {
  try {
    const data = await dataGet("channels", { part: "snippet,contentDetails", mine: "true" }, accessToken);
    const first = Array.isArray(data.items) ? data.items[0] : null;
    const snippet = (first && first.snippet) || {};
    const related = (first && first.contentDetails && first.contentDetails.relatedPlaylists) || {};
    return {
      name: String(snippet.title || ""),
      avatar: thumbFrom(snippet),
      likesPlaylistId: String(related.likes || "LL").trim() || "LL"
    };
  } catch (error) {
    if (error && error.status === 401) throw error;
    return { name: "", avatar: "", likesPlaylistId: "LL" };
  }
}

async function probePlaylistItems(playlistId, accessToken) {
  try {
    const search = new URLSearchParams({
      part: "snippet",
      playlistId: String(playlistId || ""),
      maxResults: "1"
    });
    const result = await requestJson(API_BASE + "playlistItems?" + search.toString(), {
      method: "GET",
      headers: authHeaders(accessToken)
    });
    if (!result.ok || !result.data) return null;
    const items = Array.isArray(result.data.items) ? result.data.items : [];
    const total = Number(result.data.pageInfo && result.data.pageInfo.totalResults) || 0;
    const count = Math.max(items.length, total);
    const cover = items[0] ? thumbFrom(items[0].snippet) : "";
    return { count, cover };
  } catch (error) {
    return null;
  }
}

async function probeLikedVideos(accessToken) {
  try {
    const search = new URLSearchParams({
      part: "snippet",
      myRating: "like",
      maxResults: "25"
    });
    const result = await requestJson(API_BASE + "videos?" + search.toString(), {
      method: "GET",
      headers: authHeaders(accessToken)
    });
    if (!result.ok || !result.data) return null;
    const items = Array.isArray(result.data.items) ? result.data.items : [];
    let musicCount = 0;
    let musicCover = "";
    let cover = "";
    for (let i = 0; i < items.length; i += 1) {
      const snippet = (items[i] && items[i].snippet) || {};
      const thumb = thumbFrom(snippet);
      if (!cover && thumb) cover = thumb;
      if (String(snippet.categoryId || "") === "10") {
        musicCount += 1;
        if (!musicCover && thumb) musicCover = thumb;
      }
    }
    const total = Math.max(
      items.length,
      Number(result.data.pageInfo && result.data.pageInfo.totalResults) || 0
    );
    return { total, musicCount, musicCover, cover };
  } catch (error) {
    return null;
  }
}

async function fetchLikedVideosRows(accessToken, options) {
  const opts = options || {};
  const musicOnly = Boolean(opts.musicOnly);
  const maxPages = musicOnly ? 6 : 4;
  const allRows = [];
  const musicRows = [];
  const seen = new Set();
  let pageToken = "";
  let pages = 0;

  while (pages < maxPages && (musicOnly ? musicRows.length : allRows.length) < MAX_PLAYLIST_ITEMS) {
    pages += 1;
    // eslint-disable-next-line no-await-in-loop
    const page = await dataGet(
      "videos",
      {
        part: "snippet,contentDetails",
        myRating: "like",
        maxResults: "50",
        pageToken: pageToken || null
      },
      accessToken
    );
    const items = Array.isArray(page.items) ? page.items : [];
    items.forEach(function (item) {
      const videoId = String((item && item.id) || "").trim();
      if (!/^[A-Za-z0-9_-]{11}$/.test(videoId) || seen.has(videoId)) return;
      const itemSnippet = (item && item.snippet) || {};
      const title = String(itemSnippet.title || "").trim();
      if (!title || title === "Private video" || title === "Deleted video") return;
      seen.add(videoId);
      const row = {
        videoId,
        title,
        artist: String(itemSnippet.channelTitle || "").trim(),
        duration: parseIsoDuration(item.contentDetails && item.contentDetails.duration),
        sourceId: videoId,
        url: "https://www.youtube.com/watch?v=" + videoId,
        art: thumbFrom(itemSnippet)
      };
      allRows.push(row);
      if (String(itemSnippet.categoryId || "") === "10") {
        musicRows.push(row);
      }
    });
    pageToken = String(page.nextPageToken || "");
    if (!pageToken) break;
  }

  const chosen = musicOnly && musicRows.length ? musicRows : allRows;
  return chosen.slice(0, MAX_PLAYLIST_ITEMS);
}

function mapPlaylistSummary(item) {
  const snippet = (item && item.snippet) || {};
  const id = String((item && item.id) || "");
  return {
    id,
    title: String(snippet.title || "Playlist YouTube"),
    description: String(snippet.description || ""),
    trackCount: Math.max(0, Number(item && item.contentDetails && item.contentDetails.itemCount) || 0),
    cover: thumbFrom(snippet),
    url: "https://www.youtube.com/playlist?list=" + id
  };
}

async function listPlaylists(body) {
  const accessToken = requireToken(body);
  const pageToken = String((body && body.pageToken) || "").trim().slice(0, 512);
  const results = await Promise.all([
    dataGet(
      "playlists",
      {
        part: "snippet,contentDetails",
        mine: "true",
        maxResults: "50",
        pageToken: pageToken || null
      },
      accessToken
    ),
    accountProfileFor(accessToken)
  ]);
  const data = results[0] || {};
  const profile = results[1] || { name: "", avatar: "", likesPlaylistId: "LL" };
  let playlists = (Array.isArray(data.items) ? data.items : []).map(mapPlaylistSummary);
  let nextPageToken = String(data.nextPageToken || "");

  if (!pageToken) {
    const likesId = profile.likesPlaylistId || "LL";
    const [lmProbe, likedProbe, llProbe] = await Promise.all([
      probePlaylistItems("LM", accessToken),
      probeLikedVideos(accessToken),
      probePlaylistItems(likesId, accessToken)
    ]);

    let extraPages = 0;
    while (nextPageToken && extraPages < 2) {
      extraPages += 1;
      try {
        // eslint-disable-next-line no-await-in-loop
        const more = await dataGet(
          "playlists",
          {
            part: "snippet,contentDetails",
            mine: "true",
            maxResults: "50",
            pageToken: nextPageToken
          },
          accessToken
        );
        playlists = playlists.concat(
          (Array.isArray(more.items) ? more.items : []).map(mapPlaylistSummary)
        );
        nextPageToken = String(more.nextPageToken || "");
      } catch (error) {
        break;
      }
    }

    const autoPlaylists = [];
    let lmTrackCount = 0;
    if (lmProbe && lmProbe.count > 0) {
      lmTrackCount = lmProbe.count;
      autoPlaylists.push({
        id: "LM",
        title: "Musik yang Disukai",
        description: "Playlist otomatis YouTube Music",
        trackCount: lmProbe.count,
        cover: lmProbe.cover || "",
        url: "https://music.youtube.com/playlist?list=LM",
        auto: true
      });
    } else if (likedProbe && likedProbe.total > 0) {
      lmTrackCount = likedProbe.musicCount > 0 ? likedProbe.musicCount : likedProbe.total;
      autoPlaylists.push({
        id: "LM",
        title: "Musik yang Disukai",
        description: "Playlist otomatis YouTube Music",
        trackCount: lmTrackCount,
        cover: likedProbe.musicCover || likedProbe.cover || "",
        url: "https://music.youtube.com/playlist?list=LM",
        auto: true
      });
    }

    if (llProbe && llProbe.count > 0 && (!lmTrackCount || llProbe.count !== lmTrackCount)) {
      autoPlaylists.push({
        id: likesId,
        title: "Video yang Disukai",
        description: "Playlist otomatis YouTube",
        trackCount: llProbe.count,
        cover: llProbe.cover || "",
        url: "https://www.youtube.com/playlist?list=" + likesId,
        auto: true
      });
    }

    const seen = new Set();
    const merged = [];
    autoPlaylists.concat(playlists).forEach(function (item) {
      if (!item || !item.id || seen.has(item.id)) return;
      seen.add(item.id);
      merged.push(item);
    });
    playlists = merged;
  }

  return {
    account: { name: profile.name, avatar: profile.avatar },
    playlists,
    nextPageToken
  };
}

async function getPlaylist(body) {
  const accessToken = requireToken(body);
  const id = String((body && body.id) || (body && body.playlistId) || "").trim();
  if (!/^(?:LL|LM|(?:PL|OLAK5uy_|UU|LL|FL|RD)[A-Za-z0-9_-]{8,})$/.test(id)) {
    throw httpError("ID playlist YouTube tidak valid.", 400);
  }
  const isAuto = id === "LM" || id === "LL";

  const metaPromise = requestJson(
    API_BASE + "playlists?" + new URLSearchParams({ part: "snippet", id: id }).toString(),
    { method: "GET", headers: authHeaders(accessToken) }
  ).then(
    function (result) {
      if (!result.ok) {
        if (result.status === 401 || !isAuto) {
          dataError(result, "Gagal mengambil playlist YouTube.");
        }
        return null;
      }
      return result.data && Array.isArray(result.data.items) ? result.data.items[0] || null : null;
    },
    function (error) {
      if (isAuto && !(error && error.status === 401)) return null;
      throw error;
    }
  );

  const itemsPromise = (async function loadItems() {
    const firstItems = await dataGet(
      "playlistItems",
      { part: "snippet,contentDetails", playlistId: id, maxResults: "50" },
      accessToken
    );
    const pages = [firstItems];
    let nextPageToken = String((firstItems && firstItems.nextPageToken) || "");
    let collected = Array.isArray(firstItems.items) ? firstItems.items.length : 0;
    while (nextPageToken && collected < MAX_PLAYLIST_ITEMS) {
      // eslint-disable-next-line no-await-in-loop
      const page = await dataGet(
        "playlistItems",
        {
          part: "snippet,contentDetails",
          playlistId: id,
          maxResults: "50",
          pageToken: nextPageToken
        },
        accessToken
      );
      pages.push(page);
      collected += Array.isArray(page.items) ? page.items.length : 0;
      nextPageToken = String(page.nextPageToken || "");
    }

    const parsed = [];
    const seen = new Set();
    pages.forEach(function (page) {
      (Array.isArray(page.items) ? page.items : []).forEach(function (item) {
        if (parsed.length >= MAX_PLAYLIST_ITEMS) return;
        const itemSnippet = (item && item.snippet) || {};
        const videoId = String(
          (item && item.contentDetails && item.contentDetails.videoId) ||
            (itemSnippet.resourceId && itemSnippet.resourceId.videoId) ||
            ""
        );
        if (!/^[A-Za-z0-9_-]{11}$/.test(videoId) || seen.has(videoId)) return;
        const title = String(itemSnippet.title || "").trim();
        if (!title || title === "Private video" || title === "Deleted video") return;
        seen.add(videoId);
        parsed.push({
          videoId,
          title,
          artist: String(itemSnippet.videoOwnerChannelTitle || itemSnippet.channelTitle || "").trim(),
          duration: 0,
          sourceId: videoId,
          url: "https://www.youtube.com/watch?v=" + videoId,
          art: thumbFrom(itemSnippet)
        });
      });
    });

    for (let start = 0; start < parsed.length; start += 50) {
      const batch = parsed.slice(start, start + 50);
      // eslint-disable-next-line no-await-in-loop
      const data = await dataGet(
        "videos",
        { part: "contentDetails", id: batch.map(function (row) { return row.videoId; }).join(",") },
        accessToken
      );
      const durations = new Map();
      (Array.isArray(data.items) ? data.items : []).forEach(function (item) {
        if (!item || !item.id) return;
        durations.set(String(item.id), parseIsoDuration(item.contentDetails && item.contentDetails.duration));
      });
      batch.forEach(function (row) {
        row.duration = durations.get(row.videoId) || 0;
      });
    }
    return parsed;
  })();

  let meta = null;
  let rows = [];
  if (isAuto) {
    const settled = await Promise.allSettled([metaPromise, itemsPromise]);
    if (settled[0].status === "fulfilled") meta = settled[0].value;
    else if (settled[0].reason && settled[0].reason.status === 401) throw settled[0].reason;

    if (settled[1].status === "fulfilled") {
      rows = settled[1].value;
    } else if (settled[1].reason && settled[1].reason.status === 401) {
      throw settled[1].reason;
    }

    if (!rows.length) {
      rows = await fetchLikedVideosRows(accessToken, { musicOnly: id === "LM" });
    }
  } else {
    const settled = await Promise.all([metaPromise, itemsPromise]);
    meta = settled[0];
    rows = settled[1];
  }

  const snippet = (meta && meta.snippet) || {};
  const defaultTitle =
    id === "LM"
      ? "Musik yang Disukai"
      : id === "LL"
        ? "Video yang Disukai"
        : "Playlist YouTube";
  const defaultDescription = isAuto
    ? id === "LM"
      ? "Playlist otomatis YouTube Music"
      : "Playlist otomatis YouTube"
    : "";

  return {
    source: "youtube",
    id,
    url:
      id === "LM"
        ? "https://music.youtube.com/playlist?list=LM"
        : "https://www.youtube.com/playlist?list=" + id,
    title: String(snippet.title || defaultTitle),
    description: String(snippet.description || defaultDescription),
    owner: String(snippet.channelTitle || ""),
    cover: thumbFrom(snippet),
    auto: isAuto,
    tracks: rows,
    total: rows.length,
    imported: rows.length,
    failed: 0
  };
}

function sendDesktopFormHtml(res, port, fields, fallbackText) {
  const target = "http://127.0.0.1:" + port + "/api/account-callback";
  const escAttr = (v) =>
    String(v == null ? "" : v)
      .replace(/&/g, "&amp;")
      .replace(/"/g, "&quot;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  const inputs = Object.keys(fields || {})
    .map(function (key) {
      return '<input type="hidden" name="' + escAttr(key) + '" value="' + escAttr(fields[key]) + '">';
    })
    .join("");
  const safeText = escAttr(fallbackText || "Mengalihkan kembali ke Vinyl Desktop…");
  const html =
    "<!doctype html><meta charset=\"utf-8\"><title>Vinyl — Akun YouTube</title>" +
    "<body style=\"background:#0b0b0d;color:#f5f5f7;font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;text-align:center;padding:24px\">" +
    "<form id=\"f\" method=\"POST\" action=\"" + target + "\">" +
    inputs +
    "<p>" + safeText + "</p>" +
    "<noscript><button type=\"submit\">Kembali ke Vinyl</button></noscript>" +
    "</form>" +
    "<script>document.getElementById('f').submit();</script>" +
    "</body>";
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; form-action http://127.0.0.1:" + port
  );
  if (typeof res.send === "function") return res.status(200).send(html);
  res.statusCode = 200;
  res.end(html);
}

function handleWebLogin(req, res, query) {
  const cfg = requireWebOAuthConfig();
  const state = String((query && query.state) || "").trim();
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(state)) {
    return sendPopupHtml(
      res,
      { type: "vinyl:youtube-auth", status: "error", error: "State OAuth tidak valid." },
      "Permintaan login tidak valid. Tutup jendela ini lalu coba lagi."
    );
  }
  const isDesktop = String((query && query.desktop) || "") === "1";
  const rawPort = Number((query && query.port) || 41730);
  const desktopPort = Number.isInteger(rawPort) && rawPort >= 1024 && rawPort <= 65535 ? rawPort : 41730;
  const cookieValue = isDesktop ? state + "|desktop|" + desktopPort : state;
  const origin = requestOrigin(req);
  const redirectUri = origin + "/api/account";
  const secure = origin.startsWith("https://") ? "; Secure" : "";
  res.setHeader(
    "Set-Cookie",
    STATE_COOKIE + "=" + encodeURIComponent(cookieValue) + "; Path=/api/account; HttpOnly; SameSite=Lax; Max-Age=600" + secure
  );
  const authUrl =
    AUTH_URL +
    "?" +
    formBody({
      client_id: cfg.clientId,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: SCOPE,
      access_type: "offline",
      prompt: "select_account consent",
      state
    });
  res.setHeader("Location", authUrl);
  res.statusCode = 302;
  res.end();
}

async function handleWebCallback(req, res, query) {
  const origin = requestOrigin(req);
  const secure = origin.startsWith("https://") ? "; Secure" : "";
  const clearCookie = STATE_COOKIE + "=; Path=/api/account; HttpOnly; SameSite=Lax; Max-Age=0" + secure;
  res.setHeader("Set-Cookie", clearCookie);

  const state = String((query && query.state) || "").trim();
  const cookies = parseCookies(req && req.headers && req.headers.cookie);
  const cookieParts = String(cookies[STATE_COOKIE] || "").split("|");
  const cookieState = cookieParts[0] || "";
  const isDesktop = cookieParts[1] === "desktop";
  const rawPort = Number(cookieParts[2] || 41730);
  const desktopPort = Number.isInteger(rawPort) && rawPort >= 1024 && rawPort <= 65535 ? rawPort : 41730;

  function respond(payload, fallbackText) {
    if (isDesktop) {
      return sendDesktopFormHtml(res, desktopPort, payload, fallbackText);
    }
    return sendPopupHtml(res, payload, fallbackText);
  }

  if (!state || !cookieState || cookieState !== state) {
    return respond(
      { type: "vinyl:youtube-auth", status: "error", state, error: "Sesi verifikasi tidak cocok. Coba ulangi login." },
      "Sesi verifikasi tidak cocok. Tutup jendela ini lalu coba lagi."
    );
  }

  if (query && query.error) {
    const denied = String(query.error) === "access_denied";
    return respond(
      {
        type: "vinyl:youtube-auth",
        status: denied ? "denied" : "error",
        state,
        error: denied ? "Akses akun YouTube dibatalkan." : "Login Google gagal."
      },
      denied ? "Login dibatalkan. Jendela ini dapat ditutup." : "Login Google gagal."
    );
  }

  const code = String((query && query.code) || "").trim();
  if (!code) {
    return respond(
      { type: "vinyl:youtube-auth", status: "error", state, error: "Kode otorisasi tidak ditemukan." },
      "Kode otorisasi tidak ditemukan."
    );
  }

  try {
    const cfg = requireWebOAuthConfig();
    const redirectUri = origin + "/api/account";
    const result = await requestJson(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: formBody({
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        code,
        redirect_uri: redirectUri,
        grant_type: "authorization_code"
      })
    });
    const data = result.data || {};
    if (!result.ok || !data.access_token) {
      throw httpError(googleError(data, "Gagal menukar kode login Google."), 502);
    }
    const profile = await accountProfileFor(String(data.access_token));
    return respond(
      {
        type: "vinyl:youtube-auth",
        status: "connected",
        state,
        authMode: "web",
        accessToken: String(data.access_token),
        refreshToken: String(data.refresh_token || ""),
        expiresIn: Math.max(60, Number(data.expires_in) || 3600),
        scope: String(data.scope || SCOPE),
        accountName: profile.name,
        accountAvatar: profile.avatar
      },
      "Akun YouTube terhubung! Kembali ke Vinyl…"
    );
  } catch (error) {
    return respond(
      {
        type: "vinyl:youtube-auth",
        status: "error",
        state,
        error: (error && error.message) || "Gagal menghubungkan akun YouTube."
      },
      "Gagal menghubungkan akun YouTube. Tutup jendela ini lalu coba lagi."
    );
  }
}

async function handler(req, res) {
  if (!guard(req, res, "account", 60)) return;
  res.setHeader("Cache-Control", "no-store");

  const method = String((req && req.method) || "GET").toUpperCase();
  if (method === "GET") {
    const query = (req && req.query) || {};
    if (query.mode === "login") {
      try {
        return handleWebLogin(req, res, query);
      } catch (error) {
        return sendPopupHtml(
          res,
          { type: "vinyl:youtube-auth", status: "error", error: (error && error.message) || "Login belum tersedia." },
          (error && error.message) || "Login belum tersedia."
        );
      }
    }
    if (query.code || query.error) {
      return handleWebCallback(req, res, query);
    }
    return res.json(statusPayload());
  }
  if (method !== "POST") {
    return res.status(405).json({ error: "Gunakan POST untuk endpoint akun." });
  }
  let body = req && req.body;
  if (typeof body === "string") {
    try {
      body = JSON.parse(body);
    } catch (error) {
      body = null;
    }
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return res.status(400).json({ error: "Permintaan akun tidak valid." });
  }
  const action = String(body.action || "");

  try {
    if (action === "status") return res.json(statusPayload());
    if (action === "start") return res.json(await startDevice());
    if (action === "poll") return res.json(await pollDevice(body.deviceCode));
    if (action === "refresh") return res.json(await refreshToken(body.refreshToken, body.authMode));
    if (action === "playlists") return res.json(await listPlaylists(body));
    if (action === "playlist") return res.json(await getPlaylist(body));
    return res.status(400).json({ error: "Aksi akun tidak dikenal." });
  } catch (error) {
    const status = (error && error.status) || 502;
    return res.status(status).json({
      error: (error && error.message) || "Terjadi kesalahan pada akun YouTube.",
      ...(status === 401 ? { expired: true } : {})
    });
  }
}

handler.parseIsoDuration = parseIsoDuration;
handler._scope = SCOPE;
handler._isConfigured = function () {
  return statusPayload().configured;
};

module.exports = handler;
