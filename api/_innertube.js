// SPDX-License-Identifier: GPL-3.0-or-later
// Klien InnerTube (API internal YouTube) untuk pencarian.
// Referensi: https://github.com/tombulled/innertube
// Tidak butuh API key resmi; memakai API key publik milik klien web YouTube.
const BASE = "https://youtubei.googleapis.com/youtubei/v1/";
const TIMEOUT = 12000;
const VIDEO_PARAMS = "EgIQAQ%3D%3D";
// Filter "Songs" untuk YouTube Music (sama seperti music_songs di Piped).
const MUSIC_SONGS_PARAMS = "EgWKAQIIAWoKEAkQBRAKEAMQBA%3D%3D";
// Filter "Videos" untuk YouTube Music (MV, live, cover, dll.).
const MUSIC_VIDEOS_PARAMS = "EgWKAQIQAWoKEAkQBRAKEAMQBA%3D%3D";
const VALID_GL = /^[A-Z]{2}$/;
const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const DURATION_RE = /^\d{1,2}:\d{2}(?::\d{2})?$/;
const TYPE_LABEL_RE = /^(song|video|single|ep|album|podcast|episode|lagu)$/i;
const VIEW_COUNT_RE = /\b(views?|plays?|tayangan|ditonton)\b/i;
const BULLET_RE = /^\s*[•·|]\s*$/;
const VIDEO_INTENT_RE =
  /\b(mv|music\s+video|official\s+video|video\s+klip|live|concert|konser|cover|acoustic|akustik|remix|slowed|reverb|nightcore|karaoke|lirik|lyrics?|instrumental|ost|fancam|session|mashup|full\s+album|visualizer)\b/i;

const CLIENTS = {
  web: {
    apiKey: "AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8",
    clientName: "WEB",
    clientVersion: "2.20250626.01.00",
    clientId: "1",
    referer: "https://www.youtube.com/",
    origin: ""
  },
  music: {
    apiKey: "AIzaSyC9XL3ZjWddXya6X74dJoCTL-WEYFDNX30",
    clientName: "WEB_REMIX",
    clientVersion: "1.20250626.03.00",
    clientId: "67",
    referer: "https://music.youtube.com/",
    origin: "https://music.youtube.com"
  }
};

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

const visitors = new Map();

function timedSignal(ms) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  return { signal: controller.signal, done: () => clearTimeout(timer) };
}

function normalizeGl(value) {
  const code = String(value || "").trim().toUpperCase();
  return VALID_GL.test(code) ? code : "US";
}

async function post(endpoint, body, clientKey, options) {
  const opts = options || {};
  const client = CLIENTS[clientKey || "web"] || CLIENTS.web;
  const gl = normalizeGl(opts.gl);
  const timer = timedSignal(Math.max(1000, Number(opts.timeout) || TIMEOUT));
  try {
    const headers = {
      "Content-Type": "application/json",
      "X-Goog-Api-Format-Version": "1",
      "X-YouTube-Client-Name": client.clientId,
      "X-YouTube-Client-Version": client.clientVersion,
      "User-Agent": USER_AGENT,
      Referer: client.referer,
      "Accept-Language": "en-US,en;q=0.9"
    };
    if (client.origin) headers.Origin = client.origin;
    const visitor = visitors.get(client.clientName);
    if (visitor) headers["X-Goog-Visitor-Id"] = visitor;
    if (opts.accessToken) headers.Authorization = "Bearer " + opts.accessToken;

    const response = await fetch(
      BASE + endpoint + "?key=" + client.apiKey + "&alt=json&prettyPrint=false",
      {
        method: "POST",
        headers,
        signal: timer.signal,
        body: JSON.stringify(
          Object.assign(
            {
              context: {
                client: {
                  clientName: client.clientName,
                  clientVersion: client.clientVersion,
                  gl,
                  hl: "en"
                }
              }
            },
            body
          )
        )
      }
    );

    const text = await response.text();
    if (!response.ok) {
      throw new Error("InnerTube " + endpoint + " HTTP " + response.status);
    }
    const data = JSON.parse(text);
    const nextVisitor =
      data && data.responseContext && data.responseContext.visitorData;
    if (nextVisitor) visitors.set(client.clientName, String(nextVisitor));
    if (data && data.error) {
      throw new Error(
        "InnerTube " + endpoint + ": " + (data.error.message || "error")
      );
    }
    return data;
  } finally {
    timer.done();
  }
}

/* --------------------------------------------------------------------------
   Parser hasil video biasa
   -------------------------------------------------------------------------- */

function collectRenderers(node, out, depth) {
  if (!node || typeof node !== "object" || depth > 40) return out;
  if (Array.isArray(node)) {
    for (const item of node) collectRenderers(item, out, depth + 1);
    return out;
  }
  if (node.videoRenderer && typeof node.videoRenderer === "object") {
    out.push(node.videoRenderer);
  }
  if (node.compactVideoRenderer && typeof node.compactVideoRenderer === "object") {
    out.push(node.compactVideoRenderer);
  }
  if (
    node.playlistVideoRenderer &&
    typeof node.playlistVideoRenderer === "object"
  ) {
    out.push(node.playlistVideoRenderer);
  }
  if (node.gridVideoRenderer && typeof node.gridVideoRenderer === "object") {
    out.push(node.gridVideoRenderer);
  }
  if (node.lockupViewModel && typeof node.lockupViewModel === "object") {
    out.push({ __lockup: node.lockupViewModel });
  }
  for (const key of Object.keys(node)) {
    if (
      key === "videoRenderer" ||
      key === "compactVideoRenderer" ||
      key === "playlistVideoRenderer" ||
      key === "gridVideoRenderer" ||
      key === "lockupViewModel"
    ) {
      continue;
    }
    const value = node[key];
    if (value && typeof value === "object") {
      collectRenderers(value, out, depth + 1);
    }
  }
  return out;
}

