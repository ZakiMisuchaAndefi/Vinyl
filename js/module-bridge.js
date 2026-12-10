// SPDX-License-Identifier: GPL-3.0-or-later
/* ==========================================================================
   module-bridge.js — handler RPC yang menghubungkan modul ke API aplikasi
   (Phase 3).

   Jembatan ini adalah kode host tepercaya. Ia hanya dipanggil oleh
   `AM.ModuleHost` setelah sumber, token, dan permission diverifikasi. Setiap
   handler memeriksa ulang bentuk parameter sebelum menyentuh data pengguna,
   dan hanya mengembalikan nilai yang aman menjadi JSON.

   Tidak ada DOM mentah, `localStorage` global, cookie, atau akses Node.js yang
   diberikan ke modul. Penyimpanan modul memakai namespace `AM.ModuleStorage`,
   dan jaringan dibatasi ke HTTPS tanpa kredensial dengan batas ukuran.
   ========================================================================== */

(function (AM) {
  "use strict";

  const MAX_QUERY_LENGTH = 200;
  const MAX_ID_LENGTH = 128;
  const MAX_STORAGE_KEY_LENGTH = 64;
  const MAX_IDS = 200;
  const MAX_LIMIT = 50;
  const DEFAULT_LIMIT = 24;
  const MAX_URL_LENGTH = 2048;
  const MAX_NETWORK_BYTES = 256 * 1024;
  const NETWORK_TIMEOUT_MS = 10000;

  const CODES = Object.freeze({
    INVALID_PARAMS: "invalid-params",
    UNAVAILABLE: "unavailable",
    NETWORK_BLOCKED: "network-blocked",
    NETWORK_TOO_LARGE: "network-too-large",
    NETWORK_TIMEOUT: "network-timeout",
    STORAGE_FAILED: "storage-failed",
    DESTROYED: "destroyed"
  });

  function isPlainObject(value) {
    return !!value && typeof value === "object" && !Array.isArray(value);
  }

  function text(value) {
    return String(value == null ? "" : value).trim();
  }

  function clip(value, max) {
    const raw = text(value);
    return raw.length > max ? raw.slice(0, max) : raw;
  }

  function fail(code, message) {
    const error = new Error(clip(message, 200) || "Permintaan modul gagal.");
    error.code = code;
    return error;
  }

  function paramsOf(value) {
    if (value == null) return {};
    if (!isPlainObject(value)) {
      throw fail(CODES.INVALID_PARAMS, "Parameter wajib berupa objek.");
    }
    return value;
  }

  function requireString(value, field, max) {
    const raw = text(value);
    if (!raw || raw.length > max) {
      throw fail(
        CODES.INVALID_PARAMS,
        "Parameter " + field + " wajib diisi (maksimum " + max + " karakter)."
      );
    }
    return raw;
  }

  function idsOf(value) {
    if (!Array.isArray(value)) {
      throw fail(CODES.INVALID_PARAMS, "Parameter trackIds wajib berupa array.");
    }
    if (value.length > MAX_IDS) {
      throw fail(CODES.INVALID_PARAMS, "Terlalu banyak trackIds (maksimum " + MAX_IDS + ").");
    }
    const seen = new Set();
    const ids = [];
    value.forEach(function (item) {
      const id = text(item);
      if (!id || id.length > MAX_ID_LENGTH) {
        throw fail(CODES.INVALID_PARAMS, "Setiap id trek wajib 1–" + MAX_ID_LENGTH + " karakter.");
      }
      if (seen.has(id)) return;
      seen.add(id);
      ids.push(id);
    });
    return ids;
  }

  function limitOf(value) {
    if (value == null) return DEFAULT_LIMIT;
    const number = Number(value);
    if (!isFinite(number) || number < 1) {
      throw fail(CODES.INVALID_PARAMS, "Parameter limit wajib bilangan positif.");
    }
    return Math.min(Math.floor(number), MAX_LIMIT);
  }

  function requireLibrary(method) {
    const library = AM.Library;
    if (!library || typeof library[method] !== "function") {
      throw fail(CODES.UNAVAILABLE, "Perpustakaan tidak tersedia untuk " + method + ".");
    }
    return library;
  }

  function requirePlayer() {
    const player = AM.Player;
    if (!player || typeof player.getState !== "function") {
      throw fail(CODES.UNAVAILABLE, "Pemutar tidak tersedia.");
    }
    return player;
  }

  function isForbiddenHost(hostname) {
    const host = String(hostname || "").toLowerCase();
    if (!host) return true;
    if (host === "localhost" || host.endsWith(".localhost")) return true;
    if (host === "0.0.0.0" || host === "[::]" || host === "[::1]") return true;
    if (host.indexOf("[fd") === 0 || host.indexOf("[fe80") === 0) return true;
    const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
    if (match) {
      const first = Number(match[1]);
      const second = Number(match[2]);
      if (first === 0 || first === 10 || first === 127) return true;
      if (first === 169 && second === 254) return true;
      if (first === 172 && second >= 16 && second <= 31) return true;
      if (first === 192 && second === 168) return true;
    }
    return false;
  }

  function safeUrl(value) {
    const raw = requireString(value, "url", MAX_URL_LENGTH);
    let url;
    try {
      url = new URL(raw);
    } catch (error) {
      throw fail(CODES.INVALID_PARAMS, "URL jaringan tidak valid.");
    }
    if (url.protocol !== "https:") {
      throw fail(CODES.NETWORK_BLOCKED, "Jaringan modul hanya mengizinkan HTTPS.");
    }
    if (url.username || url.password) {
      throw fail(CODES.NETWORK_BLOCKED, "URL jaringan tidak boleh memuat kredensial.");
    }
    if (!url.hostname) {
      throw fail(CODES.INVALID_PARAMS, "URL jaringan wajib punya host.");
    }
    if (isForbiddenHost(url.hostname)) {
      throw fail(CODES.NETWORK_BLOCKED, "Host lokal atau privat tidak diizinkan.");
    }
    return url.toString();
  }

  function readBody(response, maxBytes) {
    const body = response && response.body;
    if (body && typeof body.getReader === "function") {
      const reader = body.getReader();
      const chunks = [];
      let total = 0;
      return (function pump() {
        return reader.read().then(function (step) {
          if (step.done) {
            const bytes = new Uint8Array(total);
            let offset = 0;
            chunks.forEach(function (chunk) {
              bytes.set(chunk, offset);
              offset += chunk.byteLength;
            });
            return new TextDecoder("utf-8").decode(bytes);
          }
          const chunk = step.value;
          if (chunk) {
            total += chunk.byteLength;
            if (total > maxBytes) {
              if (typeof reader.cancel === "function") {
                try {
                  reader.cancel();
                } catch (ignored) {
                  /* Abaikan. */
                }
              }
              throw fail(
                CODES.NETWORK_TOO_LARGE,
                "Respons jaringan melewati batas " + maxBytes + " byte."
              );
            }
            chunks.push(chunk);
          }
          return pump();
        });
      })();
    }

    if (response && typeof response.text === "function") {
      return response.text().then(function (value) {
        const raw = String(value == null ? "" : value);
        if (AM.ModuleRpc && typeof AM.ModuleRpc.utf8Length === "function") {
          if (AM.ModuleRpc.utf8Length(raw) > maxBytes) {
            throw fail(
              CODES.NETWORK_TOO_LARGE,
              "Respons jaringan melewati batas " + maxBytes + " byte."
            );
          }
        } else if (raw.length > maxBytes) {
          throw fail(
            CODES.NETWORK_TOO_LARGE,
            "Respons jaringan melewati batas " + maxBytes + " byte."
          );
        }
        return raw;
      });
    }

    throw fail(CODES.UNAVAILABLE, "Respons jaringan tidak bisa dibaca.");
  }

  function create(options) {
    const opts = isPlainObject(options) ? options : {};
    const manifest = isPlainObject(opts.manifest) ? opts.manifest : null;
    if (!manifest || !text(manifest.id)) return null;

    const moduleId = text(manifest.id);
    const fetchImpl =
      typeof opts.fetchImpl === "function"
        ? opts.fetchImpl
        : typeof fetch === "function"
          ? fetch
          : null;
    const setTimer =
      typeof setTimeout === "function"
        ? function (callback, delay) {
            return setTimeout(callback, delay);
          }
        : null;
    const clearTimer =
      typeof clearTimeout === "function"
        ? function (id) {
            return clearTimeout(id);
          }
        : null;

    let store = null;
    if (
      AM.ModuleStorage &&
      typeof AM.ModuleStorage.createStore === "function" &&
      opts.backend
    ) {
      store = AM.ModuleStorage.createStore({
        moduleId: moduleId,
        backend: opts.backend,
        quotaBytes: opts.quotaBytes
      });
    }

    let destroyed = false;

    function ensureAlive() {
      if (destroyed) {
        throw fail(CODES.DESTROYED, "Jembatan modul sudah dihentikan.");
      }
    }

    function requireStore() {
      if (!store) {
        throw fail(CODES.UNAVAILABLE, "Penyimpanan modul tidak tersedia.");
      }
      return store;
    }

    async function networkFetch(params) {
      ensureAlive();
      const data = paramsOf(params);
      const url = safeUrl(data.url);
      if (!fetchImpl) {
        throw fail(CODES.UNAVAILABLE, "Jaringan tidak tersedia di lingkungan ini.");
      }

      const controller = typeof AbortController === "function" ? new AbortController() : null;
      let timer = null;
      if (controller && setTimer && clearTimer) {
        timer = setTimer(function () {
          try {
            controller.abort();
          } catch (ignored) {
            /* Abaikan. */
          }
        }, NETWORK_TIMEOUT_MS);
      }

      try {
        const response = await fetchImpl(url, {
          method: "GET",
          mode: "cors",
          credentials: "omit",
          redirect: "error",
          referrerPolicy: "no-referrer",
          signal: controller ? controller.signal : undefined
        });
        if (!response || typeof response !== "object") {
          throw fail(CODES.UNAVAILABLE, "Respons jaringan tidak valid.");
        }
        const headers = response.headers;
        const declared = headers && typeof headers.get === "function"
          ? Number(headers.get("content-length"))
          : NaN;
        if (isFinite(declared) && declared > MAX_NETWORK_BYTES) {
          throw fail(
            CODES.NETWORK_TOO_LARGE,
            "Respons jaringan melewati batas " + MAX_NETWORK_BYTES + " byte."
          );
        }
        const body = await readBody(response, MAX_NETWORK_BYTES);
        const contentType =
          headers && typeof headers.get === "function"
            ? clip(headers.get("content-type"), 120)
            : "";
        return {
          url: clip(response.url || url, MAX_URL_LENGTH),
          status: Number(response.status) || 0,
          contentType: contentType,
          text: body
        };
      } catch (error) {
        if (error && error.code) throw error;
        if (error && (error.name === "AbortError" || error.name === "TimeoutError")) {
          throw fail(CODES.NETWORK_TIMEOUT, "Permintaan jaringan melewati batas waktu.");
        }
        throw fail(
          CODES.UNAVAILABLE,
          "Permintaan jaringan gagal: " + clip(error && error.message, 120)
        );
      } finally {
        if (timer != null && clearTimer) {
          try {
            clearTimer(timer);
          } catch (ignored) {
            /* Abaikan. */
          }
        }
      }
    }

    const handlers = {
      "library.search": function (params) {
        ensureAlive();
        const data = paramsOf(params);
        const query = requireString(data.query == null ? data.q : data.query, "query", MAX_QUERY_LENGTH);
        const library = requireLibrary("search");
        return library.search(query, limitOf(data.limit));
      },

      "library.getTrack": function (params) {
        ensureAlive();
        const data = paramsOf(params);
        const id = requireString(data.id, "id", MAX_ID_LENGTH);
        const library = requireLibrary("getTrack");
        return library.getTrack(id) || null;
      },

      "playlist.list": function (params) {
        ensureAlive();
        paramsOf(params);
        const library = requireLibrary("listPlaylists");
        const list = library.listPlaylists();
        return {
          playlists: (Array.isArray(list) ? list : []).map(function (playlist) {
            return {
              id: clip(playlist.id, MAX_ID_LENGTH),
              name: clip(playlist.name, 120),
              trackCount: Array.isArray(playlist.trackIds) ? playlist.trackIds.length : 0,
              createdAt: Number(playlist.createdAt) || 0,
              updatedAt: Number(playlist.updatedAt) || 0
            };
          })
        };
      },

      "playlist.addTracks": async function (params) {
        ensureAlive();
        const data = paramsOf(params);
        const playlistId = requireString(data.playlistId, "playlistId", MAX_ID_LENGTH);
        const trackIds = idsOf(data.trackIds);
        const library = requireLibrary("addToPlaylist");
        const added = await library.addToPlaylist(playlistId, trackIds);
        return { added: Number(added) || 0 };
      },

      "player.getState": function (params) {
        ensureAlive();
        paramsOf(params);
        return requirePlayer().getState();
      },

      "queue.add": async function (params) {
        ensureAlive();
        const data = paramsOf(params);
        const trackIds = idsOf(data.trackIds);
        const player = requirePlayer();
        if (typeof player.addToQueue !== "function") {
          throw fail(CODES.UNAVAILABLE, "Antrean pemutar tidak tersedia.");
        }
        const added = await player.addToQueue(trackIds, { next: data.next === true });
        return { added: Number(added) || 0 };
      },

      "lyrics.get": async function (params) {
        ensureAlive();
        const data = paramsOf(params);
        const id = requireString(data.id, "id", MAX_ID_LENGTH);
        if (!AM.Lyrics || typeof AM.Lyrics.lookup !== "function") {
          throw fail(CODES.UNAVAILABLE, "Lirik tidak tersedia.");
        }
        const library = requireLibrary("getTrack");
        const track = library.getTrack(id);
        if (!track) return null;
        return AM.Lyrics.lookup(track, { force: data.force === true });
      },

      "storage.get": function (params) {
        ensureAlive();
        const data = paramsOf(params);
        const key = requireString(data.key, "key", MAX_STORAGE_KEY_LENGTH);
        return { key: key, value: requireStore().get(key, null) };
      },

      "storage.set": function (params) {
        ensureAlive();
        const data = paramsOf(params);
        const key = requireString(data.key, "key", MAX_STORAGE_KEY_LENGTH);
        if (data.value === undefined) {
          throw fail(CODES.INVALID_PARAMS, "Parameter value wajib diisi.");
        }
        const outcome = requireStore().set(key, data.value);
        if (!outcome || !outcome.ok) {
          throw fail(
            outcome && outcome.code === "quota" ? "storage-full" : CODES.STORAGE_FAILED,
            (outcome && outcome.reason) || "Penyimpanan modul gagal ditulis."
          );
        }
        return { ok: true, usage: outcome.usage, quota: outcome.quota };
      },

      "storage.remove": function (params) {
        ensureAlive();
        const data = paramsOf(params);
        const key = requireString(data.key, "key", MAX_STORAGE_KEY_LENGTH);
        return { removed: requireStore().remove(key) === true };
      },

      "network.fetch": networkFetch
    };

    function destroy() {
      destroyed = true;
    }

    return {
      moduleId: moduleId,
      handlers: handlers,
      store: store,
      CODES: CODES,
      destroy: destroy
    };
  }

  AM.ModuleBridge = {
    MAX_QUERY_LENGTH: MAX_QUERY_LENGTH,
    MAX_IDS: MAX_IDS,
    MAX_LIMIT: MAX_LIMIT,
    MAX_NETWORK_BYTES: MAX_NETWORK_BYTES,
    NETWORK_TIMEOUT_MS: NETWORK_TIMEOUT_MS,
    CODES: CODES,
    create: create
  };
})(window.AM = window.AM || {});
