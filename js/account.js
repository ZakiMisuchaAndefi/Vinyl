// SPDX-License-Identifier: GPL-3.0-or-later
/* ==========================================================================
   account.js — klien impor playlist eksternal & akun YouTube opsional.

   Token OAuth disimpan di kunci localStorage terpisah (`vinyl.youtubeAccount.v1`)
   dan tidak pernah dimasukkan ke ekspor cadangan perpustakaan atau jembatan modul.
   ========================================================================== */

(function (AM) {
  "use strict";

  const STORAGE_KEY = "vinyl.youtubeAccount.v1";
  const PLAYLISTS_KEY = "vinyl.youtubePlaylists.v1";
  const PLAYLIST_MAP_KEY = "vinyl.youtubePlaylistMap.v1";
  const SELECTED_KEY = "vinyl.youtubeSelectedPlaylists.v1";
  const listeners = new Map();

  let session = loadSession();
  let cachedPlaylists = loadCachedPlaylists();
  let playlistMap = loadPlaylistMap();
  let selectedPlaylistIds = loadSelectedPlaylistIds();
  let availabilityPromise = null;
  let syncPromise = null;
  let availability = {
    checked: false,
    configured: false,
    webConfigured: false,
    deviceConfigured: false,
    scope: ""
  };

  function emit(event, detail) {
    const set = listeners.get(event);
    if (!set) return;
    set.forEach(function (fn) {
      try {
        fn(detail);
      } catch (error) {
        console.error("[account] listener error:", error);
      }
    });
  }

  function on(event, fn) {
    if (!listeners.has(event)) listeners.set(event, new Set());
    listeners.get(event).add(fn);
    return function () {
      off(event, fn);
    };
  }

  function off(event, fn) {
    const set = listeners.get(event);
    if (set) set.delete(fn);
  }

  function safeAvatarUrl(value) {
    const text = typeof value === "string" ? value.trim() : "";
    return /^https:\/\//i.test(text) && text.length <= 2048 ? text : "";
  }

  function randomState() {
    if (window.crypto && typeof window.crypto.getRandomValues === "function") {
      const bytes = new Uint8Array(18);
      window.crypto.getRandomValues(bytes);
      return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    }
    return String(Date.now()) + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
  }

  function loadSession() {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return null;
      const accessToken = typeof parsed.accessToken === "string" ? parsed.accessToken.trim() : "";
      const refreshToken = typeof parsed.refreshToken === "string" ? parsed.refreshToken.trim() : "";
      if (!accessToken && !refreshToken) return null;
      return {
        accessToken,
        refreshToken,
        expiresAt: Number(parsed.expiresAt) || 0,
        accountName: String(parsed.accountName || ""),
        accountAvatar: safeAvatarUrl(parsed.accountAvatar),
        authMode: parsed.authMode === "web" ? "web" : "device",
        scope: String(parsed.scope || ""),
        connectedAt: Number(parsed.connectedAt) || Date.now()
      };
    } catch (error) {
      return null;
    }
  }

  function loadCachedPlaylists() {
    try {
      const raw = window.localStorage.getItem(PLAYLISTS_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch (error) {
      return [];
    }
  }

  function saveCachedPlaylists(list) {
    cachedPlaylists = Array.isArray(list) ? list : [];
    try {
      if (cachedPlaylists.length) {
        window.localStorage.setItem(PLAYLISTS_KEY, JSON.stringify(cachedPlaylists));
      } else {
        window.localStorage.removeItem(PLAYLISTS_KEY);
      }
    } catch (error) {
      /* abaikan bila kuota penuh */
    }
    emit("playlists", cachedPlaylists.slice());
  }

  function loadPlaylistMap() {
    try {
      const raw = window.localStorage.getItem(PLAYLIST_MAP_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch (error) {
      return {};
    }
  }

  function savePlaylistMap(next) {
    playlistMap = next && typeof next === "object" ? next : {};
    try {
      if (Object.keys(playlistMap).length) {
        window.localStorage.setItem(PLAYLIST_MAP_KEY, JSON.stringify(playlistMap));
      } else {
        window.localStorage.removeItem(PLAYLIST_MAP_KEY);
      }
    } catch (error) {
      /* abaikan */
    }
  }

  function loadSelectedPlaylistIds() {
    try {
      const raw = window.localStorage.getItem(SELECTED_KEY);
      if (raw == null) return null;
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return null;
      return Array.from(new Set(parsed.map((id) => String(id || "").trim()).filter(Boolean)));
    } catch (error) {
      return null;
    }
  }

  function saveSelectedPlaylistIds(ids) {
    selectedPlaylistIds = Array.isArray(ids)
      ? Array.from(new Set(ids.map((id) => String(id || "").trim()).filter(Boolean)))
      : null;
    try {
      if (Array.isArray(selectedPlaylistIds)) {
        window.localStorage.setItem(SELECTED_KEY, JSON.stringify(selectedPlaylistIds));
      } else {
        window.localStorage.removeItem(SELECTED_KEY);
      }
    } catch (error) {
      /* abaikan */
    }
    emit("playlists", getVisiblePlaylists());
  }

  function hasPlaylistSelection() {
    return Array.isArray(selectedPlaylistIds);
  }

  function getSelectedPlaylistIds() {
    return Array.isArray(selectedPlaylistIds) ? selectedPlaylistIds.slice() : null;
  }

  function getVisiblePlaylists() {
    if (!Array.isArray(selectedPlaylistIds)) return [];
    const allowed = new Set(selectedPlaylistIds);
    return cachedPlaylists.filter((item) => item && allowed.has(item.id));
  }

  function getLinkedLocalPlaylistId(ytPlaylistId) {
    return (ytPlaylistId && playlistMap[String(ytPlaylistId)]) || "";
  }

  async function removeAccountPlaylist(ytPlaylistId, options) {
    const opts = options || {};
    const id = String(ytPlaylistId || "").trim();
    if (!id) return false;
    const base = Array.isArray(selectedPlaylistIds)
      ? selectedPlaylistIds
      : cachedPlaylists.map((item) => item.id);
    const next = base.filter((itemId) => itemId !== id);
    const localId = playlistMap[id];
    if (localId) {
      const nextMap = Object.assign({}, playlistMap);
      delete nextMap[id];
      savePlaylistMap(nextMap);
      if (opts.deleteLocal && AM.Library && typeof AM.Library.deletePlaylist === "function") {
        await AM.Library.deletePlaylist(localId).catch(() => null);
      }
    }
    saveSelectedPlaylistIds(next);
    return true;
  }

  function persistSession(next) {
    session = next || null;
    try {
      if (session) {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
      } else {
        window.localStorage.removeItem(STORAGE_KEY);
      }
    } catch (error) {
      console.warn("[account] gagal menyimpan sesi akun:", error);
    }
    if (!session) {
      saveCachedPlaylists([]);
      savePlaylistMap({});
      saveSelectedPlaylistIds(null);
    }
    emit("change", getStatus());
  }

  function getStatus() {
    return {
      configured: availability.configured,
      webConfigured: availability.webConfigured,
      deviceConfigured: availability.deviceConfigured,
      checked: availability.checked,
      connected: Boolean(session && (session.accessToken || session.refreshToken)),
      accountName: session ? session.accountName || "Akun YouTube" : "",
      accountAvatar: session ? safeAvatarUrl(session.accountAvatar) : "",
      authMode: session ? session.authMode : "",
      connectedAt: session ? session.connectedAt : 0,
      scope: (session && session.scope) || availability.scope || ""
    };
  }

  function getCachedPlaylists() {
    return cachedPlaylists.slice();
  }

  async function apiJson(url, options) {
    const opts = options || {};
    const response = await fetch(url, {
      method: opts.method || "POST",
      headers: Object.assign(
        opts.body ? { "Content-Type": "application/json" } : {},
        opts.headers || {}
      ),
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      signal: opts.signal
    });
    let data = null;
    try {
      data = await response.json();
    } catch (error) {
      data = null;
    }
    if (!response.ok) {
      const err = new Error(
        (data && data.error) || "Permintaan gagal (HTTP " + response.status + ")."
      );
      err.status = response.status;
      err.expired = Boolean(data && data.expired);
      throw err;
    }
    return data || {};
  }

  async function checkAvailability(force) {
    if (!force && availability.checked) return availability;
    if (!force && availabilityPromise) return availabilityPromise;
    availabilityPromise = apiJson("/api/account", { method: "GET" })
      .then(function (data) {
        const webConfigured = Boolean(data && data.webConfigured);
        const deviceConfigured = Boolean(data && data.deviceConfigured);
        availability = {
          checked: true,
          configured: Boolean((data && data.configured) || webConfigured || deviceConfigured),
          webConfigured,
          deviceConfigured,
          scope: String((data && data.scope) || "")
        };
        emit("change", getStatus());
        return availability;
      })
      .catch(function () {
        availability = {
          checked: true,
          configured: false,
          webConfigured: false,
          deviceConfigured: false,
          scope: ""
        };
        emit("change", getStatus());
        return availability;
      })
      .finally(function () {
        availabilityPromise = null;
      });
    return availabilityPromise;
  }

  /* ------------------------------------------------------------------------
     Login 1-klik Popup Google (Web OAuth)
     ------------------------------------------------------------------------ */

  async function connectDesktop() {
    const state = randomState();
    const reg = await apiJson("/api/account-callback", {
      body: { action: "register", state }
    });
    const base = String((reg && reg.remoteLoginBase) || "https://vinyl.my.id/api/account").replace(/\?.*$/, "");
    const port = window.location.port || "41730";
    const loginUrl =
      base +
      "?mode=login&desktop=1&port=" +
      encodeURIComponent(port) +
      "&state=" +
      encodeURIComponent(state);
    window.open(loginUrl, "_blank", "noopener,noreferrer");

    const deadline = Date.now() + 3 * 60 * 1000;
    while (Date.now() < deadline) {
      await new Promise((resolve) => window.setTimeout(resolve, 1000));
      let data;
      try {
        data = await apiJson("/api/account-callback?state=" + encodeURIComponent(state), {
          method: "GET"
        });
      } catch (error) {
        if (error && error.status === 404) {
          throw new Error("Sesi login kedaluwarsa. Coba lagi.");
        }
        continue;
      }
      if (!data || data.status === "pending") continue;
      if (data.status === "connected" && data.accessToken) {
        const expiresIn = Math.max(60, Number(data.expiresIn) || 3600);
        persistSession({
          accessToken: String(data.accessToken),
          refreshToken: String(data.refreshToken || ""),
          expiresAt: Date.now() + expiresIn * 1000,
          accountName: String(data.accountName || ""),
          accountAvatar: safeAvatarUrl(data.accountAvatar),
          authMode: "web",
          scope: String(data.scope || ""),
          connectedAt: Date.now()
        });
        return {
          status: "connected",
          accountName: session.accountName,
          accountAvatar: session.accountAvatar
        };
      }
      if (data.status === "denied") {
        throw new Error("Login akun YouTube dibatalkan.");
      }
      throw new Error(data.error || "Gagal menghubungkan akun YouTube.");
    }
    throw new Error("Waktu login habis. Silakan coba lagi.");
  }

  function connectPopup() {
    if (window.vinylDesktop || /^(?:127\.0\.0\.1|localhost)$/i.test(window.location.hostname)) {
      return connectDesktop();
    }
    return new Promise(function (resolve, reject) {
      const state = randomState();
      const url = "/api/account?mode=login&state=" + encodeURIComponent(state);
      const width = 500;
      const height = 660;
      const left = Math.max(0, Math.round((window.screen.width - width) / 2));
      const top = Math.max(0, Math.round((window.screen.height - height) / 2));
      const popup = window.open(
        url,
        "vinylYouTubeAuth",
        "width=" + width + ",height=" + height + ",left=" + left + ",top=" + top + ",popup=yes"
      );
      if (!popup) {
        reject(new Error("Popup login diblokir browser. Izinkan popup untuk Vinyl lalu coba lagi."));
        return;
      }

      let finished = false;
      let closedWatcher = 0;

      function cleanup() {
        window.removeEventListener("message", onMessage);
        window.clearInterval(closedWatcher);
      }

      function onMessage(event) {
        if (event.origin !== window.location.origin) return;
        const data = event.data;
        if (!data || data.type !== "vinyl:youtube-auth") return;
        if (data.state && data.state !== state) return;
        finished = true;
        cleanup();
        try {
          popup.close();
        } catch (error) {
          /* abaikan */
        }
        if (data.status === "connected" && data.accessToken) {
          const expiresIn = Math.max(60, Number(data.expiresIn) || 3600);
          persistSession({
            accessToken: String(data.accessToken),
            refreshToken: String(data.refreshToken || ""),
            expiresAt: Date.now() + expiresIn * 1000,
            accountName: String(data.accountName || ""),
            accountAvatar: safeAvatarUrl(data.accountAvatar),
            authMode: "web",
            scope: String(data.scope || ""),
            connectedAt: Date.now()
          });
          resolve({
            status: "connected",
            accountName: session.accountName,
            accountAvatar: session.accountAvatar
          });
          return;
        }
        if (data.status === "denied") {
          reject(new Error("Login akun YouTube dibatalkan."));
          return;
        }
        reject(new Error(data.error || "Gagal menghubungkan akun YouTube."));
      }

      window.addEventListener("message", onMessage);
      closedWatcher = window.setInterval(function () {
        if (finished) return;
        if (popup.closed) {
          finished = true;
          cleanup();
          reject(new Error("Jendela login ditutup sebelum selesai."));
        }
      }, 400);
    });
  }

  /* ------------------------------------------------------------------------
     Login Device Flow (cadangan / desktop)
     ------------------------------------------------------------------------ */

  async function startConnect() {
    return apiJson("/api/account", { body: { action: "start" } });
  }

  async function pollConnect(deviceCode) {
    const result = await apiJson("/api/account", {
      body: { action: "poll", deviceCode: String(deviceCode || "") }
    });
    if (result && result.status === "connected" && result.accessToken) {
      const expiresIn = Math.max(60, Number(result.expiresIn) || 3600);
      persistSession({
        accessToken: String(result.accessToken),
        refreshToken: String(result.refreshToken || ""),
        expiresAt: Date.now() + expiresIn * 1000,
        accountName: String(result.accountName || ""),
        accountAvatar: safeAvatarUrl(result.accountAvatar),
        authMode: "device",
        scope: String(result.scope || ""),
        connectedAt: Date.now()
      });
      return {
        status: "connected",
        accountName: session.accountName,
        accountAvatar: session.accountAvatar
      };
    }
    return result;
  }

  async function refreshSession() {
    if (!session || !session.refreshToken) {
      persistSession(null);
      const err = new Error("Sesi akun YouTube berakhir. Hubungkan ulang akun.");
      err.status = 401;
      err.expired = true;
      throw err;
    }
    try {
      const result = await apiJson("/api/account", {
        body: {
          action: "refresh",
          refreshToken: session.refreshToken,
          authMode: session.authMode || "device"
        }
      });
      const expiresIn = Math.max(60, Number(result.expiresIn) || 3600);
      persistSession({
        accessToken: String(result.accessToken || ""),
        refreshToken: String(result.refreshToken || session.refreshToken),
        expiresAt: Date.now() + expiresIn * 1000,
        accountName: session.accountName,
        accountAvatar: session.accountAvatar || "",
        authMode: session.authMode || "device",
        scope: String(result.scope || session.scope || ""),
        connectedAt: session.connectedAt || Date.now()
      });
      return session.accessToken;
    } catch (error) {
      if (error && (error.status === 401 || error.expired)) {
        persistSession(null);
      }
      throw error;
    }
  }

  async function ensureAccessToken() {
    if (!session) {
      const err = new Error("Akun YouTube belum terhubung.");
      err.status = 401;
      throw err;
    }
    if (session.accessToken && session.expiresAt > Date.now() + 60 * 1000) {
      return session.accessToken;
    }
    if (session.refreshToken) {
      return refreshSession();
    }
    if (session.accessToken) return session.accessToken;
    persistSession(null);
    const err = new Error("Sesi akun YouTube berakhir. Hubungkan ulang akun.");
    err.status = 401;
    err.expired = true;
    throw err;
  }

  async function authedAction(action, payload) {
    let token = await ensureAccessToken();
    try {
      return await apiJson("/api/account", {
        body: Object.assign({}, payload || {}, { action, accessToken: token })
      });
    } catch (error) {
      if (error && (error.status === 401 || error.expired) && session && session.refreshToken) {
        token = await refreshSession();
        return apiJson("/api/account", {
          body: Object.assign({}, payload || {}, { action, accessToken: token })
        });
      }
      if (error && (error.status === 401 || error.expired)) {
        persistSession(null);
      }
      throw error;
    }
  }

  async function listPlaylists(pageToken) {
    const result = await authedAction("playlists", {
      pageToken: pageToken ? String(pageToken) : ""
    });
    if (session && result && result.account) {
      const nextName = result.account.name ? String(result.account.name) : session.accountName;
      const nextAvatar = result.account.avatar ? safeAvatarUrl(result.account.avatar) : session.accountAvatar;
      if (nextName !== session.accountName || nextAvatar !== session.accountAvatar) {
        persistSession(
          Object.assign({}, session, { accountName: nextName, accountAvatar: nextAvatar })
        );
      }
    }
    return result;
  }

  async function syncPlaylists() {
    if (!session) return [];
    if (syncPromise) return syncPromise;
    syncPromise = listPlaylists()
      .then(function (data) {
        const list = Array.isArray(data && data.playlists) ? data.playlists : [];
        saveCachedPlaylists(list);
        return list;
      })
      .finally(function () {
        syncPromise = null;
      });
    return syncPromise;
  }

  async function fetchAccountPlaylist(playlistId) {
    return authedAction("playlist", { id: String(playlistId || "") });
  }

  function findLocalPlaylistForYouTube(ytPlaylistId) {
    const L = AM.Library;
    if (!L || !ytPlaylistId) return null;
    const id = String(ytPlaylistId).trim();
    const mappedId = playlistMap[id];
    if (mappedId) {
      const found = L.getPlaylist(mappedId);
      if (found) return found;
    }
    const list = (L.state && L.state.playlists) || [];
    for (let i = 0; i < list.length; i += 1) {
      const item = list[i];
      if (item && item.source === "youtube" && item.externalId === id) {
        return item;
      }
    }
    return null;
  }

  function unlinkLocalPlaylist(localPlaylistId) {
    if (!localPlaylistId) return;
    const target = String(localPlaylistId);
    const L = AM.Library;
    const pl = L && typeof L.getPlaylist === "function" ? L.getPlaylist(target) : null;
    const removedYtIds = new Set();
    if (pl && pl.source === "youtube" && pl.externalId) {
      removedYtIds.add(pl.externalId);
    }
    const nextMap = Object.assign({}, playlistMap);
    let mapChanged = false;
    Object.keys(nextMap).forEach(function (ytId) {
      if (nextMap[ytId] === target) {
        removedYtIds.add(ytId);
        delete nextMap[ytId];
        mapChanged = true;
      }
    });
    if (mapChanged) savePlaylistMap(nextMap);
    if (removedYtIds.size && Array.isArray(selectedPlaylistIds)) {
      saveSelectedPlaylistIds(
        selectedPlaylistIds.filter(function (id) {
          return !removedYtIds.has(id);
        })
      );
    }
  }

  async function applyPlaylistSelection(ids, onProgress) {
    const L = AM.Library;
    if (!L) throw new Error("Perpustakaan belum siap.");
    const nextIds = Array.from(
      new Set((Array.isArray(ids) ? ids : []).map((v) => String(v || "").trim()).filter(Boolean))
    );
    const nextSet = new Set(nextIds);
    const accountIds = new Set(cachedPlaylists.map((item) => item.id));

    // Hapus playlist akun YouTube yang dilepas centangnya.
    const toRemoveYt = new Set();
    Object.keys(playlistMap).forEach(function (ytId) {
      if (!nextSet.has(ytId)) toRemoveYt.add(ytId);
    });
    ((L.state && L.state.playlists) || []).forEach(function (pl) {
      if (pl && pl.source === "youtube" && pl.externalId && accountIds.has(pl.externalId) && !nextSet.has(pl.externalId)) {
        toRemoveYt.add(pl.externalId);
      }
    });
    for (const ytId of toRemoveYt) {
      const existing = findLocalPlaylistForYouTube(ytId);
      if (existing) {
        // eslint-disable-next-line no-await-in-loop
        await L.deletePlaylist(existing.id).catch(() => null);
      }
      if (playlistMap[ytId]) {
        const nextMap = Object.assign({}, playlistMap);
        delete nextMap[ytId];
        savePlaylistMap(nextMap);
      }
    }

    saveSelectedPlaylistIds(nextIds);

    // Impor langsung playlist baru yang dicentang supaya langsung siap di PLAYLIST tanpa jeda saat diklik.
    const missing = nextIds.filter(function (ytId) {
      const existing = findLocalPlaylistForYouTube(ytId);
      return !existing || L.playlistTracks(existing).length === 0;
    });

    let importedCount = 0;
    let failedCount = 0;
    for (let index = 0; index < missing.length; index += 1) {
      const ytId = missing[index];
      const meta = cachedPlaylists.find((item) => item.id === ytId);
      if (typeof onProgress === "function") {
        onProgress({
          current: index + 1,
          total: missing.length,
          title: (meta && meta.title) || "Playlist YouTube"
        });
      }
      try {
        // eslint-disable-next-line no-await-in-loop
        await openAccountPlaylist(ytId);
        importedCount += 1;
      } catch (error) {
        failedCount += 1;
        console.warn("[account] gagal mengimpor playlist YouTube:", ytId, error);
      }
    }

    return {
      selected: nextIds.length,
      imported: importedCount,
      removed: toRemoveYt.size,
      failed: failedCount
    };
  }

  async function refreshImportedPlaylist(localPlaylistId) {
    const L = AM.Library;
    if (!L) throw new Error("Perpustakaan belum siap.");
    const playlist = L.getPlaylist(localPlaylistId);
    if (!playlist) throw new Error("Playlist tidak ditemukan.");

    let ytId = playlist.source === "youtube" ? playlist.externalId : "";
    if (!ytId) {
      Object.keys(playlistMap).forEach(function (key) {
        if (playlistMap[key] === playlist.id) ytId = key;
      });
    }

    let payload = null;
    if (ytId && session && (session.accessToken || session.refreshToken)) {
      payload = await fetchAccountPlaylist(ytId);
    } else if (playlist.externalUrl || playlist.externalId) {
      payload = await fetchExternalPlaylist(playlist.externalUrl || playlist.externalId);
    } else {
      throw new Error("Playlist ini tidak memiliki tautan sumber untuk disegarkan.");
    }

    return saveImportedPlaylist(payload, {
      playlistId: playlist.id,
      name: playlist.name,
      replaceTracks: true
    });
  }

  async function openAccountPlaylist(ytPlaylistId, options) {
    const opts = options || {};
    const L = AM.Library;
    if (!L) throw new Error("Perpustakaan belum siap.");
    const id = String(ytPlaylistId || "").trim();
    if (!id) throw new Error("ID playlist YouTube tidak valid.");

    const existingLocal = findLocalPlaylistForYouTube(id);
    if (existingLocal && !opts.refresh && L.playlistTracks(existingLocal).length > 0) {
      if (playlistMap[id] !== existingLocal.id) {
        const nextMap = Object.assign({}, playlistMap);
        nextMap[id] = existingLocal.id;
        savePlaylistMap(nextMap);
      }
      if (!existingLocal.cover && typeof L.updatePlaylist === "function") {
        const cachedMeta = cachedPlaylists.find((item) => item && item.id === id);
        if (cachedMeta && cachedMeta.cover) {
          L.updatePlaylist(existingLocal.id, { cover: cachedMeta.cover }).catch(() => null);
        }
      }
      return { playlist: existingLocal, fromCache: true };
    }

    const payload = await fetchAccountPlaylist(id);
    const saved = await saveImportedPlaylist(payload, {
      playlistId: existingLocal ? existingLocal.id : "",
      replaceTracks: Boolean(existingLocal)
    });
    if (saved.playlist && saved.playlist.id) {
      const nextMap = Object.assign({}, playlistMap);
      nextMap[id] = saved.playlist.id;
      savePlaylistMap(nextMap);
    }
    return {
      playlist: saved.playlist,
      imported: saved.imported,
      fromCache: false
    };
  }

  function disconnect() {
    persistSession(null);
  }

  /* ------------------------------------------------------------------------
     Impor playlist eksternal (YouTube, Spotify, Apple Music)
     ------------------------------------------------------------------------ */

  async function fetchExternalPlaylist(input, options) {
    const opts = options || {};
    return apiJson("/api/playlist", {
      body: { url: String(input || "").trim() },
      signal: opts.signal
    });
  }

  function sourceLabel(source) {
    if (source === "spotify") return "Spotify";
    if (source === "apple") return "Apple Music";
    return "YouTube";
  }

  async function saveImportedPlaylist(payload, options) {
    const opts = options || {};
    const L = AM.Library;
    if (!L) throw new Error("Perpustakaan belum siap.");
    const rawTracks = Array.isArray(payload && payload.tracks) ? payload.tracks : [];
    const origin = sourceLabel(payload && payload.source);
    const trackIds = [];
    const seen = new Set();

    rawTracks.forEach(function (item) {
      const videoId = String((item && item.videoId) || "").trim();
      if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) return;
      const id = "youtube:" + videoId;
      if (seen.has(id)) return;
      seen.add(id);
      const saved = L.rememberOnlineTrack({
        id,
        online: true,
        provider: "youtube",
        providerLabel: "YouTube",
        sourceId: videoId,
        title: String(item.title || "Lagu YouTube").trim(),
        artist: String(item.artist || "Artis tidak dikenal").trim(),
        album: String(item.album || payload.title || origin).trim(),
        duration: Math.max(0, Math.round(Number(item.duration) || 0)),
        art:
          (typeof item.art === "string" && /^https?:\/\//i.test(item.art) && item.art) ||
          "https://i.ytimg.com/vi/" + videoId + "/hqdefault.jpg",
        externalUrl: item.url || "https://www.youtube.com/watch?v=" + videoId
      });
      if (saved) trackIds.push(saved.id);
    });

    if (!trackIds.length) {
      throw new Error("Tidak ada lagu dari playlist tersebut yang berhasil dicocokkan ke YouTube.");
    }

    const meta = {
      source: String((payload && payload.source) || "youtube"),
      externalId: String((payload && payload.id) || ""),
      externalUrl: String((payload && payload.url) || ""),
      cover: String((payload && payload.cover) || "")
    };

    if (opts.playlistId && L.getPlaylist(opts.playlistId)) {
      if (opts.replaceTracks && typeof L.updatePlaylist === "function") {
        const current = L.getPlaylist(opts.playlistId);
        await L.updatePlaylist(opts.playlistId, {
          name: String(opts.name || (payload && payload.title) || current.name).trim().slice(0, 120),
          source: meta.source,
          externalId: meta.externalId,
          externalUrl: meta.externalUrl,
          cover: meta.cover || (current && current.cover) || "",
          trackIds
        });
        return {
          playlist: L.getPlaylist(opts.playlistId),
          added: trackIds.length,
          total: rawTracks.length,
          imported: trackIds.length,
          failed: Math.max(0, rawTracks.length - trackIds.length)
        };
      }
      const added = await L.addToPlaylist(opts.playlistId, trackIds);
      return {
        playlist: L.getPlaylist(opts.playlistId),
        added,
        total: rawTracks.length,
        imported: trackIds.length,
        failed: Math.max(0, rawTracks.length - trackIds.length)
      };
    }

    const name =
      String(opts.name || (payload && payload.title) || "Playlist " + origin)
        .trim()
        .slice(0, 120) || "Playlist " + origin;
    const description = String(
      opts.description != null
        ? opts.description
        : (payload && payload.description) ||
            "Diimpor dari " + origin + (payload && payload.owner ? " · " + payload.owner : "")
    )
      .trim()
      .slice(0, 300);

    const playlist = L.createPlaylist(name, trackIds, description, meta);
    return {
      playlist,
      added: trackIds.length,
      total: rawTracks.length,
      imported: trackIds.length,
      failed: Math.max(0, rawTracks.length - trackIds.length)
    };
  }

  AM.Account = {
    on,
    off,
    getStatus,
    getCachedPlaylists,
    getVisiblePlaylists,
    hasPlaylistSelection,
    getSelectedPlaylistIds,
    setSelectedPlaylistIds: saveSelectedPlaylistIds,
    getLinkedLocalPlaylistId,
    findLocalPlaylistForYouTube,
    unlinkLocalPlaylist,
    applyPlaylistSelection,
    refreshImportedPlaylist,
    removeAccountPlaylist,
    checkAvailability,
    connectPopup,
    startConnect,
    pollConnect,
    listPlaylists,
    syncPlaylists,
    fetchAccountPlaylist,
    openAccountPlaylist,
    disconnect,
    fetchExternalPlaylist,
    saveImportedPlaylist,
    sourceLabel
  };
})(window.AM = window.AM || {});