/* --------------------------------------------------------------------------
   Parser hasil YouTube Music (musicResponsiveListItemRenderer)
   -------------------------------------------------------------------------- */

function collectMusicRenderers(node, out, depth) {
  if (!node || typeof node !== "object" || depth > 40) return out;
  if (Array.isArray(node)) {
    for (const item of node) collectMusicRenderers(item, out, depth + 1);
    return out;
  }
  if (
    node.musicResponsiveListItemRenderer &&
    typeof node.musicResponsiveListItemRenderer === "object"
  ) {
    out.push(node.musicResponsiveListItemRenderer);
  }
  for (const key of Object.keys(node)) {
    if (key === "musicResponsiveListItemRenderer") continue;
    const value = node[key];
    if (value && typeof value === "object") {
      collectMusicRenderers(value, out, depth + 1);
    }
  }
  return out;
}

function textOf(value) {
  if (!value) return "";
  if (typeof value === "string") return value;
  if (typeof value.simpleText === "string") return value.simpleText;
  if (Array.isArray(value.runs)) {
    return value.runs.map((run) => String((run && run.text) || "")).join("");
  }
  return "";
}

function parseDuration(text) {
  if (!text) return 0;
  const parts = String(text).trim().split(":");
  let total = 0;
  for (const part of parts) {
    const value = parseInt(part, 10);
    if (!Number.isFinite(value)) return 0;
    total = total * 60 + value;
  }
  return total;
}

function durationOf(renderer) {
  const seconds = Number(renderer && renderer.lengthSeconds);
  if (Number.isFinite(seconds) && seconds > 0) return Math.round(seconds);
  return parseDuration(textOf(renderer && renderer.lengthText));
}

function collectMusicCardRenderers(node, out, depth) {
  if (!node || typeof node !== "object" || depth > 40) return out;
  if (Array.isArray(node)) {
    for (const item of node) collectMusicCardRenderers(item, out, depth + 1);
    return out;
  }
  if (
    node.musicCardShelfRenderer &&
    typeof node.musicCardShelfRenderer === "object"
  ) {
    out.push(node.musicCardShelfRenderer);
  }
  for (const key of Object.keys(node)) {
    if (key === "musicCardShelfRenderer") continue;
    const value = node[key];
    if (value && typeof value === "object") {
      collectMusicCardRenderers(value, out, depth + 1);
    }
  }
  return out;
}

function toLockupItem(model) {
  if (!model || model.contentType !== "LOCKUP_CONTENT_TYPE_VIDEO") return null;
  const id = String(model.contentId || "").trim();
  if (!VIDEO_ID_RE.test(id)) return null;

  const metaVm =
    model.metadata && model.metadata.lockupMetadataViewModel
      ? model.metadata.lockupMetadataViewModel
      : null;
  const titleObj = metaVm && metaVm.title;
  const title = (
    typeof (titleObj && titleObj.content) === "string"
      ? titleObj.content
      : textOf(titleObj)
  ).trim();
  if (!title) return null;

  let owner = "";
  const rows =
    metaVm &&
    metaVm.metadata &&
    metaVm.metadata.contentMetadataViewModel &&
    Array.isArray(metaVm.metadata.contentMetadataViewModel.metadataRows)
      ? metaVm.metadata.contentMetadataViewModel.metadataRows
      : [];
  for (const row of rows) {
    const parts = row && Array.isArray(row.metadataParts) ? row.metadataParts : [];
    for (const part of parts) {
      const text = (
        typeof (part && part.text && part.text.content) === "string"
          ? part.text.content
          : textOf(part && part.text)
      ).trim();
      if (!text || VIEW_COUNT_RE.test(text) || DURATION_RE.test(text)) continue;
      owner = text;
      break;
    }
    if (owner) break;
  }

  let duration = 0;
  const overlays =
    model.contentImage &&
    model.contentImage.thumbnailViewModel &&
    Array.isArray(model.contentImage.thumbnailViewModel.overlays)
      ? model.contentImage.thumbnailViewModel.overlays
      : [];
  for (const overlay of overlays) {
    const badges =
      overlay &&
      overlay.thumbnailOverlayBadgeViewModel &&
      Array.isArray(overlay.thumbnailOverlayBadgeViewModel.thumbnailBadges)
        ? overlay.thumbnailOverlayBadgeViewModel.thumbnailBadges
        : [];
    for (const badge of badges) {
      const text = String(
        (badge &&
          badge.thumbnailBadgeViewModel &&
          badge.thumbnailBadgeViewModel.text) ||
          ""
      ).trim();
      if (DURATION_RE.test(text)) {
        duration = parseDuration(text);
        break;
      }
    }
    if (duration) break;
  }

  return {
    id,
    url: "https://www.youtube.com/watch?v=" + id,
    title,
    uploaderName: owner,
    duration,
    kind: "video",
    source: "youtube"
  };
}

