// SPDX-License-Identifier: GPL-3.0-or-later
/* ==========================================================================
   _invidious.js — pemilih instance Invidious untuk streaming audio.

   YouTube menolak permintaan audio dari IP datacenter Vercel, jadi pemutaran
   audio di browser memakai instance Invidious publik. Modul ini dipakai
   /api/health untuk menentukan mesin audio yang aktif.

   Daftar instance dapat diganti operator lewat env INVIDIOUS_HOSTS
   (pisahkan dengan koma/spasi). Secara default hanya instance bawaan yang
   dipakai; audit mencatat bahwa menambah instance publik baru menimbulkan
   risiko kepercayaan/legal, jadi itu tidak dilakukan otomatis.
   ========================================================================== */

const DEFAULT_HOSTS = ["yt.chocolatemoo53.com"];
const PROBE_TIMEOUT = 3000;
const CACHE_TTL = 5 * 60 * 1000;
const HOST_PATTERN = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:\d{2,5})?$/;

let chosen = { host: "", at: 0 };

// Normalisasi satu entri: buang skema dan garis miring akhir; tolak nilai
// yang menyertakan path, query, atau karakter aneh.
function normalizeHost(value) {
  let host = String(value || "").trim().toLowerCase();
  if (!host) return "";
  host = host.replace(/^https?:\/\//, "").replace(/\/+$/, "");
  if (!host || host.length > 253) return "";
  if (host.includes("/") || host.includes("?") || host.includes("#")) return "";
  if (!HOST_PATTERN.test(host)) return "";
  return host;
}

// Ubah string env menjadi daftar host unik yang valid.
function parseHosts(value) {
  const seen = new Set();
  const hosts = [];
  for (const raw of String(value || "").split(/[,;\s]+/)) {
    const host = normalizeHost(raw);
    if (!host || seen.has(host)) continue;
    seen.add(host);
    hosts.push(host);
  }
  return hosts;
}

// Env menggantikan daftar bawaan bila berisi host valid; selain itu pakai
// bawaan. Tidak pernah menggabungkan instance publik tambahan secara diam-diam.
function resolveInstances(value) {
  const configured = parseHosts(value);
  return configured.length ? configured : DEFAULT_HOSTS.slice();
}

const INSTANCES = resolveInstances(process.env.INVIDIOUS_HOSTS);

async function reachable(host) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT);
  try {
    const response = await fetch("https://" + host + "/api/v1/stats", {
      signal: controller.signal,
      headers: { "user-agent": "Mozilla/5.0", accept: "application/json" }
    });
    return response.ok;
  } catch (error) {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

// Host yang sedang hidup. Hasilnya disimpan sebentar agar health check tidak
// memeriksa instance berulang kali.
async function pick(force) {
  if (!force && chosen.host && Date.now() - chosen.at < CACHE_TTL) {
    return chosen.host;
  }
  for (const host of INSTANCES) {
    if (await reachable(host)) {
      chosen = { host, at: Date.now() };
      return host;
    }
  }
  chosen = { host: "", at: 0 };
  return "";
}

module.exports = { pick, parseHosts, resolveInstances, DEFAULT_HOSTS };
