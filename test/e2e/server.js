// SPDX-License-Identifier: GPL-3.0-or-later
/* ==========================================================================
   server.js — server statis kecil untuk test E2E Playwright.

   Hanya memakai modul bawaan Node supaya test tidak menambah dependensi.
   Menyajikan root repo, dengan fallback SPA ke index.html untuk rute seperti
   /settings/data yang bukan berkas nyata.
   ========================================================================== */

"use strict";

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..", "..");
const HOST = process.env.HOST || "127.0.0.1";
const PORT = Number(process.env.PORT) || 4173;

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".oga": "audio/ogg",
  ".opus": "audio/opus",
  ".m4a": "audio/mp4",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".wasm": "application/wasm",
  ".map": "application/json; charset=utf-8"
};

function send(res, status, body, headers) {
  res.writeHead(
    status,
    Object.assign(
      {
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff"
      },
      headers || {}
    )
  );
  res.end(body);
}

function resolveFile(pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch (error) {
    return null;
  }

  const relative = decoded.replace(/^\/+/, "");
  const target = path.resolve(ROOT, relative);
  if (target !== ROOT && !target.startsWith(ROOT + path.sep)) return null;

  // Jangan pernah menyajikan berkas internal repo lewat server test.
  const segments = path.relative(ROOT, target).split(path.sep);
  if (segments.some((segment) => segment.startsWith("."))) return null;
  if (segments[0] === "node_modules" || segments[0] === "test") return null;

  return target;
}

function serveFile(req, res, filePath, status) {
  const extension = path.extname(filePath).toLowerCase();
  const type = MIME_TYPES[extension] || "application/octet-stream";
  const stat = fs.statSync(filePath);

  res.writeHead(status || 200, {
    "Content-Type": type,
    "Content-Length": stat.size,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  });

  if (req.method === "HEAD") {
    res.end();
    return;
  }

  const stream = fs.createReadStream(filePath);
  stream.on("error", () => {
    if (!res.headersSent) send(res, 500, "Gagal membaca berkas.");
    else res.destroy();
  });
  stream.pipe(res);
}

const server = http.createServer((req, res) => {
  if (req.method !== "GET" && req.method !== "HEAD") {
    send(res, 405, "Metode tidak didukung.", { Allow: "GET, HEAD" });
    return;
  }

  let pathname;
  try {
    pathname = new URL(req.url, "http://" + (req.headers.host || HOST)).pathname;
  } catch (error) {
    send(res, 400, "Alamat tidak valid.");
    return;
  }

  if (pathname === "/") pathname = "/index.html";

  // API tidak punya fallback SPA; biarkan 404 agar aplikasi tahu tidak tersedia.
  if (pathname.startsWith("/api/")) {
    send(res, 404, "Tidak ditemukan.", { "Content-Type": "text/plain; charset=utf-8" });
    return;
  }

  const filePath = resolveFile(pathname);
  if (!filePath) {
    send(res, 403, "Akses ditolak.", { "Content-Type": "text/plain; charset=utf-8" });
    return;
  }

  try {
    if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      serveFile(req, res, filePath, 200);
      return;
    }
  } catch (error) {
    send(res, 500, "Gagal membaca berkas.", { "Content-Type": "text/plain; charset=utf-8" });
    return;
  }

  // Rute SPA tanpa ekstensi (mis. /settings/data) memakai index.html.
  if (!path.extname(pathname)) {
    serveFile(req, res, path.join(ROOT, "index.html"), 200);
    return;
  }

  send(res, 404, "Tidak ditemukan.", { "Content-Type": "text/plain; charset=utf-8" });
});

server.listen(PORT, HOST, () => {
  console.log("[e2e] server statis di http://" + HOST + ":" + PORT);
});

function shutdown() {
  server.close(() => process.exit(0));
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