function toItem(renderer) {
  if (!renderer) return null;
  if (renderer.__lockup) return toLockupItem(renderer.__lockup);
  if (renderer.contentType === "LOCKUP_CONTENT_TYPE_VIDEO") {
    return toLockupItem(renderer);
  }
  const id = String(renderer.videoId || "").trim();
  if (!VIDEO_ID_RE.test(id)) return null;
  const title = textOf(renderer.title).trim();
  if (!title) return null;
  const owner =
    textOf(renderer.ownerText).trim() ||
    textOf(renderer.longBylineText).trim() ||
    textOf(renderer.shortBylineText).trim();
  return {
    id,
    url: "https://www.youtube.com/watch?v=" + id,
    title,
    uploaderName: owner,
    duration: durationOf(renderer),
    kind: "video",
    source: "youtube"
  };
}

function itemsFrom(data, limit) {
  const renderers = collectRenderers(data, [], 0);
  const seen = new Set();
  const list = [];
  for (const renderer of renderers) {
    const item = toItem(renderer);
    if (!item || seen.has(item.id)) continue;
    seen.add(item.id);
    list.push(item);
    if (list.length >= limit) break;
  }
  return list;
}

// Token halaman berikutnya disimpan di struktur yang berbeda-beda
// (continuationCommand untuk pencarian video, nextContinuationData untuk
// YouTube Music). Ambil token pertama yang ditemukan.
function findContinuation(node, depth) {
  if (!node || typeof node !== "object" || depth > 40) return "";
  if (Array.isArray(node)) {
    for (const item of node) {
      const token = findContinuation(item, depth + 1);
      if (token) return token;
    }
    return "";
  }
  const command = node.continuationCommand && node.continuationCommand.token;
  if (command) return String(command);
  const next = node.nextContinuationData && node.nextContinuationData.continuation;
  if (next) return String(next);
  const reload =
    node.reloadContinuationData && node.reloadContinuationData.continuation;
  if (reload) return String(reload);

  for (const key of Object.keys(node)) {
    if (
      key === "continuationCommand" ||
      key === "nextContinuationData" ||
      key === "reloadContinuationData"
    ) {
      continue;
    }
    const token = findContinuation(node[key], depth + 1);
    if (token) return token;
  }
  return "";
}

function findMusicVideoId(renderer) {
  const overlay =
    renderer &&
    renderer.overlay &&
    renderer.overlay.musicItemThumbnailOverlayRenderer &&
    renderer.overlay.musicItemThumbnailOverlayRenderer.content &&
    renderer.overlay.musicItemThumbnailOverlayRenderer.content
      .musicPlayButtonRenderer &&
    renderer.overlay.musicItemThumbnailOverlayRenderer.content
      .musicPlayButtonRenderer.playNavigationEndpoint &&
    renderer.overlay.musicItemThumbnailOverlayRenderer.content
      .musicPlayButtonRenderer.playNavigationEndpoint.watchEndpoint;
  const fromOverlay = overlay && overlay.videoId;
  if (fromOverlay) return String(fromOverlay);

  const fromPlaylist =
    renderer && renderer.playlistItemData && renderer.playlistItemData.videoId;
  if (fromPlaylist) return String(fromPlaylist);

  const columns = Array.isArray(renderer && renderer.flexColumns)
    ? renderer.flexColumns
    : [];
  for (const column of columns) {
    const flex =
      column && column.musicResponsiveListItemFlexColumnRenderer;
    const runs = flex && flex.text && flex.text.runs;
    if (!Array.isArray(runs)) continue;
    for (const run of runs) {
      const watch =
        run &&
        run.navigationEndpoint &&
        run.navigationEndpoint.watchEndpoint;
      if (watch && watch.videoId) return String(watch.videoId);
    }
  }

  const fromNav =
    renderer &&
    renderer.navigationEndpoint &&
    renderer.navigationEndpoint.watchEndpoint &&
    renderer.navigationEndpoint.watchEndpoint.videoId;
  if (fromNav) return String(fromNav);

  const menuItems =
    renderer &&
    renderer.menu &&
    renderer.menu.menuRenderer &&
    Array.isArray(renderer.menu.menuRenderer.items)
      ? renderer.menu.menuRenderer.items
      : [];
  for (const entry of menuItems) {
    const watch =
      entry &&
      entry.menuNavigationItemRenderer &&
      entry.menuNavigationItemRenderer.navigationEndpoint &&
      entry.menuNavigationItemRenderer.navigationEndpoint.watchEndpoint;
    if (watch && watch.videoId) return String(watch.videoId);
  }
  return "";
}

function splitMusicRuns(runs) {
  if (!Array.isArray(runs) || !runs.length) return [];
  const segments = [];
  let current = [];
  for (const run of runs) {
    const text = String((run && run.text) || "");
    if (BULLET_RE.test(text)) {
      const joined = current.join("").trim();
      if (joined) segments.push(joined);
      current = [];
    } else {
      current.push(text);
    }
  }
  const tail = current.join("").trim();
  if (tail) segments.push(tail);
  return segments;
}

