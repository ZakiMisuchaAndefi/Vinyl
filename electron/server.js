// SPDX-License-Identifier: GPL-3.0-or-later
/* ==========================================================================
   electron/server.js — server lokal untuk aplikasi desktop Vinyl.

   Tugasnya sama seperti server.ps1 + rewrite Vercel saat di web:
   - menyajikan berkas statis dari folder aplikasi,
   - meneruskan /api/... ke fungsi yang sama dengan yang dipakai di Vercel,
   - melayani path bersih (/home, /settings/pemutaran) dengan index.html.

   Server hanya mendengarkan di 127.0.0.1, jadi tidak bisa diakses dari
   perangkat lain di jaringan.
   ========================================================================== */

"use strict";

const http = require("http");
const fs = require("fs");
const path = require("path");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".aac": "audio/aac",
  ".flac": "audio/flac",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".opus": "audio/ogg",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".txt": "text/plain; charset=utf-8",
  ".map": "application/json; charset=utf-8"
};

/* --------------------------------------------------------------------------
   Pembantu respons
   -------------------------------------------------------------------------- */

// CSP untuk aplikasi desktop. `script-src` sengaja tidak memakai
// 'unsafe-inline' karena index.html tidak memuat skrip inline. YouTube IFrame
// API butuh host resmi di script-src/frame-src. `img-src`, `media-src`, dan
// `connect-src` memakai `https:` karena host Invidious/lossless dipilih saat
// runtime dan tidak bisa didaftar tetap.
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  // `blob:` diperlukan oleh runtime sandbox modul: iframe srcdoc memuat
  // `/js/module-sandbox.js` (self), lalu mengimpor entry point modul dari Blob
  // yang dibuat di dalam iframe. CSP ketat tambahan dipasang di srcdoc.
  "script-src 'self' blob: https://www.youtube.com https://www.youtube-nocookie.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "media-src 'self' blob: data: https:",
  "connect-src 'self' https:",
  "frame-src https://www.youtube.com https://www.youtube-nocookie.com",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  "font-src 'self' data:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'"
].join("; ");

function applyCommonHeaders(res) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  // Halaman aplikasi tidak boleh dibingkai. Ini pertahanan berlapis terhadap
  // clickjacking, sama seperti `X-Frame-Options: DENY` di vercel.json.
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Content-Security-Policy", CONTENT_SECURITY_POLICY);
}

function sendJson(res, statusCode, payload) {
  if (res.writableEnded) return;
  const body = Buffer.from(JSON.stringify(payload));
  res.statusCode = statusCode;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Content-Length", String(body.length));
  res.end(body);
}

// Fungsi api/*.js memakai gaya Vercel: res.status(...).json(...), res.send(...).
function decorateApiResponse(res) {
  res.status = function (code) {
    res.statusCode = code;
    return res;
  };
  res.json = function (payload) {
    if (res.writableEnded) return res;
    const body = Buffer.from(JSON.stringify(payload));
    if (!res.headersSent) res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Content-Length", String(body.length));
    res.end(body);
    return res;
  };
  res.send = function (payload) {
    if (res.writableEnded) return res;
    if (payload == null) {
      res.end();
      return res;
    }
    if (Buffer.isBuffer(payload)) {
      res.setHeader("Content-Length", String(payload.length));
      res.end(payload);
      return res;
    }
    if (typeof payload === "object") return res.json(payload);
    const body = Buffer.from(String(payload));
    if (!res.getHeader("Content-Type")) res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.setHeader("Content-Length", String(body.length));
    res.end(body);
    return res;
  };
  return res;
}

/* --------------------------------------------------------------------------
   API
   -------------------------------------------------------------------------- */

function queryFrom(searchParams) {
  const query = {};
  searchParams.forEach(function (value, key) {
    if (!Object.prototype.hasOwnProperty.call(query, key)) query[key] = value;
    else if (Array.isArray(query[key])) query[key].push(value);
    else query[key] = [query[key], value];
  });
  return query;
}

const MAX_API_BODY = 64 * 1024;
const desktopAuthSlots = new Map();

function pruneDesktopAuthSlots() {
  const cutoff = Date.now() - 5 * 60 * 1000;
  for (const [key, slot] of desktopAuthSlots) {
    if (!slot || slot.createdAt < cutoff) desktopAuthSlots.delete(key);
  }
}

