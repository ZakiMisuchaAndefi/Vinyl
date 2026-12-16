// SPDX-License-Identifier: GPL-3.0-or-later
/* ==========================================================================
   js/presence.js — jembatan status "sedang diputar" ke Discord Rich Presence.

   Modul ini hanya mengumpulkan data lagu dari pemutar lalu mengirimkannya ke
   proses utama Electron lewat preload (`vinylDesktop.updatePresence`). Proses
   utama yang berbicara ke Discord lewat IPC lokal. Di browser biasa modul ini
   tidak melakukan apa-apa.
   ========================================================================== */

(function (window) {
  "use strict";

  const AM = (window.AM = window.AM || {});
  const CLIENT_ID_RE = /^\d{15,25}$/;
  // Application ID aplikasi Vinyl di Discord Developer Portal. Sudah
  // tertanam supaya pengguna tidak perlu membuat/mengisi ID sendiri.
  const DEFAULT_CLIENT_ID = "1582732290868379781";
  const TIME_SYNC_MS = 1000;

  let started = false;
  let syncTimer = 0;
  let lastSyncAt = 0;
  let status = { state: "disabled" };
  const statusListeners = new Set();

  function T(text) {
    return AM.I18n && typeof AM.I18n.t === "function" ? AM.I18n.t(text) : text;
  }

  function desktop() {
    const bridge = window.vinylDesktop;
    if (!bridge || !bridge.isDesktop || typeof bridge.updatePresence !== "function") return null;
    return bridge;
  }

  function enabled() {
    return !!(AM.Library && typeof AM.Library.getSetting === "function" && AM.Library.getSetting("discordPresence", true));
  }

  function clientId() {
    const raw =
      AM.Library && typeof AM.Library.getSetting === "function"
        ? String(AM.Library.getSetting("discordClientId", "") || "").trim()
        : "";
    return CLIENT_ID_RE.test(raw) ? raw : DEFAULT_CLIENT_ID;
  }

  function active() {
    return !!(desktop() && enabled() && clientId());
  }

  function buildPayload() {
    let state = null;
    try {
      state = AM.Player && typeof AM.Player.getState === "function" ? AM.Player.getState() : null;
    } catch (error) {
      state = null;
    }
    const track = state && state.track ? state.track : null;
    const rawDuration = state ? Number(state.duration) : 0;
    const trackDuration = track ? Number(track.duration) : 0;
    const duration = Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : trackDuration;
    const rawPosition = state ? Number(state.currentTime) : 0;
    const art = track && typeof track.art === "string" && /^https:\/\//i.test(track.art) ? track.art.slice(0, 500) : "";

    return {
      enabled: enabled(),
      clientId: clientId(),
      track: track
        ? {
            title: String(track.title || "").slice(0, 300),
            artist: String(track.artist || "").slice(0, 300),
            album: String(track.album || "").slice(0, 300),
            art: art
          }
        : null,
      isPlaying: !!(state && state.isPlaying),
      position: Number.isFinite(rawPosition) ? Math.max(0, rawPosition) : 0,
      duration: Number.isFinite(duration) ? Math.max(0, duration) : 0
    };
  }

  function normalizeStatus(value) {
    const state = value && typeof value.state === "string" ? value.state : "disabled";
    const allowed = ["disabled", "no-client-id", "connecting", "connected", "not-running"];
    return { state: allowed.indexOf(state) >= 0 ? state : "disabled" };
  }

  function setStatus(value) {
    const next = normalizeStatus(value);
    if (next.state === status.state) return;
    status = next;
    statusListeners.forEach(function (fn) {
      try {
        fn({ state: status.state });
      } catch (error) {
        /* pendengar tidak boleh menghentikan sinkronisasi */
      }
    });
  }

  function syncNow() {
    if (!started) return Promise.resolve(status);
    const bridge = desktop();
    if (!bridge) return Promise.resolve(status);
    lastSyncAt = Date.now();
    try {
      const pending = bridge.updatePresence(buildPayload());
      if (pending && typeof pending.then === "function") {
        return pending.then(
          function (result) {
            if (result) setStatus(result);
            return status;
          },
          function () {
            return status;
          }
        );
      }
    } catch (error) {
      /* jembatan desktop gagal bukan alasan menghentikan pemutar */
    }
    return Promise.resolve(status);
  }

  function scheduleSync() {
    if (!started || !active()) return;
    if (syncTimer) return;
    const wait = Math.max(0, TIME_SYNC_MS - (Date.now() - lastSyncAt));
    if (wait === 0) {
      syncNow();
      return;
    }
    syncTimer = window.setTimeout(function () {
      syncTimer = 0;
      if (active()) syncNow();
    }, wait);
  }

  function refresh() {
    if (syncTimer) {
      window.clearTimeout(syncTimer);
      syncTimer = 0;
    }
    return syncNow();
  }

  function init() {
    if (started) return;
    started = true;

    if (AM.Player && typeof AM.Player.on === "function") {
      AM.Player.on("trackchange", function () {
        refresh();
      });
      AM.Player.on("statechange", function () {
        refresh();
      });
      AM.Player.on("format", function () {
        refresh();
      });
      AM.Player.on("time", function () {
        if (active()) scheduleSync();
      });
    }

    if (AM.Library && typeof AM.Library.on === "function") {
      AM.Library.on("setting", function (detail) {
        if (!detail) return;
        if (detail.key === "discordPresence" || detail.key === "discordClientId") refresh();
      });
    }

    const bridge = desktop();
    if (!bridge) return;
    if (typeof bridge.onPresenceEvent === "function") {
      bridge.onPresenceEvent(function (next) {
        setStatus(next);
      });
    }
    if (typeof bridge.presenceStatus === "function") {
      try {
        const pending = bridge.presenceStatus();
        if (pending && typeof pending.then === "function") {
          pending
            .then(function (next) {
              if (next) setStatus(next);
            })
            .catch(function () {});
        }
      } catch (error) {
        /* abaikan */
      }
    }
    refresh();
  }

  function describeStatus(value) {
    const current = normalizeStatus(value || status).state;
    if (current === "connected") return T("Terhubung ke Discord");
    if (current === "connecting") return T("Menghubungkan ke Discord…");
    if (current === "not-running") return T("Discord tidak berjalan");
    if (current === "no-client-id") return T("Application ID belum diisi");
    return T("Nonaktif");
  }

  function onStatus(fn) {
    if (typeof fn !== "function") return function () {};
    statusListeners.add(fn);
    return function () {
      statusListeners.delete(fn);
    };
  }

  AM.Presence = {
    init: init,
    refresh: refresh,
    syncNow: syncNow,
    status: function () {
      return { state: status.state };
    },
    onStatus: onStatus,
    describeStatus: describeStatus,
    buildPayload: buildPayload,
    defaultClientId: DEFAULT_CLIENT_ID,
    enabled: enabled,
    clientId: clientId,
    isValidClientId: function (value) {
      return CLIENT_ID_RE.test(String(value == null ? "" : value).trim());
    }
  };
})(window);