function parseMusicByline(runs, initialDuration) {
  const segments = splitMusicRuns(runs);
  let start = 0;
  let kind = "";
  if (segments.length && TYPE_LABEL_RE.test(segments[0])) {
    if (/^video$/i.test(segments[0])) kind = "video";
    start = 1;
  }
  let duration = initialDuration || 0;
  let artist = "";
  for (let i = start; i < segments.length; i += 1) {
    const seg = segments[i];
    if (!seg) continue;
    if (DURATION_RE.test(seg)) {
      if (!duration) duration = parseDuration(seg);
      continue;
    }
    if (VIEW_COUNT_RE.test(seg)) continue;
    if (!artist) artist = seg;
  }
  return { artist, duration, kind };
}

function musicColumnText(renderer, index) {
  const column =
    Array.isArray(renderer && renderer.flexColumns)
      ? renderer.flexColumns[index]
      : null;
  const flex = column && column.musicResponsiveListItemFlexColumnRenderer;
  return flex && flex.text ? flex.text : null;
}

function toMusicItem(renderer, defaultKind) {
  if (!renderer) return null;
  const id = findMusicVideoId(renderer);
  if (!VIDEO_ID_RE.test(id)) return null;

  const title = textOf(musicColumnText(renderer, 0)).trim();
  if (!title) return null;

  const byline = musicColumnText(renderer, 1);
  const runs = byline && Array.isArray(byline.runs) ? byline.runs : [];
  const parsed = parseMusicByline(runs, fixedDuration(renderer));
  let artist = parsed.artist;
  const duration = parsed.duration;
  const kind = parsed.kind || defaultKind || "song";

  if (!artist) {
    artist =
      textOf(renderer.longBylineText).trim() ||
      textOf(renderer.shortBylineText).trim();
  }

  return {
    id,
    url: "https://www.youtube.com/watch?v=" + id,
    title,
    uploaderName: artist,
    duration,
    kind,
    source: "ytmusic"
  };
}

function findCardVideoId(renderer) {
  const fromOnTap =
    renderer &&
    renderer.onTap &&
    renderer.onTap.watchEndpoint &&
    renderer.onTap.watchEndpoint.videoId;
  if (fromOnTap && VIDEO_ID_RE.test(String(fromOnTap))) return String(fromOnTap);

  const titleRuns =
    renderer && renderer.title && Array.isArray(renderer.title.runs)
      ? renderer.title.runs
      : [];
  for (const run of titleRuns) {
    const watch =
      run && run.navigationEndpoint && run.navigationEndpoint.watchEndpoint;
    if (watch && watch.videoId && VIDEO_ID_RE.test(String(watch.videoId))) {
      return String(watch.videoId);
    }
  }

  const buttons = Array.isArray(renderer && renderer.buttons)
    ? renderer.buttons
    : [];
  for (const button of buttons) {
    const watch =
      button &&
      button.buttonRenderer &&
      button.buttonRenderer.command &&
      button.buttonRenderer.command.watchEndpoint;
    if (watch && watch.videoId && VIDEO_ID_RE.test(String(watch.videoId))) {
      return String(watch.videoId);
    }
  }
  return "";
}

function toMusicCardItem(renderer, defaultKind) {
  if (!renderer) return null;
  const id = findCardVideoId(renderer);
  if (!VIDEO_ID_RE.test(id)) return null;

  const title = textOf(renderer.title).trim();
  if (!title) return null;

  const runs =
    renderer.subtitle && Array.isArray(renderer.subtitle.runs)
      ? renderer.subtitle.runs
      : [];
  const parsed = parseMusicByline(runs, 0);
  const artist = parsed.artist || textOf(renderer.subtitle).trim();
  const kind = parsed.kind || defaultKind || "song";

  return {
    id,
    url: "https://www.youtube.com/watch?v=" + id,
    title,
    uploaderName: artist,
    duration: parsed.duration,
    kind,
    source: "ytmusic"
  };
}

function fixedDuration(renderer) {
  const columns = Array.isArray(renderer && renderer.fixedColumns)
    ? renderer.fixedColumns
    : [];
  for (const column of columns) {
    const fixed =
      column && column.musicResponsiveListItemFixedColumnRenderer;
    const text = textOf(fixed && fixed.text).trim();
    if (/^\d{1,2}:\d{2}(?::\d{2})?$/.test(text)) return parseDuration(text);
  }
  return 0;
}

function bestThumbUrl(thumbnailContainer) {
  const thumb =
    thumbnailContainer &&
    thumbnailContainer.musicThumbnailRenderer &&
    thumbnailContainer.musicThumbnailRenderer.thumbnail;
  const thumbs = thumb && Array.isArray(thumb.thumbnails) ? thumb.thumbnails : [];
  if (!thumbs.length) return "";
  const sorted = thumbs.slice().sort(function (a, b) {
    return (Number(b && b.width) || 0) - (Number(a && a.width) || 0);
  });
  return String((sorted[0] && sorted[0].url) || "");
}

