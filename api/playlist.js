// SPDX-License-Identifier: GPL-3.0-or-later
/* ==========================================================================
   playlist.js — impor playlist dari YouTube, Spotify, dan Apple Music.

   - YouTube: daftar putar YouTube / YouTube Music dibaca lewat InnerTube
     (`VL<id>` + continuation), lagu langsung memakai videoId aslinya.
   - Spotify: halaman embed publik berisi `__NEXT_DATA__` dengan daftar lagu.
   - Apple Music: halaman publik memuat `serialized-server-data` (fallback
     JSON-LD) dengan daftar lagu.
   - Lagu Spotify/Apple dicocokkan ke video YouTube lewat pencarian YouTube
     Music (InnerTube), karena pemutaran Vinyl memakai ID `youtube:<videoId>`.

   Mendukung GET `?url=` dan POST `{ url }` (dipakai klien agar tautan tidak
   muncul di URL/log akses).
   ========================================================================== */

"use strict";

const innertube = require("./_innertube");
const { guard } = require("./_ratelimit");

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const FETCH_TIMEOUT = 15000;
const CACHE_TTL = 30 * 60 * 1000;
const CACHE_MAX = 60;
const RESOLVER_MAX = 1200;
const RESOLVE_CONCURRENCY = 4;
const MAX_TRACKS = 200;
const MAX_RESOLVE_TRACKS = 100;

const cache = new Map();
const resolverCache = new Map();

function httpError(message, status) {
  const error = new Error(message);
  error.status = status || 502;
  return error;
}

function remember(map, key, value, ttl) {
  map.set(key, { value, expires: Date.now() + (ttl || CACHE_TTL) });
  if (map.size > (map === cache ? CACHE_MAX : RESOLVER_MAX)) {
    const first = map.keys().next();
    if (!first.done) map.delete(first.value);
  }
}

function cached(map, key) {
  const entry = map.get(key);
  if (!entry) return null;
  if (entry.expires <= Date.now()) {
    map.delete(key);
    return null;
  }
  return entry.value;
}

/* --------------------------------------------------------------------------
   Deteksi platform & ID playlist
   -------------------------------------------------------------------------- */

