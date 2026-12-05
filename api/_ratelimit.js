// SPDX-License-Identifier: GPL-3.0-or-later
/*
 * Rate limiter sederhana per instance untuk endpoint API yang mahal.
 *
 * Vercel menjalankan beberapa instance fungsi, jadi batas ini tidak dibagi
 * antar-instance. Tujuannya bukan menggantikan WAF, melainkan mencegah satu
 * klien membanjiri resolver/pencarian pada instance yang sedang hangat.
 */

const WINDOW_MS = 60 * 1000;
const CLEANUP_MS = 5 * 60 * 1000;
const MAX_KEYS = 5000;

const buckets = new Map();
let lastCleanup = 0;

function clientIp(req) {
  const headers = (req && req.headers) || {};
  const forwarded = headers["x-forwarded-for"];
  const raw = Array.isArray(forwarded) ? forwarded[0] : String(forwarded || "");
  const first = raw.split(",")[0].trim();
  const real = headers["x-real-ip"];
  const socket = req && req.socket ? req.socket.remoteAddress : "";
  return String(first || real || socket || "unknown").slice(0, 80);
}

function cleanup(now) {
  if (now - lastCleanup < CLEANUP_MS && buckets.size <= MAX_KEYS) return;
  lastCleanup = now;
  for (const [key, bucket] of buckets) {
    if (!bucket || bucket.reset <= now) buckets.delete(key);
  }
  // Jaga ukuran memori bila banyak IP unik dalam satu instance.
  if (buckets.size > MAX_KEYS) {
    const overflow = buckets.size - MAX_KEYS;
    let removed = 0;
    for (const key of buckets.keys()) {
      buckets.delete(key);
      removed += 1;
      if (removed >= overflow) break;
    }
  }
}

function take(req, name, limit, now) {
  const time = Number.isFinite(now) ? now : Date.now();
  cleanup(time);
  const key = String(name || "api") + "|" + clientIp(req);
  let bucket = buckets.get(key);
  if (!bucket || bucket.reset <= time) {
    bucket = { count: 0, reset: time + WINDOW_MS };
    buckets.set(key, bucket);
  }
  bucket.count += 1;
  return {
    allowed: bucket.count <= limit,
    limit,
    remaining: Math.max(0, limit - bucket.count),
    resetSeconds: Math.max(1, Math.ceil((bucket.reset - time) / 1000))
  };
}

function guard(req, res, name, limit) {
  const result = take(req, name, limit);
  if (res && typeof res.setHeader === "function") {
    res.setHeader("X-RateLimit-Limit", String(result.limit));
    res.setHeader("X-RateLimit-Remaining", String(result.remaining));
    res.setHeader("X-RateLimit-Reset", String(result.resetSeconds));
  }
  if (result.allowed) return true;
  if (res && typeof res.setHeader === "function") {
    res.setHeader("Retry-After", String(result.resetSeconds));
  }
  if (res && typeof res.status === "function" && typeof res.json === "function") {
    res.status(429).json({ error: "Terlalu banyak permintaan. Coba lagi sebentar." });
  }
  return false;
}

module.exports = {
  clientIp,
  take,
  guard,
  _reset() {
    buckets.clear();
    lastCleanup = 0;
  }
};
