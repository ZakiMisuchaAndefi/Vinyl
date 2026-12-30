// SPDX-License-Identifier: GPL-3.0-or-later
const { search, searchMore } = require("./_innertube");
const { guard } = require("./_ratelimit");

const TTL = 5 * 60 * 1000;
const MAX_ENTRIES = 100;
const cache = new Map();

function remember(key, payload, ttl) {
  cache.set(key, { payload, expires: Date.now() + ttl });
  if (cache.size > MAX_ENTRIES) {
    const first = cache.keys().next();
    if (!first.done) cache.delete(first.value);
  }
}

const VALID_GL = /^[A-Z]{2}$/;

function resolveCountry(req) {
  const queryGl = String((req.query && req.query.gl) || "").trim().toUpperCase();
  if (VALID_GL.test(queryGl)) return queryGl;

  const headers = (req && req.headers) || {};
  const vercelCountry = String(headers["x-vercel-ip-country"] || "")
    .trim()
    .toUpperCase();
  if (VALID_GL.test(vercelCountry)) return vercelCountry;

  const acceptLang = String(headers["accept-language"] || "");
  const match = acceptLang.match(/\b[a-z]{2}-([A-Za-z]{2})\b/);
  if (match) {
    const region = match[1].toUpperCase();
    if (VALID_GL.test(region)) return region;
  }
  return "US";
}

function resolveScope(value) {
  return value === "music" || value === "video" ? value : "all";
}

module.exports = async (req, res) => {
  // Pencarian memanggil InnerTube (mahal). Batasi per instance; hasil cache
  // tetap dihitung supaya klien yang membanjiri tetap dibatasi.
  if (!guard(req, res, "search", 60)) return;

  const query = String(req.query.q || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
  const cursor = String(req.query.cursor || "").trim();
  const scope = resolveScope(req.query.scope);
  const page =
    req.query.page === "video" || req.query.page === "music" || req.query.page === "all"
      ? req.query.page
      : cursor.startsWith("v2:")
        ? "all"
        : "music";
  const gl = resolveCountry(req);

  if (!query && !cursor) {
    return res.status(400).json({ error: "Kata kunci pencarian kosong" });
  }

  const key = (
    cursor
      ? "more|" + page + "|" + gl + "|" + cursor
      : scope + "|" + gl + "|" + query.toLowerCase()
  ).slice(0, 500);
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && hit.expires > now) {
    res.setHeader("Cache-Control", "public, s-maxage=300, stale-while-revalidate=600");
    return res.json(hit.payload);
  }

  try {
    const payload = cursor
      ? await searchMore(cursor, { page, limit: 50, gl })
      : await search(query, { limit: 50, scope, gl });
    // Hasil cadangan (video biasa) hanya disimpan sebentar supaya pencarian
    // musik yang sempat gagal bisa pulih cepat.
    const ttl = payload && payload.degraded ? 30 * 1000 : TTL;
    remember(key, payload, ttl);
    res.setHeader(
      "Cache-Control",
      payload && payload.degraded
        ? "public, s-maxage=30, stale-while-revalidate=60"
        : "public, s-maxage=300, stale-while-revalidate=600"
    );
    res.json(payload);
  } catch (error) {
    res.setHeader("Cache-Control", "no-store");
    res.status(502).json({
      error:
        "Pencarian InnerTube gagal: " +
        (error && error.message ? error.message : "tidak diketahui")
    });
  }
};