function parseInput(raw) {
  const text = String(raw == null ? "" : raw).trim();
  if (!text) throw httpError("Tempel tautan playlist terlebih dahulu.", 400);
  if (text.length > 600) throw httpError("Tautan playlist terlalu panjang.", 400);

  // Spotify URI: spotify:playlist:<id>
  let match = /^spotify:playlist:([A-Za-z0-9]{10,})$/i.exec(text);
  if (match) {
    return { source: "spotify", id: match[1], url: "https://open.spotify.com/playlist/" + match[1] };
  }

  // ID Apple Music langsung: pl.<id>
  if (/^pl\.[A-Za-z0-9._-]{6,}$/.test(text)) {
    return { source: "apple", id: text, url: "https://music.apple.com/us/playlist/" + text };
  }

  // ID playlist YouTube langsung: LL, LM, PL..., OLAK5uy_..., UU..., FL..., RD...
  if (/^(?:VL)?(?:LL|LM|(?:PL|OLAK5uy_|UU|LL|FL|RD)[A-Za-z0-9_-]{8,})$/.test(text)) {
    const id = text.replace(/^VL(?=(?:LL|LM|PL|OLAK5uy_|UU|LL|FL|RD))/, "");
    return {
      source: "youtube",
      id,
      url:
        id === "LM"
          ? "https://music.youtube.com/playlist?list=LM"
          : "https://www.youtube.com/playlist?list=" + id
    };
  }

  let url;
  try {
    url = new URL(text);
  } catch (error) {
    throw httpError("Tautan playlist tidak dikenali. Tempel tautan YouTube, Spotify, atau Apple Music.", 400);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw httpError("Tautan playlist tidak dikenali.", 400);
  }
  const host = url.hostname.toLowerCase();

  if (host === "youtu.be" || host.endsWith(".youtube.com") || host === "youtube.com" || host.endsWith(".youtube-nocookie.com")) {
    const list = String(url.searchParams.get("list") || "").trim();
    if (/^(?:VL)?(?:LL|LM|(?:PL|OLAK5uy_|UU|LL|FL|RD)[A-Za-z0-9_-]{8,})$/.test(list)) {
      const id = list.replace(/^VL(?=(?:LL|LM|PL|OLAK5uy_|UU|LL|FL|RD))/, "");
      return {
        source: "youtube",
        id,
        url:
          id === "LM"
            ? "https://music.youtube.com/playlist?list=LM"
            : "https://www.youtube.com/playlist?list=" + id
      };
    }
    throw httpError("Tautan YouTube tidak memuat ID playlist (parameter list).", 400);
  }

  if (host === "spotify.com" || host.endsWith(".spotify.com")) {
    const found = /\/playlist\/([A-Za-z0-9]{10,})/.exec(url.pathname);
    if (found) {
      return { source: "spotify", id: found[1], url: "https://open.spotify.com/playlist/" + found[1] };
    }
    throw httpError("Tautan Spotify bukan tautan playlist.", 400);
  }

  if (host === "music.apple.com" || host.endsWith(".music.apple.com")) {
    const found = /\/(pl\.[A-Za-z0-9._-]{6,})/.exec(url.pathname + "/");
    if (!found) throw httpError("Tautan Apple Music bukan tautan playlist.", 400);
    // Rekonstruksi URL dengan origin tetap agar port/userinfo/query asing tidak ikut diteruskan.
    const safePath = /^\/[A-Za-z0-9/_%.~-]+$/.test(url.pathname) && !url.pathname.includes("..")
      ? url.pathname
      : "";
    const keep = safePath && /\/playlist\/[^/]+\/pl\./i.test(safePath);
    return {
      source: "apple",
      id: found[1],
      url: keep ? "https://music.apple.com" + safePath : "https://music.apple.com/us/playlist/" + found[1]
    };
  }

  throw httpError("Platform playlist belum didukung. Gunakan tautan YouTube, Spotify, atau Apple Music.", 400);
}

/* --------------------------------------------------------------------------
   Ambil halaman
   -------------------------------------------------------------------------- */

async function fetchText(url, options) {
  const opts = options || {};
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT);
  try {
    const response = await fetch(url, {
      method: "GET",
      redirect: "follow",
      signal: controller.signal,
      headers: Object.assign(
        {
          "User-Agent": USER_AGENT,
          "Accept-Language": "en-US,en;q=0.9",
          Accept: "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8"
        },
        opts.headers || {}
      )
    });
    const body = await response.text();
    if (!response.ok) {
      throw httpError("Halaman playlist tidak dapat dibuka (HTTP " + response.status + ").", 502);
    }
    return body;
  } catch (error) {
    if (error && error.status) throw error;
    if (error && error.name === "AbortError") {
      throw httpError("Waktu permintaan habis. Periksa koneksi internet lalu coba lagi.", 504);
    }
    throw httpError("Gagal terhubung ke layanan playlist. Periksa koneksi internet lalu coba lagi.", 502);
  } finally {
    clearTimeout(timer);
  }
}

function scriptContent(html, pattern) {
  const match = pattern.exec(html);
  return match ? match[1] : "";
}

/* --------------------------------------------------------------------------
   Parser YouTube (InnerTube sudah dinormalisasi di _innertube)
   -------------------------------------------------------------------------- */