// Baris pada daftar putar YouTube Music: kolom 1 memuat nama artis lengkap
// (bisa terdiri dari beberapa run), durasi ada di kolom tetap.
function toBrowseItem(renderer) {
  if (!renderer) return null;
  const id = findMusicVideoId(renderer);
  if (!/^[A-Za-z0-9_-]{11}$/.test(id)) return null;
  const title = textOf(musicColumnText(renderer, 0)).trim();
  if (!title) return null;
  let artist = textOf(musicColumnText(renderer, 1)).trim();
  let duration = fixedDuration(renderer);
  const clock = artist.match(/(?:\s*[•·]\s*)?(\d{1,2}:\d{2}(?::\d{2})?)\s*$/);
  if (clock) {
    if (!duration) duration = parseDuration(clock[1]);
    artist = artist.slice(0, clock.index).trim();
  }
  if (!artist) {
    artist =
      textOf(renderer.longBylineText).trim() ||
      textOf(renderer.shortBylineText).trim();
  }
  return {
    id,
    url: "https://www.youtube.com/watch?v=" + id,
    title,
    uploaderName: artist,
    duration,
    art: bestThumbUrl(renderer.thumbnail)
  };
}

function musicItemsFrom(data, limit, defaultKind) {
  const cards = collectMusicCardRenderers(data, [], 0);
  const renderers = collectMusicRenderers(data, [], 0);
  const seen = new Set();
  const list = [];
  for (const card of cards) {
    const item = toMusicCardItem(card, defaultKind);
    if (!item || seen.has(item.id)) continue;
    seen.add(item.id);
    list.push(item);
    if (list.length >= limit) return list;
  }
  for (const renderer of renderers) {
    const item = toMusicItem(renderer, defaultKind);
    if (!item || seen.has(item.id)) continue;
    seen.add(item.id);
    list.push(item);
    if (list.length >= limit) break;
  }
  return list;
}

/* --------------------------------------------------------------------------
   Pencarian
   -------------------------------------------------------------------------- */

async function searchVideoResult(query, params, limit, continuation, gl) {
  const body = continuation ? { continuation } : { query };
  if (!continuation && params) body.params = params;
  const data = await post("search", body, "web", { gl });
  return {
    items: itemsFrom(data, limit),
    continuation: findContinuation(data, 0)
  };
}

async function searchVideoOnce(query, params, limit, gl) {
  const result = await searchVideoResult(query, params, limit, "", gl);
  return result.items;
}

async function searchMusicResult(query, limit, continuation, gl) {
  const body = continuation ? { continuation } : { query, params: MUSIC_SONGS_PARAMS };
  const data = await post("search", body, "music", { gl });
  return {
    items: musicItemsFrom(data, limit, "song"),
    continuation: findContinuation(data, 0)
  };
}

async function searchMusicOnce(query, limit, gl) {
  const result = await searchMusicResult(query, limit, "", gl);
  return result.items;
}

async function searchMusicVideosResult(query, limit, continuation, gl) {
  const body = continuation ? { continuation } : { query, params: MUSIC_VIDEOS_PARAMS };
  const data = await post("search", body, "music", { gl });
  return {
    items: musicItemsFrom(data, limit, "video"),
    continuation: findContinuation(data, 0)
  };
}

async function searchMusicVideosOnce(query, limit, gl) {
  const result = await searchMusicVideosResult(query, limit, "", gl);
  return result.items;
}

/* --------------------------------------------------------------------------
   Playlist YouTube Music (browse VL<id> + halaman berikutnya)
   -------------------------------------------------------------------------- */

function findMusicHeader(node, depth) {
  if (!node || typeof node !== "object" || depth > 40) return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findMusicHeader(item, depth + 1);
      if (found) return found;
    }
    return null;
  }
  if (node.musicResponsiveHeaderRenderer && typeof node.musicResponsiveHeaderRenderer === "object") {
    return node.musicResponsiveHeaderRenderer;
  }
  if (node.musicDetailHeaderRenderer && typeof node.musicDetailHeaderRenderer === "object") {
    return node.musicDetailHeaderRenderer;
  }
  if (
    node.musicEditablePlaylistDetailHeaderRenderer &&
    node.musicEditablePlaylistDetailHeaderRenderer.header &&
    typeof node.musicEditablePlaylistDetailHeaderRenderer.header === "object"
  ) {
    const inner = node.musicEditablePlaylistDetailHeaderRenderer.header;
    if (inner.musicResponsiveHeaderRenderer) return inner.musicResponsiveHeaderRenderer;
    if (inner.musicDetailHeaderRenderer) return inner.musicDetailHeaderRenderer;
  }
  for (const key of Object.keys(node)) {
    if (
      key === "musicResponsiveHeaderRenderer" ||
      key === "musicDetailHeaderRenderer" ||
      key === "musicEditablePlaylistDetailHeaderRenderer"
    ) {
      continue;
    }
    const found = findMusicHeader(node[key], depth + 1);
    if (found) return found;
  }
  return null;
}

function parsePlaylistHeader(data) {
  const header = findMusicHeader(data, 0);
  if (!header) return null;
  const title = textOf(header.title).trim();
  const thumb =
    header.thumbnail &&
    header.thumbnail.musicThumbnailRenderer &&
    header.thumbnail.musicThumbnailRenderer.thumbnail;
  const thumbs = thumb && Array.isArray(thumb.thumbnails) ? thumb.thumbnails : [];
  let cover = "";
  if (thumbs.length) {
    const sorted = thumbs.slice().sort(function (a, b) {
      return (Number(b && b.width) || 0) - (Number(a && a.width) || 0);
    });
    cover = String((sorted[0] && sorted[0].url) || "");
  }
  const subtitleRuns =
    header.subtitle && Array.isArray(header.subtitle.runs)
      ? header.subtitle.runs.map(function (run) {
          return String((run && run.text) || "").trim();
        })
      : [];
  let owner = "";
  for (const text of subtitleRuns) {
    if (!text || text === "Playlist" || text === "•" || text === "·" || /^\d{4}$/.test(text)) continue;
    owner = text;
    break;
  }
  const description = textOf(header.description).trim();
  return {
    id: String(header.playlistId || ""),
    title,
    description,
    owner,
    cover
  };
}