// Baca body JSON atau form-urlencoded untuk endpoint POST. Ukuran dibatasi
// agar permintaan raksasa tidak menghabiskan memori server lokal.
function readRequestBody(req, limit, callback) {
  const chunks = [];
  let size = 0;
  let done = false;
  function finish(error, body) {
    if (done) return;
    done = true;
    callback(error, body);
  }
  req.on("data", function (chunk) {
    if (done) return;
    size += chunk.length;
    if (size > limit) {
      finish({ status: 413, message: "Permintaan terlalu besar." });
      return;
    }
    chunks.push(chunk);
  });
  req.on("end", function () {
    if (done) return;
    const raw = Buffer.concat(chunks).toString("utf8").trim();
    if (!raw) {
      finish(null, {});
      return;
    }
    const contentType = String((req.headers && req.headers["content-type"]) || "").toLowerCase();
    if (contentType.includes("application/x-www-form-urlencoded")) {
      const params = new URLSearchParams(raw);
      const out = {};
      params.forEach(function (value, key) {
        out[key] = value;
      });
      finish(null, out);
      return;
    }
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      finish({ status: 400, message: "Body JSON tidak valid." });
      return;
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      finish({ status: 400, message: "Body JSON harus berupa objek." });
      return;
    }
    finish(null, parsed);
  });
  req.on("error", function () {
    finish({ status: 400, message: "Gagal membaca permintaan." });
  });
  req.on("aborted", function () {
    finish({ status: 400, message: "Permintaan dibatalkan." });
  });
}

