// SPDX-License-Identifier: GPL-3.0-or-later
/* ==========================================================================
   contracts.js — kontrak inti lintas provider (Phase 1).

   Modul ini adalah satu-satunya definisi untuk:
   - daftar provider dan prefiks id-nya (`youtube:`, `itunes:`, `audius:`);
   - bentuk normal Track dan SourceRef yang dipakai antrean/pemutar;
   - bentuk normal Playlist dan PlayEvent (riwayat);
   - antarmuka provider minimum yang harus dipenuhi modul sumber;
   - kode error pemutaran dan apakah error itu layak dicoba ulang.

   Tanpa DOM dan tanpa API Electron supaya bisa dipakai di web, desktop, dan
   diuji dengan node:test. Aturan jumlah putar tetap didelegasikan ke
   `AM.PlaybackPolicy` agar tidak ada dua angka ambang yang bisa berbeda.
   ========================================================================== */

(function (AM) {
  "use strict";

  const VERSION = 1;
  const MAX_CANDIDATES = 6;

  // Provider yang sudah dikenal aplikasi. `local` mewakili perpustakaan
  // pengguna; provider online memakai prefiks id agar satu lagu bisa punya
  // beberapa referensi sumber tanpa bertabrakan dengan id lokal.
  const PROVIDERS = Object.freeze({
    local: Object.freeze({
      id: "local",
      label: "Perpustakaan",
      online: false,
      prefix: ""
    }),
    youtube: Object.freeze({
      id: "youtube",
      label: "YouTube",
      online: true,
      prefix: "youtube:"
    }),
    itunes: Object.freeze({
      id: "itunes",
      label: "iTunes",
      online: true,
      prefix: "itunes:"
    }),
    audius: Object.freeze({
      id: "audius",
      label: "Audius",
      online: true,
      prefix: "audius:"
    })
  });

  const ERROR_CODES = Object.freeze({
    TRACK_MISSING: "track-missing",
    FILE_MISSING: "file-missing",
    AUDIO_UNAVAILABLE: "audio-unavailable",
    LOAD_FAILED: "load-failed",
    MEDIA_ERROR: "media-error",
    STALLED: "stalled",
    NETWORK: "network",
    PROVIDER_UNAVAILABLE: "provider-unavailable",
    INVALID_TRACK: "invalid-track"
  });

  // Error yang tidak akan berubah bila dicoba lagi tanpa aksi pengguna.
  const NON_RETRYABLE = new Set([
    ERROR_CODES.TRACK_MISSING,
    ERROR_CODES.FILE_MISSING,
    ERROR_CODES.INVALID_TRACK
  ]);

  const REQUIRED_PROVIDER_METHODS = Object.freeze([
    "search",
    "getTrack",
    "getAvailability"
  ]);
  const OPTIONAL_PROVIDER_METHODS = Object.freeze(["resolvePlayback"]);

  function text(value) {
    return String(value == null ? "" : value).trim();
  }

  // Detik boleh pecahan (mis. 369,6) lalu dibulatkan; hitungan tidak boleh
  // negatif dan tidak boleh pecahan.
  function seconds(value) {
    const number = Number(value);
    if (!Number.isFinite(number) || number <= 0) return 0;
    return Math.round(number);
  }

  function count(value) {
    const number = Math.floor(Number(value));
    if (!Number.isFinite(number) || number <= 0) return 0;
    return number;
  }

  function timestamp(value) {
    const number = Number(value);
    if (!Number.isFinite(number) || number <= 0) return 0;
    return Math.floor(number);
  }

  function httpUrl(value) {
    const url = text(value);
    return /^https?:\/\//i.test(url) ? url : "";
  }

  function providerInfo(provider) {
    const key = text(provider).toLowerCase();
    return PROVIDERS[key] || PROVIDERS.local;
  }

  function isOnlineId(id) {
    return /^(youtube|itunes|audius):/.test(text(id));
  }

  function prefixProvider(id) {
    const match = /^([a-z]+):/.exec(text(id));
    return match && Object.prototype.hasOwnProperty.call(PROVIDERS, match[1])
      ? match[1]
      : "";
  }

  function providerOf(value) {
    if (value && typeof value === "object") {
      const declared = text(value.provider).toLowerCase();
      if (Object.prototype.hasOwnProperty.call(PROVIDERS, declared)) return declared;
      const fromId = prefixProvider(value.id);
      if (fromId) return fromId;
      return value.online ? "youtube" : "local";
    }
    return prefixProvider(value) || "local";
  }

  function sourceIdOf(id, provider) {
    const value = text(id);
    const info = providerInfo(provider);
    return info.prefix && value.indexOf(info.prefix) === 0
      ? value.slice(info.prefix.length)
      : value;
  }

  // SourceRef adalah bagian dari Track yang menjawab "dari mana audio ini
  // diambil". `candidates` menyimpan id alternatif (mis. hasil pencarian
  // YouTube lain) tanpa mengganti identitas lagu di perpustakaan.
  function sourceRef(track) {
    if (!track || typeof track !== "object" || !text(track.id)) return null;
    const provider = providerOf(track);
    const info = providerInfo(provider);
    const candidates = [];
    const list = Array.isArray(track.candidates) ? track.candidates : [];
    list.forEach(function (value) {
      const id = text(value);
      if (!id || candidates.indexOf(id) >= 0 || candidates.length >= MAX_CANDIDATES) {
        return;
      }
      candidates.push(id);
    });
    const sourceId =
      text(track.sourceId) || text(track.audioVideoId) || sourceIdOf(track.id, provider);
    return {
      provider: provider,
      online: info.online,
      id: text(track.id),
      sourceId: sourceId,
      audioId: text(track.audioVideoId) || sourceId,
      externalUrl: httpUrl(track.externalUrl),
      candidates: candidates
    };
  }

  function normalizeTrack(track) {
    if (!track || typeof track !== "object" || !text(track.id)) return null;
    const provider = providerOf(track);
    const info = providerInfo(provider);
    const online = typeof track.online === "boolean" ? track.online : info.online;
    const label = text(track.providerLabel) || info.label;
    const ref = sourceRef(track);
    return Object.assign({}, track, {
      id: text(track.id),
      online: online,
      provider: provider,
      providerLabel: label,
      sourceId: ref.sourceId,
      title: text(track.title) || (online ? label : "Lagu tanpa judul"),
      artist: text(track.artist) || (online ? label : "Artis tidak dikenal"),
      album: text(track.album),
      duration: seconds(track.duration),
      art: text(track.art),
      externalUrl: ref.externalUrl,
      candidates: ref.candidates,
      playCount: count(track.playCount),
      lastPlayedAt: timestamp(track.lastPlayedAt)
    });
  }

  function normalizePlaylist(playlist) {
    if (!playlist || typeof playlist !== "object" || !text(playlist.id)) return null;
    const trackIds = [];
    const list = Array.isArray(playlist.trackIds) ? playlist.trackIds : [];
    list.forEach(function (value) {
      const id = text(value);
      if (id && trackIds.indexOf(id) < 0) trackIds.push(id);
    });
    const createdAt = timestamp(playlist.createdAt) || Date.now();
    return Object.assign({}, playlist, {
      id: text(playlist.id),
      name: text(playlist.name) || "Playlist tanpa judul",
      description: text(playlist.description),
      trackIds: trackIds,
      createdAt: createdAt,
      updatedAt: timestamp(playlist.updatedAt) || createdAt
    });
  }

  // PlayEvent adalah entri riwayat: snapshot metadata + waktu kejadian.
  // Bentuknya sengaja self-contained agar riwayat tetap terbaca walau lagu
  // sudah dihapus dari perpustakaan.
  function normalizePlayEvent(entry, now) {
    if (!entry || typeof entry !== "object") return null;
    const trackId = text(entry.trackId) || text(entry.id);
    if (!trackId) return null;
    const provider = providerOf(entry);
    const info = providerInfo(provider);
    const online = typeof entry.online === "boolean" ? entry.online : info.online;
    const playedAt = timestamp(entry.playedAt) || (now == null ? Date.now() : timestamp(now));
    const ref = sourceRef({
      id: trackId,
      provider: provider,
      candidates: entry.candidates,
      externalUrl: entry.externalUrl
    });
    return {
      trackId: trackId,
      playedAt: playedAt,
      online: online,
      provider: provider,
      providerLabel: text(entry.providerLabel) || info.label,
      title: text(entry.title) || (online ? info.label : "Lagu tanpa judul"),
      artist: text(entry.artist) || (online ? info.label : "Artis tidak dikenal"),
      album: text(entry.album),
      duration: seconds(entry.duration),
      art: text(entry.art),
      externalUrl: ref.externalUrl,
      candidates: ref.candidates
    };
  }

  // Modul sumber minimal harus bisa mencari, mengambil satu lagu, dan
  // melaporkan ketersediaan. `resolvePlayback` hanya wajib bila provider
  // resmi mengizinkan pengambilan audio.
  function validateProvider(provider) {
    const missing = [];
    const invalid = [];
    if (!provider || typeof provider !== "object") {
      return {
        valid: false,
        missing: REQUIRED_PROVIDER_METHODS.slice(),
        invalid: invalid
      };
    }
    REQUIRED_PROVIDER_METHODS.forEach(function (name) {
      if (typeof provider[name] !== "function") missing.push(name);
    });
    OPTIONAL_PROVIDER_METHODS.forEach(function (name) {
      if (provider[name] != null && typeof provider[name] !== "function") {
        invalid.push(name);
      }
    });
    ["id", "label"].forEach(function (name) {
      if (provider[name] != null && typeof provider[name] !== "string") {
        invalid.push(name);
      }
    });
    return {
      valid: missing.length === 0 && invalid.length === 0,
      missing: missing,
      invalid: invalid
    };
  }

  function isRetryable(code) {
    return !NON_RETRYABLE.has(text(code));
  }

  function createError(code, message, options) {
    const opts = options || {};
    const error = new Error(text(message) || "Terjadi kesalahan pemutaran.");
    error.code = text(code) || ERROR_CODES.AUDIO_UNAVAILABLE;
    error.retryable =
      opts.retryable == null ? isRetryable(error.code) : !!opts.retryable;
    if (opts.provider) error.provider = text(opts.provider);
    if (opts.cause) error.cause = opts.cause;
    return error;
  }

  // Satu sumber kebenaran untuk aturan jumlah putar: delegasikan ke modul
  // PlaybackPolicy yang sudah diuji, jangan menyalin ambangnya di sini.
  function shouldCountPlay(position, ended) {
    if (!AM.PlaybackPolicy || typeof AM.PlaybackPolicy.shouldCountPlay !== "function") {
      return false;
    }
    return !!AM.PlaybackPolicy.shouldCountPlay(position, ended);
  }

  AM.Contracts = {
    VERSION: VERSION,
    MAX_CANDIDATES: MAX_CANDIDATES,
    PROVIDERS: PROVIDERS,
    ERROR_CODES: ERROR_CODES,
    providerInfo: providerInfo,
    isOnlineId: isOnlineId,
    providerOf: providerOf,
    sourceRef: sourceRef,
    normalizeTrack: normalizeTrack,
    normalizePlaylist: normalizePlaylist,
    normalizePlayEvent: normalizePlayEvent,
    validateProvider: validateProvider,
    isRetryable: isRetryable,
    createError: createError,
    shouldCountPlay: shouldCountPlay
  };
})(window.AM = window.AM || {});