async function browsePlaylist(playlistId, options) {
  const opts = options || {};
  const id = String(playlistId || "").trim();
  if (!/^[A-Za-z0-9_-]{10,}$/.test(id)) {
    throw new Error("ID playlist YouTube tidak valid");
  }
  const limit = Math.min(Math.max(Number(opts.limit) || 200, 1), 1000);
  const maxPages = Math.min(Math.max(Number(opts.maxPages) || 10, 1), 20);
  const timeout = Number(opts.timeout) || TIMEOUT;
  let data = await post("browse", { browseId: "VL" + id }, "music", { timeout });
  const header = parsePlaylistHeader(data) || { title: "", description: "", owner: "", cover: "" };
  let continuation = findContinuation(data, 0);
  const seen = new Set();
  const items = [];
  let pages = 1;
  let done = false;
  while (!done) {
    const renderers = collectMusicRenderers(data, [], 0);
    for (const renderer of renderers) {
      const item = toBrowseItem(renderer);
      if (!item || seen.has(item.id)) continue;
      seen.add(item.id);
      items.push(item);
      if (items.length >= limit) {
        done = true;
        break;
      }
    }
    if (!done && continuation && pages < maxPages) {
      pages += 1;
      // eslint-disable-next-line no-await-in-loop
      data = await post("browse", { continuation }, "music", { timeout });
      continuation = findContinuation(data, 0);
    } else {
      done = true;
    }
  }
  return {
    id,
    title: header.title || "",
    description: header.description || "",
    owner: header.owner || "",
    cover: header.cover || "",
    items
  };
}

function encodeCursor(map) {
  if (!map || typeof map !== "object") return "";
  const clean = {};
  for (const key of ["m", "mv", "v"]) {
    const val = typeof map[key] === "string" ? map[key].trim() : "";
    if (val) clean[key] = val;
  }
  if (!Object.keys(clean).length) return "";
  return "v2:" + Buffer.from(JSON.stringify(clean), "utf8").toString("base64url");
}

function decodeCursor(token) {
  const text = String(token || "").trim();
  if (!text.startsWith("v2:")) return null;
  try {
    const parsed = JSON.parse(
      Buffer.from(text.slice(3), "base64url").toString("utf8")
    );
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const out = {};
    for (const key of ["m", "mv", "v"]) {
      const val = typeof parsed[key] === "string" ? parsed[key].trim() : "";
      if (val) out[key] = val;
    }
    return Object.keys(out).length ? out : null;
  } catch (error) {
    return null;
  }
}

function normalizeQueryText(value) {
  return String(value || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function mergeSearchResults(query, sources) {
  const opts = sources || {};
  const limit = Math.min(Math.max(Number(opts.limit) || 50, 1), 60);
  const queryNorm = normalizeQueryText(query);
  const queryTokens = queryNorm ? queryNorm.split(" ").filter(Boolean) : [];
  const wantsVideo = VIDEO_INTENT_RE.test(queryNorm);

  const buckets = [
    { list: Array.isArray(opts.musicSongs) ? opts.musicSongs : [], priority: 0 },
    { list: Array.isArray(opts.musicVideos) ? opts.musicVideos : [], priority: 1 },
    { list: Array.isArray(opts.ytVideos) ? opts.ytVideos : [], priority: 2 }
  ];

  const byId = new Map();
  for (const bucket of buckets) {
    for (let index = 0; index < bucket.list.length; index += 1) {
      const raw = bucket.list[index];
      if (!raw || !raw.id) continue;
      const rankScore = Math.max(0, 6 - index * 0.45);
      const existing = byId.get(raw.id);
      if (existing) {
        if ((!existing.item.duration || existing.item.duration <= 0) && raw.duration > 0) {
          existing.item.duration = raw.duration;
        }
        if (rankScore > existing.rankScore) {
          existing.rankScore = rankScore;
        }
        if (bucket.priority < existing.priority) {
          existing.priority = bucket.priority;
          existing.index = index;
          existing.item = Object.assign({}, raw, {
            duration: raw.duration > 0 ? raw.duration : existing.item.duration
          });
        }
        continue;
      }
      byId.set(raw.id, {
        item: Object.assign({}, raw),
        priority: bucket.priority,
        index,
        rankScore
      });
    }
  }

  const scored = [];
  for (const entry of byId.values()) {
    const item = entry.item;
    const titleNorm = normalizeQueryText(item.title);
    const uploaderNorm = normalizeQueryText(item.uploaderName);
    const haystack = (titleNorm + " " + uploaderNorm).trim();
    let score = entry.rankScore;

    if (queryNorm) {
      if (titleNorm === queryNorm) {
        score += 12;
      } else if (titleNorm.includes(queryNorm)) {
        score += 7;
      } else if (titleNorm.length >= 3 && queryNorm.includes(titleNorm)) {
        score += 4;
      }
      if (queryTokens.length) {
        let matched = 0;
        for (const token of queryTokens) {
          if (haystack.includes(token)) matched += 1;
        }
        score += (matched / queryTokens.length) * 8;
      }
    }

    if (wantsVideo) {
      if (item.kind === "video") score += 3.0;
    } else if (item.kind === "song") {
      score += 2.5;
    } else if (item.source === "ytmusic" && item.kind === "video") {
      score += 1.0;
    }

    if (!item.duration || item.duration <= 0) {
      score -= 4;
    }

    scored.push({
      item,
      score,
      priority: entry.priority,
      index: entry.index
    });
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.priority !== b.priority) return a.priority - b.priority;
    return a.index - b.index;
  });

  return scored.slice(0, limit).map((entry) => entry.item);
}

