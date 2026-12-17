// SPDX-License-Identifier: GPL-3.0-or-later
/* ==========================================================================
   account.js — klien impor playlist eksternal & akun YouTube opsional.

   Token OAuth disimpan di kunci localStorage terpisah (`vinyl.youtubeAccount.v1`)
   dan tidak pernah dimasukkan ke ekspor cadangan perpustakaan atau jembatan modul.
   ========================================================================== */

(function (AM) {
  "use strict";

  const STORAGE_KEY = "vinyl.youtubeAccount.v1";
  const listeners = new Map();

  let session = loadSession();
  let availabilityPromise = null;
  let availability = { checked: false, configured: false, scope: "" };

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
        scope: String(parsed.scope || ""),
        connectedAt: Number(parsed.connectedAt) || Date.now()
      };
    } catch (error) {
      return null;
    }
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
    emit("change", getStatus());
  }

  function getStatus() {
    return {
      configured: availability.configured,
      checked: availability.checked,
      connected: Boolean(session && (session.accessToken || session.refreshToken)),
      accountName: session ? session.accountName || "Akun YouTube" : "",
      accountAvatar: session ? safeAvatarUrl(session.accountAvatar) : "",
      connectedAt: session ? session.connectedAt : 0,
      scope: (session && session.scope) || availability.scope || ""
    };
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
        availability = {
          checked: true,
          configured: Boolean(data && data.configured),
          scope: String((data && data.scope) || "")
        };
        emit("change", getStatus());
        return availability;
      })
      .catch(function () {
        availability = { checked: true, configured: false, scope: "" };
        emit("change", getStatus());
        return availability;
      })
      .finally(function () {
        availabilityPromise = null;
      });
    return availabilityPromise;
  }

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
        body: { action: "refresh", refreshToken: session.refreshToken }
      });
      const expiresIn = Math.max(60, Number(result.expiresIn) || 3600);
      persistSession({
        accessToken: String(result.accessToken || ""),
        refreshToken: String(result.refreshToken || session.refreshToken),
        expiresAt: Date.now() + expiresIn * 1000,
        accountName: session.accountName,
        accountAvatar: session.accountAvatar || "",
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

  async function fetchAccountPlaylist(playlistId) {
    return authedAction("playlist", { id: String(playlistId || "") });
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

    if (opts.playlistId && L.getPlaylist(opts.playlistId)) {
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

    const playlist = L.createPlaylist(name, { description, trackIds });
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
    checkAvailability,
    startConnect,
    pollConnect,
    listPlaylists,
    fetchAccountPlaylist,
    disconnect,
    fetchExternalPlaylist,
    saveImportedPlaylist,
    sourceLabel
  };
})(window.AM = window.AM || {});
