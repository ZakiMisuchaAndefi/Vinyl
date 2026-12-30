// SPDX-License-Identifier: GPL-3.0-or-later
/* ==========================================================================
   online.js — musik online tanpa API key
   Sumber: YouTube — cari lagu dengan kata kunci, atau tempel tautan video.
   Pemutaran memakai URL audio dari resolver server (lokal) atau instance
   Invidious (Vercel) yang dipilih otomatis oleh youtube.js.
   ========================================================================== */

(function (AM) {
  "use strict";

  const CACHE_TTL = 5 * 60 * 1000;
  const REQUEST_TIMEOUT = 20000;
  const MAX_TRACKS = 3000;
  const LIKES_KEY = "musik.online.likes.v1";
  const LIKES_MAX = 500;
  const PLAYS_KEY = "musik.online.plays.v1";
  const PLAYS_MAX = 1000;

  const state = {
    provider: "youtube",
    scope: "all",
    query: "",
    mode: "intro",
    status: "idle",
    error: "",
    errorKind: "",
    results: [],
    resultKey: "",
    continuation: "",
    page: "all",
    hasMore: false,
    loadingMore: false,
    degraded: false,
    lastUpdated: 0,
    token: 0,
    audioPrefetchToken: 0,
    pending: null,
    controller: null
  };

  const tracks = new Map();
  const resultSets = new Map();
  const cache = new Map();
  const listeners = new Map();
  const likedMap = new Map();
  let likedOrder = [];
  const playMap = new Map();

  /* ------------------------------------------------------------------------
     Event & helper
     ------------------------------------------------------------------------ */

  function on(type, handler) {
    if (!listeners.has(type)) listeners.set(type, new Set());
    listeners.get(type).add(handler);
    return function off() {
      const set = listeners.get(type);
      if (set) set.delete(handler);
    };
  }

  function emit(type, detail) {
    const set = listeners.get(type);
    if (!set) return;
    set.forEach((handler) => {
      try {
        handler(detail);
      } catch (error) {
        console.error("[online] listener error:", error);
      }
    });
  }

  function normalizeProvider(value) {
    return "youtube";
  }

  function normalizeScope(value) {
    return value === "music" || value === "video" ? value : "all";
  }

  function cleanQuery(value) {
    return String(value || "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 80);
  }

  function keyFor(provider, query, scope) {
    return (
      normalizeProvider(provider) +
      "|" +
      normalizeScope(scope) +
      "|" +
      cleanQuery(query).toLowerCase()
    );
  }

  function providerLabel() {
    return "YouTube";
  }

  function rememberTrack(track) {
    if (!track || !track.id) return;
    track.liked = likedMap.has(track.id);
    const played = playMap.get(track.id);
    if (played) {
      track.playCount = played.playCount;
      track.lastPlayedAt = played.lastPlayedAt;
    }
    tracks.set(track.id, track);
    if (tracks.size > MAX_TRACKS) {
      const first = tracks.keys().next();
      if (!first.done) tracks.delete(first.value);
    }
  }

  /* ------------------------------------------------------------------------
     Lagu Suka dari internet
     Disimpan terpisah dari favorit perpustakaan lokal dan bertahan setelah
     halaman dimuat ulang. Data lagu ikut disimpan agar bisa diputar lagi.
     ------------------------------------------------------------------------ */

  function plainTrack(track) {
    if (!track || !track.id) return null;
    return {
      id: track.id,
      online: true,
      provider: track.provider || "youtube",
      providerLabel: track.providerLabel || providerLabel(track.provider),
      sourceId: track.sourceId || "",
      kind: track.kind === "song" ? "song" : "video",
      source: track.source || "",
      title: track.title || "YouTube",
      artist: track.artist || "YouTube",
      album: track.album || "YouTube",
      duration: Math.max(0, Math.round(Number(track.duration) || 0)),
      art: track.art || "",
      externalUrl: track.externalUrl || "",
      candidates: Array.isArray(track.candidates) ? track.candidates.slice(0, 6) : []
    };
  }

  function loadLikes() {
    try {
      const raw = window.localStorage.getItem(LIKES_KEY);
      if (!raw) return;
      const data = JSON.parse(raw);
      const list = Array.isArray(data)
        ? data
        : data && Array.isArray(data.tracks)
          ? data.tracks
          : [];
      list.slice(0, LIKES_MAX).forEach((saved) => {
        const clean = plainTrack(saved);
        if (!clean || !isOnlineId(clean.id)) return;
        if (likedMap.has(clean.id)) return;
        clean.liked = true;
        likedMap.set(clean.id, clean);
        likedOrder.push(clean.id);
        rememberTrack(clean);
      });
    } catch (error) {
      console.warn("[online] gagal memuat lagu suka:", error);
    }
  }

  function persistLikes() {
    try {
      const list = likedOrder
        .map((id) => {
          const live = tracks.get(id);
          return plainTrack(live || likedMap.get(id));
        })
        .filter(Boolean);
      window.localStorage.setItem(
        LIKES_KEY,
        JSON.stringify({ version: 1, tracks: list })
      );
    } catch (error) {
      console.warn("[online] gagal menyimpan lagu suka:", error);
    }
  }

  function isLiked(id) {
    return !!id && likedMap.has(String(id));
  }

  function likedTracks() {
    return likedOrder
      .map((id) => {
        const live = tracks.get(id);
        if (live) {
          live.liked = true;
          return live;
        }
        return likedMap.get(id) || null;
      })
      .filter(Boolean);
  }

  function likedTrackIds() {
    return likedOrder.slice();
  }

  function toggleLike(input) {
    const id = typeof input === "string" ? input : input && input.id;
    if (!id || !isOnlineId(id)) return false;
    const source =
      (input && typeof input === "object" ? input : null) ||
      tracks.get(id) ||
      likedMap.get(id);
    if (!source) return false;

    const nowLiked = !likedMap.has(id);
    if (nowLiked) {
      const saved = plainTrack(source);
      if (!saved) return false;
      saved.liked = true;
      likedMap.set(id, saved);
      likedOrder = [id].concat(likedOrder.filter((item) => item !== id)).slice(0, LIKES_MAX);
      source.liked = true;
      source.online = true;
      tracks.set(id, source);
    } else {
      likedMap.delete(id);
      likedOrder = likedOrder.filter((item) => item !== id);
      source.liked = false;
    }

    persistLikes();
    emit("likeschange", { id, liked: nowLiked, track: source });
    return nowLiked;
  }

  /* ------------------------------------------------------------------------
     Statistik putar lagu online
     Disimpan terpisah dari lagu suka agar jumlah putar bertahan setelah
     halaman dimuat ulang. Data lagu ikut disimpan supaya Most Played tetap
     bisa diputar walau hasil pencarian sudah tidak ada di memori.
     ------------------------------------------------------------------------ */

  function playSnapshot(saved) {
    const clean = plainTrack(saved);
    if (!clean || !isOnlineId(clean.id)) return null;
    const playCount = Math.floor(Number(saved && saved.playCount));
    if (!Number.isFinite(playCount) || playCount <= 0) return null;
    clean.playCount = playCount;
    clean.lastPlayedAt = Math.max(0, Number(saved && saved.lastPlayedAt) || 0);
    return clean;
  }

  function loadPlays() {
    try {
      const raw = window.localStorage.getItem(PLAYS_KEY);
      if (!raw) return;
      const data = JSON.parse(raw);
      const list = Array.isArray(data)
        ? data
        : data && Array.isArray(data.tracks)
          ? data.tracks
          : [];
      list.slice(0, PLAYS_MAX).forEach((saved) => {
        const clean = playSnapshot(saved);
        if (!clean || playMap.has(clean.id)) return;
        playMap.set(clean.id, clean);
        rememberTrack(clean);
      });
    } catch (error) {
      console.warn("[online] gagal memuat statistik putar:", error);
    }
  }

  function persistPlays() {
    try {
      const list = Array.from(playMap.values())
        .sort((a, b) => (b.lastPlayedAt || 0) - (a.lastPlayedAt || 0))
        .slice(0, PLAYS_MAX)
        .map((entry) => {
          const clean = plainTrack(entry);
          if (!clean) return null;
          clean.playCount = Math.max(0, Math.floor(Number(entry.playCount) || 0));
          clean.lastPlayedAt = Math.max(0, Number(entry.lastPlayedAt) || 0);
          return clean;
        })
        .filter(Boolean);
      window.localStorage.setItem(
        PLAYS_KEY,
        JSON.stringify({ version: 1, tracks: list })
      );
    } catch (error) {
      console.warn("[online] gagal menyimpan statistik putar:", error);
    }
  }

  function markPlayed(input) {
    const id = typeof input === "string" ? input : input && input.id;
    if (!id || !isOnlineId(id)) return 0;
    const source =
      (input && typeof input === "object" ? input : null) ||
      tracks.get(id) ||
      likedMap.get(id) ||
      playMap.get(id);
    if (!source) return 0;

    const now = Date.now();
    const previous = playMap.get(id);
    const count =
      Math.max(0, Math.floor(Number(previous && previous.playCount) || 0)) + 1;
    const saved = plainTrack(source);
    if (!saved) return 0;
    saved.playCount = count;
    saved.lastPlayedAt = now;
    playMap.set(id, saved);

    if (playMap.size > PLAYS_MAX) {
      let oldestId = "";
      let oldestAt = Infinity;
      playMap.forEach((entry, key) => {
        const at = Number(entry.lastPlayedAt) || 0;
        if (at < oldestAt) {
          oldestAt = at;
          oldestId = key;
        }
      });
      if (oldestId && oldestId !== id) playMap.delete(oldestId);
    }

    const live = tracks.get(id);
    if (live) {
      live.playCount = count;
      live.lastPlayedAt = now;
    }

    persistPlays();
    emit("playschange", { id, track: live || saved, playCount: count });
    return count;
  }

  function getPlayCount(id) {
    const entry = playMap.get(String(id || ""));
    return entry ? entry.playCount : 0;
  }

  function topTracks(limit) {
    const list = [];
    playMap.forEach((entry, id) => {
      const live = tracks.get(id);
      const track = plainTrack(live || entry);
      if (!track) return;
      track.playCount = Math.max(0, Math.floor(Number(entry.playCount) || 0));
      track.lastPlayedAt = Math.max(0, Number(entry.lastPlayedAt) || 0);
      if (!track.playCount) return;
      list.push(track);
    });
    list.sort((a, b) => {
      const count = b.playCount - a.playCount;
      if (count) return count;
      return (b.lastPlayedAt || 0) - (a.lastPlayedAt || 0);
    });
    return typeof limit === "number" ? list.slice(0, Math.max(0, limit)) : list;
  }

  function topTrackIds(limit) {
    return topTracks(limit).map((track) => track.id);
  }

  function exportData() {
    const likes = likedOrder
      .map((id) => {
        const live = tracks.get(id);
        const clean = plainTrack(live || likedMap.get(id));
        if (!clean) return null;
        clean.liked = true;
        return clean;
      })
      .filter(Boolean);
    const plays = topTracks().map((track) => {
      const clean = plainTrack(track);
      clean.playCount = Math.max(0, Math.floor(Number(track.playCount) || 0));
      clean.lastPlayedAt = Math.max(0, Number(track.lastPlayedAt) || 0);
      return clean;
    });
    return { likes, plays };
  }

  function importData(payload, options) {
    const opts = options || {};
    const mode = opts.mode === "replace" ? "replace" : "merge";
    const likes = Array.isArray(payload && payload.likes) ? payload.likes : [];
    const plays = Array.isArray(payload && payload.plays) ? payload.plays : [];
    const summary = { mode, likes: 0, plays: 0 };

    if (mode === "replace") {
      likedMap.clear();
      likedOrder = [];
      playMap.clear();
    }

    likes.forEach((raw) => {
      const clean = plainTrack(raw);
      if (!clean || !isOnlineId(clean.id)) return;
      clean.liked = true;
      if (!likedMap.has(clean.id)) {
        likedMap.set(clean.id, clean);
        likedOrder.push(clean.id);
        summary.likes += 1;
      }
      if (!tracks.has(clean.id)) tracks.set(clean.id, clean);
    });
    likedOrder = Array.from(new Set(likedOrder)).slice(0, LIKES_MAX);
    if (mode === "replace" || likes.length) persistLikes();

    plays.forEach((raw) => {
      const clean = playSnapshot(raw);
      if (!clean) return;
      const existing = playMap.get(clean.id);
      if (existing) {
        clean.playCount = Math.max(
          Number(existing.playCount) || 0,
          Number(clean.playCount) || 0
        );
        clean.lastPlayedAt = Math.max(
          Number(existing.lastPlayedAt) || 0,
          Number(clean.lastPlayedAt) || 0
        );
      }
      playMap.set(clean.id, clean);
      summary.plays += 1;
    });
    if (plays.length) {
      if (playMap.size > PLAYS_MAX) {
        const ordered = Array.from(playMap.entries()).sort(
          (a, b) => (b[1].lastPlayedAt || 0) - (a[1].lastPlayedAt || 0)
        );
        playMap.clear();
        ordered.slice(0, PLAYS_MAX).forEach((entry) => playMap.set(entry[0], entry[1]));
      }
      playMap.forEach((entry) => rememberTrack(entry));
    }
    if (mode === "replace" || plays.length) persistPlays();

    emit("likeschange", { imported: summary.likes });
    emit("playschange", { imported: summary.plays });
    return summary;
  }

  function rememberResultSet(provider, query, list, meta) {
    const info = meta || {};
    const scope = normalizeScope(info.scope);
    const key = keyFor(provider, query, scope);
    resultSets.set(key, {
      provider: normalizeProvider(provider),
      scope,
      query: cleanQuery(query),
      ids: (list || []).map((track) => track.id),
      continuation: info.continuation || "",
      page: info.page === "video" || info.page === "all" ? info.page : "music",
      degraded: !!info.degraded,
      at: Date.now()
    });
    if (resultSets.size > 40) {
      const first = resultSets.keys().next();
      if (!first.done) resultSets.delete(first.value);
    }
  }

  /* ------------------------------------------------------------------------
     Jaringan
     ------------------------------------------------------------------------ */

  function isLinkInput(value) {
    const text = String(value || "").trim();
    return !!(
      AM.Youtube &&
      AM.Youtube.extractVideoId(text)
    );
  }

  async function fetchYouTube(query, signal, scope) {
    const resolvedScope = normalizeScope(scope);
    if (!AM.Youtube) {
      throw new Error("Modul YouTube belum siap. Muat ulang halaman.");
    }
    // Tautan / ID video → ambil metadata video itu.
    if (isLinkInput(query)) {
      const track = await AM.Youtube.resolve(query, { signal });
      if (!track) {
        throw Object.assign(
          new Error("Video tidak ditemukan, privat, atau embed-nya dinonaktifkan. Coba tautan lain."),
          { youtubeHint: true }
        );
      }
      return {
        tracks: AM.Youtube.sessionTracks(),
        continuation: "",
        page: "video",
        scope: resolvedScope,
        degraded: false
      };
    }
    // Kata kunci → cari lagu dan/atau video di YouTube.
    if (typeof AM.Youtube.searchPage === "function") {
      return AM.Youtube.searchPage(query, "", "", resolvedScope);
    }
    return {
      tracks: await AM.Youtube.search(query, { scope: resolvedScope }),
      continuation: "",
      page: resolvedScope,
      scope: resolvedScope,
      degraded: false
    };
  }

  function applyResultSet(provider, query, list, mode, meta) {
    const info = meta || {};
    const scope = normalizeScope(info.scope || state.scope);
    state.provider = normalizeProvider(provider);
    state.scope = scope;
    state.query = cleanQuery(query);
    state.mode = mode || (state.query ? "search" : "intro");
    state.results = list.slice();
    state.continuation = info.continuation || "";
    state.page = info.page === "video" || info.page === "all" ? info.page : "music";
    state.degraded = !!info.degraded;
    state.hasMore = !!state.continuation;
    state.loadingMore = false;
    prefetchFirstTrack(state.results);
    state.lastUpdated = Date.now();
    state.error = "";
    state.errorKind = "";
    state.status = "ready";
    rememberResultSet(state.provider, state.query, list, Object.assign({}, info, { scope }));
    return snapshot();
  }

  function prefetchFirstTrack(list) {
    if (!AM.Youtube) return;
    const token = ++state.audioPrefetchToken;
    const tracks = (list || [])
      .slice(0, 10)
      .filter((track) => track && track.sourceId);
    let index = 0;

    async function prefetchWorker() {
      while (token === state.audioPrefetchToken && index < tracks.length) {
        const track = tracks[index++];
        try {
          await AM.Youtube.resolveAudio(track.sourceId);
        } catch (error) {
          console.warn("[online] gagal menyiapkan audio:", error);
        }
      }
    }

    prefetchWorker();
    prefetchWorker();
    prefetchWorker();
    prefetchWorker();
  }

  function cachedResult(provider, query, scope) {
    const key = keyFor(provider, query, scope);
    const entry = cache.get(key);
    if (!entry) return null;
    if (Date.now() - entry.at > CACHE_TTL) {
      cache.delete(key);
      return null;
    }
    return entry;
  }

  /* ------------------------------------------------------------------------
     Memuat & mencari
     ------------------------------------------------------------------------ */

  function prepare(provider, query, options) {
    const opts = options || {};
    const nextProvider = normalizeProvider(provider);
    const nextScope = opts.scope ? normalizeScope(opts.scope) : state.scope;
    const nextQuery = cleanQuery(query);
    const key = keyFor(nextProvider, nextQuery, nextScope);

    state.provider = nextProvider;
    state.scope = nextScope;
    state.query = nextQuery;

    if (
      !opts.force &&
      state.resultKey === key &&
      state.status === "loading" &&
      state.pending
    ) {
      return state.pending;
    }

    if (
      !opts.force &&
      state.resultKey === key &&
      state.status === "ready" &&
      state.provider === nextProvider &&
      state.scope === nextScope &&
      state.query === nextQuery
    ) {
      return Promise.resolve(snapshot());
    }

    state.audioPrefetchToken += 1;
    if (state.controller) {
      try {
        state.controller.abort();
      } catch (error) {
        /* Abaikan. */
      }
    }
    state.pending = null;
    state.controller = null;

    if (!nextQuery) {
      state.token += 1;
      state.resultKey = key;
      state.mode = "intro";
      state.status = "ready";
      state.error = "";
      state.errorKind = "";
      state.lastUpdated = Date.now();
      state.results = [];
      state.continuation = "";
      state.hasMore = false;
      state.loadingMore = false;
      rememberResultSet(nextProvider, nextQuery, [], { scope: nextScope });
      const value = snapshot();
      emit("change", value);
      return Promise.resolve(value);
    }

    const cacheable = !isLinkInput(nextQuery);
    const cached = cacheable ? cachedResult(nextProvider, nextQuery, nextScope) : null;
    if (cached) {
      state.token += 1;
      state.resultKey = key;
      const value = applyResultSet(
        nextProvider,
        nextQuery,
        cached.tracks,
        nextQuery ? "search" : "trending",
        Object.assign({}, cached, { scope: nextScope })
      );
      emit("change", value);
      return Promise.resolve(value);
    }

    state.token += 1;
    const token = state.token;
    state.resultKey = key;
    state.mode = "search";
    state.status = "loading";
    state.error = "";
    state.errorKind = "";
    state.results = [];
    state.continuation = "";
    state.hasMore = false;
    state.loadingMore = false;
    state.lastUpdated = 0;
    emit("change", snapshot());

    const controller = new AbortController();
    state.controller = controller;
    let timedOut = false;
    const timer = window.setTimeout(() => {
      timedOut = true;
      try {
        controller.abort();
      } catch (error) {
        /* Abaikan. */
      }
    }, REQUEST_TIMEOUT);

    const promise = (async function run() {
      try {
        const page = await fetchYouTube(nextQuery, controller.signal, nextScope);
        const list = Array.isArray(page) ? page : page.tracks || [];
        const meta = Array.isArray(page)
          ? { continuation: "", page: nextScope, scope: nextScope, degraded: false }
          : {
              continuation: page.continuation || "",
              page:
                page.page === "video" || page.page === "all"
                  ? page.page
                  : "music",
              scope: normalizeScope(page.scope || nextScope),
              degraded: !!page.degraded
            };

        if (token !== state.token) return snapshot();

        state.status = "ready";
        state.error = "";
        state.errorKind = "";
        state.lastUpdated = Date.now();
        state.results = list;
        state.continuation = meta.continuation;
        state.page = meta.page;
        state.scope = meta.scope;
        state.degraded = meta.degraded;
        state.hasMore = !!meta.continuation;
        state.loadingMore = false;
        prefetchFirstTrack(list);
        rememberResultSet(nextProvider, nextQuery, list, meta);
        if (cacheable) {
          cache.set(key, {
            at: Date.now(),
            tracks: list.slice(),
            continuation: meta.continuation,
            page: meta.page,
            scope: meta.scope,
            degraded: meta.degraded
          });
        }

        const value = snapshot();
        emit("change", value);
        return value;
      } catch (error) {
        if (token !== state.token) return snapshot();
        state.status = "error";
        state.results = [];
        state.lastUpdated = 0;
        state.errorKind =
          error && (error.youtubeHint ? "hint" : error.youtubeNetwork ? "network" : "generic");
        state.error = friendlyError(nextProvider, error, timedOut);
        console.warn("[online] gagal memuat " + nextProvider + ":", error);
        const value = snapshot();
        emit("change", value);
        return value;
      } finally {
        window.clearTimeout(timer);
        if (token === state.token) {
          state.pending = null;
          state.controller = null;
        }
      }
    })();

    state.pending = promise;
    return promise;
  }

  function friendlyError(provider, error, timedOut) {
    if (error && (error.youtubeHint || error.youtubeNetwork)) {
      return error.message;
    }
    if (timedOut) {
      return "Permintaan memakan waktu terlalu lama. Periksa koneksi internet lalu coba lagi.";
    }
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      return "Kamu sedang offline. Sambungkan internet untuk memutar musik online.";
    }
    if (error && error.name === "AbortError") {
      return "Permintaan dibatalkan.";
    }
    return (
      "Tidak dapat terhubung ke " +
      providerLabel(provider) +
      ". Periksa koneksi internet atau coba lagi beberapa saat lagi."
    );
  }

  function retry() {
    return prepare(state.provider, state.query, { force: true, scope: state.scope });
  }

  function setScope(scope) {
    const nextScope = normalizeScope(scope);
    state.scope = nextScope;
    if (state.query && !isLinkInput(state.query)) {
      return prepare(state.provider, state.query, { scope: nextScope });
    }
    const value = snapshot();
    emit("change", value);
    return Promise.resolve(value);
  }

  // Ambil halaman berikutnya dari YouTube tanpa mengganti hasil yang sudah ada.
  function loadMore() {
    if (!state.hasMore || state.loadingMore || !state.continuation) {
      return Promise.resolve(snapshot());
    }
    if (state.status !== "ready" || !AM.Youtube || typeof AM.Youtube.searchPage !== "function") {
      return Promise.resolve(snapshot());
    }

    const token = state.token;
    const query = state.query;
    const cursor = state.continuation;
    const page = state.page;
    const scope = state.scope;
    const cacheable = !isLinkInput(query);
    const key = keyFor(state.provider, query, scope);

    state.loadingMore = true;
    emit("change", snapshot());

    let timedOut = false;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      timedOut = true;
      try {
        controller.abort();
      } catch (error) {
        /* Abaikan. */
      }
    }, REQUEST_TIMEOUT);

    return AM.Youtube.searchPage(query, cursor, page, scope)
      .then((result) => {
        if (token !== state.token) return snapshot();
        const list = result && Array.isArray(result.tracks) ? result.tracks : [];
        const seen = new Set(state.results.map((track) => track.id));
        const added = list.filter((track) => {
          if (!track || seen.has(track.id)) return false;
          seen.add(track.id);
          return true;
        });

        state.results = state.results.concat(added);
        state.continuation = result.continuation || "";
        state.page =
          result.page === "video" || result.page === "all"
            ? result.page
            : state.page;
        state.hasMore = !!state.continuation;
        state.loadingMore = false;
        state.lastUpdated = Date.now();
        rememberResultSet(state.provider, query, state.results, {
          continuation: state.continuation,
          page: state.page,
          scope,
          degraded: state.degraded
        });
        if (cacheable) {
          cache.set(key, {
            at: Date.now(),
            tracks: state.results.slice(),
            continuation: state.continuation,
            page: state.page,
            scope,
            degraded: state.degraded
          });
        }

        const value = snapshot();
        emit("change", value);
        return value;
      })
      .catch((error) => {
        if (token !== state.token) return snapshot();
        state.loadingMore = false;
        console.warn(
          "[online] gagal memuat halaman berikutnya:",
          timedOut ? "timeout" : error
        );
        const value = snapshot();
        emit("change", value);
        return value;
      })
      .finally(() => {
        window.clearTimeout(timer);
      });
  }

  /* ------------------------------------------------------------------------
     Akses data
     ------------------------------------------------------------------------ */

  function snapshot() {
    return {
      provider: state.provider,
      scope: state.scope,
      query: state.query,
      mode: state.mode,
      status: state.status,
      error: state.error,
      errorKind: state.errorKind || "",
      results: state.results.slice(),
      total: state.results.length,
      hasMore: !!state.hasMore,
      loadingMore: !!state.loadingMore,
      degraded: !!state.degraded,
      lastUpdated: state.lastUpdated
    };
  }

  function remember(track) {
    rememberTrack(track);
  }

  function getTrack(id) {
    if (!id) return null;
    return tracks.get(String(id)) || null;
  }

  function forget(id) {
    if (!id) return false;
    return tracks.delete(String(id));
  }

  function isOnlineId(id) {
    // Satu sumber kebenaran untuk prefiks provider ada di contracts.js.
    // Fallback regex menjaga modul tetap bisa diuji/berjalan sendiri.
    if (AM.Contracts && typeof AM.Contracts.isOnlineId === "function") {
      return AM.Contracts.isOnlineId(id);
    }
    return /^youtube:|^itunes:|^audius:/.test(String(id || ""));
  }

  function getStreamURL(track) {
    if (!track || !track.online) {
      return Promise.reject(new Error("Bukan lagu online."));
    }
    if (!track.streamUrl) {
      return Promise.reject(new Error("Tautan streaming tidak tersedia."));
    }
    return Promise.resolve(track.streamUrl);
  }

  function idsForQueue(queue) {
    const provider = normalizeProvider(queue && queue.provider);
    const query = cleanQuery(queue && queue.query);
    const scope = queue && queue.scope ? normalizeScope(queue.scope) : state.scope;
    const set =
      resultSets.get(keyFor(provider, query, scope)) ||
      resultSets.get(keyFor(provider, query, "all"));
    if (set) return set.ids.slice();
    if (state.provider === provider && state.query === query) {
      return state.results.map((track) => track.id);
    }
    return [];
  }

  loadLikes();
  loadPlays();

  AM.Online = {
    prepare,
    retry,
    setScope,
    loadMore,
    snapshot,
    getSnapshot: snapshot,
    getTrack,
    forget,
    isOnlineId,
    getStreamURL,
    idsForQueue,
    providerLabel,
    remember,
    on,
    toggleLike,
    isLiked,
    likedTracks,
    likedTrackIds,
    likesCount: () => likedOrder.length,
    markPlayed,
    getPlayCount,
    topTracks,
    topTrackIds,
    exportData,
    importData
  };
})(window.AM = window.AM || {});