async function loadYouTube(parsed) {
  const isAuto = parsed.id === "LM" || parsed.id === "LL";
  let data;
  try {
    data = await innertube.browsePlaylist(parsed.id, { limit: MAX_TRACKS });
  } catch (error) {
    if (isAuto) {
      throw httpError(
        'Playlist otomatis (Musik/Video yang Disukai) bersifat pribadi. Hubungkan akun YouTube lalu pilih lewat "Pilih playlist YouTube".',
        400
      );
    }
    throw error;
  }
  if (isAuto && (!data || !Array.isArray(data.items) || !data.items.length)) {
    throw httpError(
      'Playlist otomatis (Musik/Video yang Disukai) bersifat pribadi. Hubungkan akun YouTube lalu pilih lewat "Pilih playlist YouTube".',
      400
    );
  }
  return {
    source: "youtube",
    id: data.id,
    url:
      data.id === "LM"
        ? "https://music.youtube.com/playlist?list=LM"
        : "https://www.youtube.com/playlist?list=" + data.id,
    title: data.title || "Playlist YouTube",
    description: data.description || "",
    owner: data.owner || "YouTube",
    cover: data.cover || "",
    tracks: data.items.slice(0, MAX_TRACKS).map(function (item) {
      return {
        title: item.title,
        artist: item.uploaderName || "",
        duration: item.duration || 0,
        sourceId: item.id,
        videoId: item.id,
        url: "https://www.youtube.com/watch?v=" + item.id,
        art: item.art || "https://i.ytimg.com/vi/" + item.id + "/hqdefault.jpg"
      };
    }),
    failed: 0
  };
}

/* --------------------------------------------------------------------------
   Parser Spotify (embed publik)
   -------------------------------------------------------------------------- */