function sendDesktopCallbackHtml(res, ok, message) {
  const safe = String(message || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  const html =
    "<!doctype html><meta charset=\"utf-8\"><title>Vinyl — Akun YouTube</title>" +
    "<body style=\"background:#0b0b0d;color:#f5f5f7;font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;text-align:center;padding:24px\">" +
    "<div><h2 style=\"margin:0 0 8px\">" + (ok ? "Akun YouTube Terhubung" : "Login Belum Selesai") + "</h2>" +
    "<p style=\"color:#a1a1aa;margin:0\">" + safe + "</p></div>" +
    "<script>try{window.close();}catch(e){}</script>" +
    "</body>";
  res.writeHead(ok ? 200 : 400, {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store"
  });
  res.end(html);
}

function handleDesktopAccountCallback(req, res, searchParams) {
  pruneDesktopAuthSlots();
  res.setHeader("Cache-Control", "no-store");
  const method = String(req.method || "GET").toUpperCase();
  if (method === "GET") {
    const state = String(searchParams.get("state") || "").trim();
    const slot = desktopAuthSlots.get(state);
    if (!slot) {
      sendJson(res, 404, { status: "expired", error: "Sesi login tidak ditemukan." });
      return;
    }
    if (!slot.result) {
      sendJson(res, 200, { status: "pending" });
      return;
    }
    desktopAuthSlots.delete(state);
    sendJson(res, 200, slot.result);
    return;
  }
  const body = req.body || {};
  if (body.action === "register") {
    const state = String(body.state || "").trim();
    if (!/^[A-Za-z0-9_-]{16,128}$/.test(state)) {
      sendJson(res, 400, { error: "State tidak valid." });
      return;
    }
    desktopAuthSlots.set(state, { createdAt: Date.now(), result: null });
    sendJson(res, 200, { ok: true, remoteLoginBase: remoteAccountUrl() || DEFAULT_REMOTE_ACCOUNT_API });
    return;
  }
  const state = String(body.state || "").trim();
  const slot = desktopAuthSlots.get(state);
  if (!slot) {
    sendDesktopCallbackHtml(res, false, "Sesi login sudah kedaluwarsa. Tutup tab ini lalu coba lagi di Vinyl.");
    return;
  }
  slot.result = {
    status: String(body.status || "error"),
    authMode: String(body.authMode || "web"),
    accessToken: String(body.accessToken || ""),
    refreshToken: String(body.refreshToken || ""),
    expiresIn: Number(body.expiresIn) || 3600,
    scope: String(body.scope || ""),
    accountName: String(body.accountName || ""),
    accountAvatar: String(body.accountAvatar || ""),
    error: String(body.error || "")
  };
  const ok = slot.result.status === "connected";
  sendDesktopCallbackHtml(
    res,
    ok,
    ok
      ? "Kamu bisa menutup tab ini dan kembali ke aplikasi Vinyl."
      : slot.result.error || "Login dibatalkan. Kamu bisa menutup tab ini."
  );
}

const DEFAULT_REMOTE_ACCOUNT_API = "https://vinyl.my.id/api/account";
const REMOTE_ACCOUNT_TIMEOUT = 12000;

function remoteAccountUrl() {
  const raw = process.env.VINYL_ACCOUNT_API;
  if (raw !== undefined) {
    const trimmed = String(raw).trim();
    if (!trimmed || trimmed.toLowerCase() === "off" || trimmed === "0") return "";
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    return "";
  }
  return DEFAULT_REMOTE_ACCOUNT_API;
}

function hasLocalYouTubeOAuth() {
  const hasDevice = Boolean(
    String(process.env.YOUTUBE_OAUTH_CLIENT_ID || "").trim() &&
      String(process.env.YOUTUBE_OAUTH_CLIENT_SECRET || "").trim()
  );
  const hasWeb = Boolean(
    String(process.env.YOUTUBE_WEB_CLIENT_ID || "").trim() &&
      String(process.env.YOUTUBE_WEB_CLIENT_SECRET || "").trim()
  );
  return hasDevice || hasWeb;
}

// Di aplikasi desktop terkemas, env OAuth tidak ikut masuk ke installer.
// Bila env lokal belum diatur, teruskan /api/account ke server produksi Vinyl
// agar pengguna desktop tetap bisa login tanpa menanam secret di aplikasi.
async function proxyRemoteAccount(req, res, targetUrl) {
  const method = String(req.method || "GET").toUpperCase();
  const controller = new AbortController();
  const timer = setTimeout(function () {
    controller.abort();
  }, REMOTE_ACCOUNT_TIMEOUT);
  res.setHeader("Cache-Control", "no-store");
  try {
    const response = await fetch(targetUrl, {
      method: method === "POST" ? "POST" : "GET",
      headers: method === "POST" ? { "Content-Type": "application/json" } : {},
      body: method === "POST" ? JSON.stringify(req.body || {}) : undefined,
      signal: controller.signal
    });
    const text = await response.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch (error) {
      data = null;
    }
    if (data && typeof data === "object") {
      sendJson(res, response.status, data);
      return;
    }
    if (method === "GET") {
      sendJson(res, 200, { configured: false, scope: "https://www.googleapis.com/auth/youtube.readonly" });
      return;
    }
    sendJson(res, response.ok ? 502 : response.status, {
      error: "Layanan akun YouTube tidak dapat dijangkau saat ini."
    });
  } catch (error) {
    if (method === "GET") {
      sendJson(res, 200, { configured: false, scope: "https://www.googleapis.com/auth/youtube.readonly" });
      return;
    }
    sendJson(res, error && error.name === "AbortError" ? 504 : 502, {
      error: "Gagal terhubung ke layanan akun YouTube. Periksa koneksi internet lalu coba lagi."
    });
  } finally {
    clearTimeout(timer);
  }
}

function handleApi(req, res, root, pathname, searchParams) {
  const name = pathname.slice("/api/".length).replace(/\/+$/, "");
  if (!/^[a-zA-Z0-9_-]+$/.test(name)) {
    sendJson(res, 404, { error: "Endpoint tidak ditemukan." });
    return;
  }

  if (name === "account-callback") {
    handleDesktopAccountCallback(req, res, searchParams);
    return;
  }

  const isTokenOnlyAccountAction =
    req.method === "POST" &&
    req.body &&
    (req.body.action === "playlists" || req.body.action === "playlist");

  if (name === "account" && !hasLocalYouTubeOAuth() && !isTokenOnlyAccountAction) {
    const remote = remoteAccountUrl();
    if (remote) {
      proxyRemoteAccount(req, res, remote);
      return;
    }
  }

  const file = path.join(root, "api", name + ".js");
  let handler;
  try {
    handler = require(file);
  } catch (error) {
    console.error("[vinyl] gagal memuat api/" + name + ".js:", error);
    sendJson(res, 404, { error: "Endpoint tidak ditemukan." });
    return;
  }
  if (typeof handler !== "function") {
    sendJson(res, 404, { error: "Endpoint tidak ditemukan." });
    return;
  }

  req.query = queryFrom(searchParams);
  decorateApiResponse(res);

  Promise.resolve()
    .then(function () {
      return handler(req, res);
    })
    .catch(function (error) {
      console.error("[vinyl] api/" + name + ".js error:", error);
      if (!res.headersSent) sendJson(res, 500, { error: "Terjadi kesalahan di server lokal." });
      else if (!res.writableEnded) res.end();
    });
}

/* --------------------------------------------------------------------------
   Berkas statis
   -------------------------------------------------------------------------- */

function withinRoot(root, target) {
  const relative = path.relative(root, target);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

// Hanya berkas aplikasi yang boleh disajikan server lokal. Tanpa whitelist,
// `npm start` ikut membuka `.git/`, `node_modules/`, `docs/`, `server.ps1`,
// dan berkas lain di root repo. Daftar ini sama dengan `build.files` yang
// dikemas ke app.asar.
const STATIC_ALLOWLIST = new Set([
  "index.html",
  "manifest.webmanifest",
  "sw.js",
  "css",
  "js",
  "assets"
]);

function isAllowedStaticFile(root, target) {
  const relative = path.relative(root, target).replace(/\\/g, "/");
  if (!relative) return true;
  return STATIC_ALLOWLIST.has(relative.split("/")[0]);
}

// Tolak Host yang bukan loopback. Ini mencegah DNS rebinding: situs jahat yang
// mengarahkan domainnya ke 127.0.0.1 tetap tidak bisa memakai server lokal.
function isLoopbackHost(hostHeader, port) {
  const value = String(hostHeader || "").toLowerCase();
  const suffix = ":" + port;
  return (
    value === "127.0.0.1" + suffix ||
    value === "localhost" + suffix ||
    value === "[::1]" + suffix
  );
}

function parseRange(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(String(header || "").trim());
  if (!match) return null;
  let start;
  let end;
  if (!match[1]) {
    const suffix = Number(match[2]);
    if (!suffix) return null;
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] ? Number(match[2]) : size - 1;
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) {
    return { invalid: true };
  }
  return { start: start, end: Math.min(end, size - 1) };
}

function sendFile(req, res, file, stats) {
  const ext = path.extname(file).toLowerCase();
  const type = MIME[ext] || "application/octet-stream";
  const rangeHeader = req.headers.range;
  const options = {
    headers: {
      "Content-Type": type,
      "Accept-Ranges": "bytes",
      "Cache-Control": ext === ".html" ? "no-store" : "no-cache"
    }
  };

  if (rangeHeader) {
    const range = parseRange(rangeHeader, stats.size);
    if (range && range.invalid) {
      res.writeHead(416, {
        "Content-Type": type,
        "Content-Range": "bytes */" + stats.size,
        "Accept-Ranges": "bytes"
      });
      res.end();
      return;
    }
    if (range) {
      const length = range.end - range.start + 1;
      res.writeHead(206, {
        "Content-Type": type,
        "Content-Range": "bytes " + range.start + "-" + range.end + "/" + stats.size,
        "Content-Length": String(length),
        "Accept-Ranges": "bytes",
        "Cache-Control": ext === ".html" ? "no-store" : "no-cache"
      });
      if (req.method === "HEAD") {
        res.end();
        return;
      }
      fs.createReadStream(file, { start: range.start, end: range.end }).pipe(res);
      return;
    }
  }

  options.headers["Content-Length"] = String(stats.size);
  res.writeHead(200, options.headers);
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  fs.createReadStream(file).pipe(res);
}

function serveStatic(req, res, root, pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch (error) {
    sendJson(res, 400, { error: "Alamat tidak valid." });
    return;
  }

  const relative = decoded.replace(/^\/+/, "");
  let target = path.resolve(root, relative || "index.html");
  if (!withinRoot(root, target)) {
    sendJson(res, 403, { error: "Akses ditolak." });
    return;
  }

  function fallbackToIndex() {
    // Path bersih tanpa ekstensi dilayani index.html, seperti rewrite Vercel.
    if (path.extname(decoded)) {
      sendJson(res, 404, { error: "Berkas tidak ditemukan." });
      return;
    }
    const indexFile = path.join(root, "index.html");
    fs.stat(indexFile, function (statError, indexStats) {
      if (statError) {
        sendJson(res, 500, { error: "index.html tidak ditemukan." });
        return;
      }
      sendFile(req, res, indexFile, indexStats);
    });
  }

  if (!isAllowedStaticFile(root, target)) {
    // Berkas di luar whitelist tidak pernah dibaca. Path bersih tetap
    // mendapat fallback SPA; path berekstensi dijawab 404 tanpa membocorkan
    // apakah berkas itu ada.
    fallbackToIndex();
    return;
  }

  fs.stat(target, function (error, stats) {
    if (!error && stats.isDirectory()) {
      target = path.join(target, "index.html");
      fs.stat(target, function (indexError, indexStats) {
        if (indexError) fallbackToIndex();
        else sendFile(req, res, target, indexStats);
      });
      return;
    }
    if (error) {
      fallbackToIndex();
      return;
    }
    sendFile(req, res, target, stats);
  });
}

/* --------------------------------------------------------------------------
   Env lokal opsional (.env untuk pengembangan/testing desktop)
   -------------------------------------------------------------------------- */

function loadLocalEnv(root) {
  const file = path.join(root, ".env");
  let raw;
  try {
    raw = fs.readFileSync(file, "utf8");
  } catch (error) {
    return;
  }
  raw.split(/\r?\n/).forEach(function (line) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) return;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) return;
    const key = trimmed.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) return;
    if (process.env[key] !== undefined && process.env[key] !== "") return;
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  });
}