function dedupeItems(list) {
  const seen = new Set();
  const out = [];
  for (const item of list) {
    if (!item || !item.id || seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out;
}

function interleaveGroups(groups, limit) {
  const seen = new Set();
  const out = [];
  let maxLen = 0;
  for (const group of groups) {
    if (group.length > maxLen) maxLen = group.length;
  }
  for (let i = 0; i < maxLen; i += 1) {
    for (const group of groups) {
      if (i >= group.length) continue;
      const item = group[i];
      if (!item || !item.id || seen.has(item.id)) continue;
      seen.add(item.id);
      out.push(item);
      if (out.length >= limit) return out;
    }
  }
  return out;
}

// Jaringan ke YouTube sesekali gagal sesaat (fetch failed). Coba lagi hanya
// saat permintaan melempar galat; hasil kosong yang sukses tidak diulang.
async function searchMusicWithRetry(query, limit, attempts, gl) {
  const total = Math.max(1, Number(attempts) || 2);
  let lastError = null;
  for (let i = 0; i < total; i += 1) {
    try {
      return await searchMusicResult(query, limit, "", gl);
    } catch (error) {
      lastError = error;
    }
    if (i < total - 1) {
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
  throw lastError || new Error("Pencarian YouTube Music gagal");
}

// Halaman berikutnya. Cursor v2 membawa token gabungan dari beberapa katalog;
// token tunggal lama tetap didukung untuk kompatibilitas.
async function searchMore(token, options) {
  const opts = options || {};
  const cursor = String(token || "").trim();
  if (!cursor) return { items: [], alternates: [], continuation: "", page: "all" };
  const limit = Math.min(Math.max(Number(opts.limit) || 50, 1), 60);
  const gl = opts.gl;

  const composite = decodeCursor(cursor);
  if (composite) {
    const tasks = [];
    const keys = [];
    if (composite.m) {
      keys.push("m");
      tasks.push(searchMusicResult("", limit, composite.m, gl));
    }
    if (composite.mv) {
      keys.push("mv");
      tasks.push(searchMusicVideosResult("", Math.min(limit, 30), composite.mv, gl));
    }
    if (composite.v) {
      keys.push("v");
      tasks.push(searchVideoResult("", "", limit, composite.v, gl));
    }
    const settled = await Promise.allSettled(tasks);
    const byKey = {
      m: { items: [], continuation: "" },
      mv: { items: [], continuation: "" },
      v: { items: [], continuation: "" }
    };
    let fulfilledCount = 0;
    let firstError = null;
    for (let i = 0; i < keys.length; i += 1) {
      if (settled[i].status === "fulfilled" && settled[i].value) {
        fulfilledCount += 1;
        byKey[keys[i]] = settled[i].value;
      } else if (!firstError && settled[i].reason) {
        firstError = settled[i].reason;
      }
    }
    if (!fulfilledCount && firstError) throw firstError;

    // Utamakan metadata song > ytmusic video > youtube video sambil menjaga urutan.
    const songIds = new Set(byKey.m.items.map((item) => item.id));
    const mvOnly = byKey.mv.items.filter((item) => !songIds.has(item.id));
    const takenIds = new Set([...songIds, ...mvOnly.map((item) => item.id)]);
    const vOnly = byKey.v.items.filter((item) => !takenIds.has(item.id));
    const items = interleaveGroups([byKey.m.items, mvOnly, vOnly], limit);
    const alternates = dedupeItems(byKey.v.items.concat(byKey.mv.items));
    const nextCursor = encodeCursor({
      m: byKey.m.continuation,
      mv: byKey.mv.continuation,
      v: byKey.v.continuation
    });
    return {
      items,
      alternates: alternates.length ? alternates : items,
      continuation: nextCursor,
      page: opts.page === "video" || opts.page === "music" ? opts.page : "all"
    };
  }

  const page = opts.page === "video" ? "video" : "music";

  if (page === "video") {
    const result = await searchVideoResult("", "", limit, cursor, gl);
    return { items: result.items, alternates: result.items, continuation: result.continuation, page: "video" };
  }

  try {
    const result = await searchMusicResult("", limit, cursor, gl);
    if (result.items.length) {
      return { items: result.items, alternates: result.items, continuation: result.continuation, page: "music" };
    }
  } catch (error) {
    /* Token musik bisa kedaluwarsa; coba klien video di bawah. */
  }
  const fallback = await searchVideoResult("", "", limit, cursor, gl);
  return { items: fallback.items, alternates: fallback.items, continuation: fallback.continuation, page: "video" };
}

function normalizeScope(value) {
  return value === "music" || value === "video" ? value : "all";
}

async function search(query, options) {
  const opts = options || {};
  const scope = normalizeScope(opts.scope);
  const gl = opts.gl;
  const limit = Math.min(Math.max(Number(opts.limit) || 50, 1), 60);
  const text = String(query || "").replace(/\s+/g, " ").trim().slice(0, 80);
  if (!text) {
    return { items: [], alternates: [], continuation: "", page: scope, scope, degraded: false };
  }

  if (scope === "music") {
    const results = await Promise.allSettled([
      searchMusicWithRetry(text, limit, 2, gl),
      searchVideoResult(text, VIDEO_PARAMS, Math.min(limit, 30), "", gl)
    ]);
    const music =
      results[0].status === "fulfilled"
        ? results[0].value
        : { items: [], continuation: "" };
    const video =
      results[1].status === "fulfilled"
        ? results[1].value
        : { items: [], continuation: "" };

    let items = music.items;
    let continuation = music.continuation;
    let page = "music";
    const degraded = music.items.length === 0;

    if (!items.length) {
      page = "video";
      if (video.items.length) {
        items = video.items;
        continuation = video.continuation;
      } else {
        try {
          const fallback = await searchVideoResult(text, "", limit, "", gl);
          items = fallback.items;
          continuation = fallback.continuation;
        } catch (error) {
          items = [];
          continuation = "";
        }
      }
    }

    const alternates = video.items.length ? video.items : items;
    if (!items.length) {
      const reason = results
        .filter((result) => result.status === "rejected")
        .map((result) => result.reason)
        .find(Boolean);
      throw reason || new Error("Pencarian InnerTube tidak mengembalikan hasil");
    }
    return { items, alternates, continuation, page, scope, degraded };
  }

  if (scope === "video") {
    const results = await Promise.allSettled([
      searchVideoResult(text, VIDEO_PARAMS, limit, "", gl),
      searchMusicVideosResult(text, Math.min(limit, 30), "", gl)
    ]);
    let video =
      results[0].status === "fulfilled"
        ? results[0].value
        : { items: [], continuation: "" };
    const musicVideos =
      results[1].status === "fulfilled"
        ? results[1].value
        : { items: [], continuation: "" };

    if (!video.items.length) {
      try {
        video = await searchVideoResult(text, "", limit, "", gl);
      } catch (error) {
        /* Tetap lanjutkan dengan hasil video YouTube Music bila ada. */
      }
    }

    const items = mergeSearchResults(text, {
      musicSongs: [],
      musicVideos: musicVideos.items,
      ytVideos: video.items,
      limit
    });
    const continuation = encodeCursor({
      mv: musicVideos.continuation,
      v: video.continuation
    });

    if (!items.length) {
      const reason = results
        .filter((result) => result.status === "rejected")
        .map((result) => result.reason)
        .find(Boolean);
      throw reason || new Error("Pencarian InnerTube tidak mengembalikan hasil");
    }
    return { items, alternates: items, continuation, page: "video", scope, degraded: false };
  }

  // scope === "all": gabungkan YouTube Music Songs, YouTube Music Videos, dan video YouTube biasa.
  const results = await Promise.allSettled([
    searchMusicWithRetry(text, limit, 2, gl),
    searchMusicVideosResult(text, Math.min(limit, 30), "", gl),
    searchVideoResult(text, VIDEO_PARAMS, limit, "", gl)
  ]);

  const music =
    results[0].status === "fulfilled"
      ? results[0].value
      : { items: [], continuation: "" };
  const musicVideos =
    results[1].status === "fulfilled"
      ? results[1].value
      : { items: [], continuation: "" };
  let video =
    results[2].status === "fulfilled"
      ? results[2].value
      : { items: [], continuation: "" };

  if (!video.items.length) {
    try {
      video = await searchVideoResult(text, "", limit, "", gl);
    } catch (error) {
      /* Abaikan kegagalan cadangan tanpa filter. */
    }
  }

  const items = mergeSearchResults(text, {
    musicSongs: music.items,
    musicVideos: musicVideos.items,
    ytVideos: video.items,
    limit
  });
  const continuation = encodeCursor({
    m: music.continuation,
    mv: musicVideos.continuation,
    v: video.continuation
  });
  const altList = dedupeItems(video.items.concat(musicVideos.items));
  const alternates = altList.length ? altList : items;
  const degraded = results[0].status === "rejected" && results[1].status === "rejected";

  if (!items.length) {
    const reason = results
      .filter((result) => result.status === "rejected")
      .map((result) => result.reason)
      .find(Boolean);
    throw reason || new Error("Pencarian InnerTube tidak mengembalikan hasil");
  }

  return { items, alternates, continuation, page: "all", scope, degraded };
}

module.exports = {
  search,
  searchMore,
  searchMusic: searchMusicOnce,
  searchMusicVideos: searchMusicVideosOnce,
  searchVideo: searchVideoOnce,
  browsePlaylist,
  parsePlaylistHeader,
  parseDuration,
  toBrowseItem,
  toMusicItem,
  toMusicCardItem,
  toItem,
  mergeSearchResults,
  encodeCursor,
  decodeCursor,
  findContinuation
};