function cleanText(value) {
  return String(value == null ? "" : value)
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function parseSpotifyHtml(html) {
  const raw = scriptContent(
    html,
    /<script[^>]*\bid=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i
  );
  if (!raw) throw httpError("Data playlist Spotify tidak ditemukan di halaman.", 404);
  let data;
  try {
    data = JSON.parse(raw);
  } catch (error) {
    throw httpError("Data playlist Spotify tidak dapat dibaca.", 502);
  }
  const entity =
    data &&
    data.props &&
    data.props.pageProps &&
    data.props.pageProps.state &&
    data.props.pageProps.state.data &&
    data.props.pageProps.state.data.entity;
  if (!entity || !String(entity.name || entity.title || "").trim()) {
    throw httpError("Playlist Spotify tidak ditemukan atau bersifat privat.", 404);
  }
  const title = cleanText(entity.name || entity.title) || "Playlist Spotify";
  const sources = entity.coverArt && Array.isArray(entity.coverArt.sources) ? entity.coverArt.sources : [];
  const cover = sources.length ? String(sources[0].url || "") : "";
  const list = Array.isArray(entity.trackList) ? entity.trackList : [];
  const tracks = [];
  list.forEach(function (item) {
    if (!item || !String(item.title || "").trim()) return;
    if (item.isPlayable === false) return;
    if (typeof item.uri === "string" && /^spotify:episode:/i.test(item.uri)) return;
    const ms = Number(item.duration);
    tracks.push({
      title: cleanText(item.title),
      artist: cleanText(item.subtitle),
      duration: Number.isFinite(ms) && ms > 0 ? Math.round(ms / 1000) : 0,
      sourceId: cleanText(item.uri || ""),
      videoId: ""
    });
  });
  if (!tracks.length) throw httpError("Playlist Spotify tidak memiliki lagu yang bisa diimpor.", 404);
  return {
    source: "spotify",
    id: "",
    url: "",
    title: title,
    description: "",
    owner: cleanText(entity.subtitle || "Spotify"),
    cover: cover,
    tracks: tracks.slice(0, MAX_RESOLVE_TRACKS),
    failed: 0
  };
}

async function loadSpotify(parsed) {
  const html = await fetchText("https://open.spotify.com/embed/playlist/" + encodeURIComponent(parsed.id));
  const payload = parseSpotifyHtml(html);
  payload.id = parsed.id;
  payload.url = parsed.url;
  payload.truncated = payload.tracks.length >= MAX_RESOLVE_TRACKS;
  return payload;
}

/* --------------------------------------------------------------------------
   Parser Apple Music
   -------------------------------------------------------------------------- */

function appleArtUrl(artwork) {
  if (!artwork || typeof artwork !== "object") return "";
  const source =
    (artwork.dictionary && artwork.dictionary.url) ||
    artwork.url ||
    (artwork.dictionary && artwork.dictionary.imageUrl) ||
    "";
  return String(source)
    .replace(/\{w\}/g, "600")
    .replace(/\{h\}/g, "600")
    .replace(/\{f\}/g, "jpg")
    .replace(/\{c\}/g, "bb");
}

function appleText(value) {
  if (typeof value === "string") return cleanText(value);
  if (value && typeof value === "object") {
    if (typeof value.title === "string") return cleanText(value.title);
    if (typeof value.name === "string") return cleanText(value.name);
    if (typeof value.value === "string") return cleanText(value.value);
  }
  return "";
}

function parseAppleHtml(html) {
  const raw = scriptContent(
    html,
    /<script[^>]*\bid=["']serialized-server-data["'][^>]*>([\s\S]*?)<\/script>/i
  );
  if (raw) {
    let root;
    try {
      root = JSON.parse(raw);
    } catch (error) {
      root = null;
    }
    const firstEntry = Array.isArray(root)
      ? root[0]
      : root && Array.isArray(root.data)
      ? root.data[0]
      : null;
    const sections = firstEntry && firstEntry.data && firstEntry.data.sections;
    if (Array.isArray(sections)) {
      const headerSection =
        sections.find(function (section) {
          return section && section.itemKind === "containerDetailHeaderLockup";
        }) ||
        sections.find(function (section) {
          return section && /header/i.test(String(section.id || ""));
        });
      const header =
        headerSection && Array.isArray(headerSection.items)
          ? headerSection.items.find(function (item) {
              return item && (item.title || item.artwork);
            }) || headerSection.items[0] || {}
          : {};
      const title = appleText(header.title);
      const cover = appleArtUrl(header.artwork);
      const owner = Array.isArray(header.subtitleLinks) && header.subtitleLinks.length
        ? appleText(header.subtitleLinks[0])
        : "";
      const tracks = [];
      sections.forEach(function (section) {
        if (!section || !Array.isArray(section.items)) return;
        const isTracks =
          section.itemKind === "trackLockup" ||
          (section.id && /^track-list(?:\b| -)/i.test(String(section.id)));
        if (!isTracks) return;
        section.items.forEach(function (item) {
          if (!item || !appleText(item.title)) return;
          if (item.isDisabled === true) return;
          const ms = Number(item.duration);
          tracks.push({
            title: appleText(item.title),
            artist:
              appleText(item.artistName) ||
              (Array.isArray(item.subtitleLinks) ? appleText(item.subtitleLinks[0]) : ""),
            album: appleText(item.albumName || item.collectionName || ""),
            duration: Number.isFinite(ms) && ms > 0 ? Math.round(ms / 1000) : 0,
            sourceId: appleText(item.id || ""),
            videoId: "",
            art: appleArtUrl(item.artwork)
          });
        });
      });
      if (title && tracks.length) {
        return {
          source: "apple",
          id: "",
          url: "",
          title: title,
          description: "",
          owner: owner || "Apple Music",
          cover: cover,
          tracks: tracks.slice(0, MAX_RESOLVE_TRACKS),
          failed: 0
        };
      }
    }
  }

  // Cadangan: JSON-LD schema.org MusicPlaylist.
  const ldRaw = scriptContent(
    html,
    /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/i
  );
  if (ldRaw) {
    try {
      let ld = JSON.parse(ldRaw);
      if (Array.isArray(ld)) ld = ld.find(function (item) { return item && /MusicPlaylist/i.test(String(item["@type"] || "")); });
      if (ld && /MusicPlaylist/i.test(String(ld["@type"] || ""))) {
        const list = Array.isArray(ld.track) ? ld.track : ld.track ? [ld.track] : [];
        const tracks = [];
        list.forEach(function (item) {
          if (!item) return;
          const name = appleText(item.name || item.title);
          if (!name) return;
          const durationIso = String(item.duration || "");
          const iso = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i.exec(durationIso);
          const duration = iso
            ? (Number(iso[1]) || 0) * 3600 + (Number(iso[2]) || 0) * 60 + (Number(iso[3]) || 0)
            : 0;
          tracks.push({
            title: name,
            artist: appleText(item.byArtist && (item.byArtist.name || item.byArtist)),
            duration,
            sourceId: String(item.url || item["@id"] || ""),
            videoId: ""
          });
        });
        if (tracks.length) {
          return {
            source: "apple",
            id: "",
            url: "",
            title: appleText(ld.name || ld.headline) || "Playlist Apple Music",
            description: appleText(ld.description || ""),
            owner: "Apple Music",
            cover: appleArtUrl(ld.image),
            tracks: tracks.slice(0, MAX_RESOLVE_TRACKS),
            failed: 0
          };
        }
      }
    } catch (error) {
      /* lanjut ke error di bawah */
    }
  }
  throw httpError("Playlist Apple Music tidak ditemukan atau bersifat privat.", 404);
}

async function loadApple(parsed) {
  const html = await fetchText(parsed.url);
  const payload = parseAppleHtml(html);
  payload.id = parsed.id;
  payload.url = parsed.url;
  payload.truncated = payload.tracks.length >= MAX_RESOLVE_TRACKS;
  return payload;
}

/* --------------------------------------------------------------------------
   Pencocokan lagu Spotify/Apple ke video YouTube
   -------------------------------------------------------------------------- */

function normalizeText(value) {
  return String(value || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function overlapScore(want, got) {
  if (!want || !got) return 0;
  const wantTokens = Array.from(new Set(want.split(" ").filter(Boolean)));
  const gotSet = new Set(got.split(" ").filter(Boolean));
  if (!wantTokens.length) return 0;
  let hits = 0;
  wantTokens.forEach(function (token) {
    if (gotSet.has(token)) hits += 1;
  });
  return hits / wantTokens.length;
}

function pickBestVideo(track, items) {
  const list = Array.isArray(items) ? items : [];
  const wantTitle = normalizeText(track.title);
  const wantArtist = normalizeText(track.artist);
  let best = null;
  let bestScore = -1;
  list.forEach(function (item) {
    if (!item || !/^[A-Za-z0-9_-]{11}$/.test(String(item.id || ""))) return;
    const gotTitle = normalizeText(item.title);
    const gotArtist = normalizeText(item.uploaderName);
    let score = 0;
    if (wantTitle && gotTitle) {
      if (gotTitle === wantTitle) score += 6;
      else if (gotTitle.includes(wantTitle) || wantTitle.includes(gotTitle)) score += 3.5;
      else score += overlapScore(wantTitle, gotTitle) * 3;
    }
    if (wantArtist && gotArtist) {
      const artist = overlapScore(wantArtist, gotArtist);
      score += artist * 2;
      if (gotArtist.includes(wantArtist)) score += 0.8;
    }
    if (score > bestScore) {
      best = item;
      bestScore = score;
    }
  });
  // Jangan menerima hasil yang sama sekali tidak berkaitan.
  if (best && bestScore >= 1.2) return best;
  return list.length && !wantTitle ? list[0] : null;
}

async function resolveToYouTube(track) {
  const key = normalizeText(String(track.artist || "") + " " + String(track.title || ""));
  if (!key) return "";
  if (resolverCache.has(key)) {
    const hit = cached(resolverCache, key);
    if (hit !== undefined && hit !== null) return hit;
  }
  const query = (cleanText(track.artist) + " " + cleanText(track.title)).trim().slice(0, 100);
  try {
    const items = await innertube.searchMusic(query, 6);
    let best = pickBestVideo(track, items);
    if (!best) {
      const videoItems = await innertube.searchVideo(query, "EgIQAQ%3D%3D", 6);
      best = pickBestVideo(track, videoItems);
    }
    const id = best && best.id ? String(best.id) : "";
    if (id) remember(resolverCache, key, id, 24 * 60 * 60 * 1000);
    return id;
  } catch (error) {
    return "";
  }
}

async function resolveTracks(tracks) {
  const source = Array.isArray(tracks) ? tracks : [];
  const results = new Array(source.length);
  let cursor = 0;
  const workers = [];
  const count = Math.min(RESOLVE_CONCURRENCY, Math.max(1, source.length));
  for (let worker = 0; worker < count; worker += 1) {
    workers.push(
      (async function run() {
        while (cursor < source.length) {
          const index = cursor;
          cursor += 1;
          const track = source[index];
          let videoId = track.videoId || "";
          if (!videoId) videoId = await resolveToYouTube(track);
          results[index] = {
            title: track.title,
            artist: track.artist || "",
            album: track.album || "",
            duration: Number(track.duration) || 0,
            sourceId: track.sourceId || "",
            videoId,
            url: videoId ? "https://www.youtube.com/watch?v=" + videoId : "",
            art: track.art || ""
          };
        }
      })()
    );
  }
  await Promise.all(workers);
  return results;
}

async function loadPlaylist(parsed) {
  if (parsed.source === "youtube") return loadYouTube(parsed);
  if (parsed.source === "spotify") return loadSpotify(parsed);
  if (parsed.source === "apple") return loadApple(parsed);
  throw httpError("Platform playlist belum didukung.", 400);
}

/* --------------------------------------------------------------------------
   Handler HTTP
   -------------------------------------------------------------------------- */

function inputFromRequest(req) {
  if (req && req.method && String(req.method).toUpperCase() === "POST") {
    let body = req.body;
    if (typeof body === "string") {
      try {
        body = JSON.parse(body);
      } catch (error) {
        body = null;
      }
    }
    if (body && typeof body === "object") {
      return body.url != null ? body.url : body.input != null ? body.input : body.link != null ? body.link : "";
    }
    return "";
  }
  return req && req.query ? req.query.url || req.query.q || "" : "";
}

async function handler(req, res) {
  if (!guard(req, res, "playlist", 30)) return;

  const method = String((req && req.method) || "GET").toUpperCase();
  if (method !== "GET" && method !== "POST") {
    res.setHeader("Cache-Control", "no-store");
    return res.status(405).json({ error: "Metode tidak didukung." });
  }

  let parsed;
  try {
    parsed = parseInput(inputFromRequest(req));
  } catch (error) {
    res.setHeader("Cache-Control", "no-store");
    return res.status(error.status || 400).json({ error: error.message });
  }

  const key = parsed.source + "|" + parsed.id;
  const hit = cached(cache, key);
  if (hit) {
    res.setHeader("Cache-Control", "public, s-maxage=900, stale-while-revalidate=1800");
    return res.json(hit);
  }

  try {
    const payload = await loadPlaylist(parsed);
    if (payload.source !== "youtube") {
      const resolved = await resolveTracks(payload.tracks);
      payload.failed = resolved.filter(function (track) {
        return !track.videoId;
      }).length;
      payload.tracks = resolved;
    } else {
      payload.tracks = payload.tracks.map(function (track) {
        return {
          title: track.title,
          artist: track.artist || "",
          album: track.album || "",
          duration: Number(track.duration) || 0,
          sourceId: track.sourceId || track.videoId,
          videoId: track.videoId,
          url: track.url || (track.videoId ? "https://www.youtube.com/watch?v=" + track.videoId : ""),
          art: track.art || (track.videoId ? "https://i.ytimg.com/vi/" + track.videoId + "/hqdefault.jpg" : "")
        };
      });
    }
    payload.total = payload.tracks.length;
    payload.imported = payload.tracks.filter(function (track) {
      return !!track.videoId;
    }).length;
    if (payload.imported > 0) {
      remember(cache, key, payload, CACHE_TTL);
      res.setHeader("Cache-Control", "public, s-maxage=900, stale-while-revalidate=1800");
    } else {
      res.setHeader("Cache-Control", "no-store");
    }
    return res.json(payload);
  } catch (error) {
    res.setHeader("Cache-Control", "no-store");
    console.warn("[playlist] gagal memuat playlist:", error && error.message ? error.message : error);
    return res.status((error && error.status) || 502).json({
      error:
        (error && error.message) ||
        "Gagal mengambil playlist. Periksa tautan lalu coba lagi."
    });
  }
}

handler.parseInput = parseInput;
handler.parseSpotifyHtml = parseSpotifyHtml;
handler.parseAppleHtml = parseAppleHtml;
handler.pickBestVideo = pickBestVideo;
handler._reset = function () {
  cache.clear();
  resolverCache.clear();
};

module.exports = handler;