/* --------------------------------------------------------------------------
   Server
   -------------------------------------------------------------------------- */

function startServer(options) {
  const opts = options || {};
  const root = path.resolve(opts.root || path.join(__dirname, ".."));
  loadLocalEnv(root);
  // `port: 0` membiarkan OS memilih port bebas; berguna untuk test.
  const port = opts.port == null ? 41730 : Number(opts.port);
  const host = "127.0.0.1";
  let boundPort = port;

  const server = http.createServer(function (req, res) {
    applyCommonHeaders(res);

    if (!isLoopbackHost(req.headers.host, boundPort)) {
      sendJson(res, 421, { error: "Host tidak valid." });
      return;
    }

    let url;
    try {
      url = new URL(req.url, "http://" + host + ":" + boundPort);
    } catch (error) {
      sendJson(res, 400, { error: "Permintaan tidak valid." });
      return;
    }

    const isApiPath = url.pathname === "/api" || url.pathname.startsWith("/api/");
    if (
      req.method !== "GET" &&
      req.method !== "HEAD" &&
      !(isApiPath && req.method === "POST")
    ) {
      sendJson(res, 405, { error: "Metode tidak didukung." });
      return;
    }

    // Skrip Vercel Insights tidak ada di aplikasi lokal; jawab kosong agar
    // konsol tidak menampilkan 404.
    if (url.pathname === "/_vercel/insights/script.js") {
      res.writeHead(200, {
        "Content-Type": "text/javascript; charset=utf-8",
        "Cache-Control": "no-store",
        "Content-Length": "0"
      });
      res.end();
      return;
    }

    if (isApiPath) {
      if (req.method === "POST") {
        readRequestBody(req, MAX_API_BODY, function (error, body) {
          if (error) {
            sendJson(res, error.status || 400, { error: error.message || "Permintaan tidak valid." });
            return;
          }
          req.body = body;
          handleApi(req, res, root, url.pathname, url.searchParams);
        });
        return;
      }
      handleApi(req, res, root, url.pathname, url.searchParams);
      return;
    }

    serveStatic(req, res, root, url.pathname);
  });

  return new Promise(function (resolve, reject) {
    server.once("error", reject);
    server.listen(port, host, function () {
      server.removeListener("error", reject);
      const address = server.address();
      const actualPort =
        address && typeof address === "object" ? address.port : port;
      boundPort = actualPort;
      resolve({
        server: server,
        port: actualPort,
        url: "http://" + host + ":" + actualPort
      });
    });
  });
}

module.exports = { startServer: startServer };
