// SPDX-License-Identifier: GPL-3.0-or-later
/* ==========================================================================
   electron/discord-presence.js — Discord Rich Presence tanpa dependency.

   Berbicara langsung dengan Discord lewat IPC lokal (named pipe di Windows,
   unix socket di macOS/Linux). Protokolnya sederhana: setiap frame adalah
   header 8 byte (opcode int32 LE + panjang int32 LE) diikuti JSON UTF-8.

   - Handshake (opcode 0): { v: 1, client_id }
   - SET_ACTIVITY (opcode 1): { cmd: "SET_ACTIVITY", args, nonce }
   - CLEAR: SET_ACTIVITY dengan activity: null.

   Tidak ada data yang dikirim ke internet. Bila Discord tidak berjalan,
   klien diam-diam mencoba lagi secara berkala.
   ========================================================================== */

"use strict";

const net = require("net");

const OP_HANDSHAKE = 0;
const OP_FRAME = 1;
const OP_CLOSE = 2;
const OP_PING = 3;
const OP_PONG = 4;

const MAX_FRAME_BYTES = 64 * 1024;
const CLIENT_ID_RE = /^\d{15,25}$/;
const RETRY_DELAY_MS = 10000;
const RECONNECT_DELAY_MS = 5000;
const MIN_SEND_INTERVAL_MS = 2000;
const CONNECT_TIMEOUT_MS = 2500;
const SEEK_TOLERANCE_SECONDS = 3;

function sanitizeText(value, max) {
  const limit = Math.max(1, Number(max) || 128);
  const text = String(value == null ? "" : value)
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > limit ? text.slice(0, limit).trim() : text;
}

function parseClientId(value) {
  const raw = sanitizeText(value, 64);
  return CLIENT_ID_RE.test(raw) ? raw : "";
}

function encodeFrame(opcode, payload) {
  const body = Buffer.from(payload === undefined ? "" : JSON.stringify(payload), "utf8");
  const frame = Buffer.alloc(8 + body.length);
  frame.writeInt32LE(opcode | 0, 0);
  frame.writeInt32LE(body.length, 4);
  body.copy(frame, 8);
  return frame;
}

// Mengurai frame yang sudah lengkap; sisa byte yang belum utuh dikembalikan
// agar bisa disambung dengan potongan data berikutnya.
function decodeFrames(buffer) {
  const frames = [];
  let offset = 0;
  while (buffer.length - offset >= 8) {
    const opcode = buffer.readInt32LE(offset);
    const length = buffer.readInt32LE(offset + 4);
    if (length < 0 || length > MAX_FRAME_BYTES) {
      return { frames, rest: Buffer.alloc(0), invalid: true };
    }
    if (buffer.length - offset - 8 < length) break;
    const raw = buffer.slice(offset + 8, offset + 8 + length).toString("utf8");
    let data = null;
    if (raw) {
      try {
        data = JSON.parse(raw);
      } catch (error) {
        data = null;
      }
    }
    frames.push({ opcode, data });
    offset += 8 + length;
  }
  return { frames, rest: Buffer.from(buffer.slice(offset)), invalid: false };
}

function padMinLength(value, min) {
  const text = String(value || "");
  if (!text) return "";
  if (text.length >= min) return text;
  return text + " ".repeat(min - text.length);
}

// Menyusun objek activity Discord dari status pemutar Vinyl.
// Input: { title, artist, album, art, playing, position, duration }
function presenceActivity(input, nowMs) {
  if (!input || typeof input !== "object") return null;
  const title = sanitizeText(input.title, 128);
  if (!title) return null;

  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  const activity = {
    details: padMinLength(title, 2),
    instance: false,
    type: 2
  };

  const artist = sanitizeText(input.artist, 128);
  const album = sanitizeText(input.album, 128);
  const stateText = sanitizeText([artist, album].filter(Boolean).join(" • "), 128);
  if (stateText) activity.state = padMinLength(stateText, 2);

  const art = sanitizeText(input.art, 256);
  if (art && /^https:\/\//i.test(art)) {
    activity.assets = {
      large_image: art,
      large_text: sanitizeText(album || artist || title, 128) || title
    };
  }

  const duration = Number(input.duration);
  const position = Number(input.position);
  if (input.playing && Number.isFinite(duration) && duration > 0) {
    const clamped = Math.max(0, Math.min(Number.isFinite(position) ? position : 0, duration));
    const start = Math.round(now - clamped * 1000);
    const end = Math.round(start + duration * 1000);
    if (end > now) activity.timestamps = { start, end };
  }

  return activity;
}

function defaultSocketPaths(platform, env, count) {
  const max = Number.isInteger(count) && count > 0 ? count : 10;
  const paths = [];
  const seen = new Set();
  function add(candidate) {
    if (!candidate || seen.has(candidate)) return;
    seen.add(candidate);
    paths.push(candidate);
  }

  if (platform === "win32") {
    for (let index = 0; index < max; index += 1) {
      add("\\\\?\\pipe\\discord-ipc-" + index);
      add("\\\\.\\pipe\\discord-ipc-" + index);
    }
    return paths;
  }

  const dirs = [];
  const runtime = env && env.XDG_RUNTIME_DIR;
  if (runtime) {
    dirs.push(runtime + "/app/com.discordapp.Discord");
    dirs.push(runtime + "/snap.discord");
    dirs.push(runtime + "/.flatpak/com.discordapp.Discord");
    dirs.push(runtime);
  }
  ["TMPDIR", "TMP", "TEMP"].forEach(function (name) {
    if (env && env[name]) dirs.push(env[name]);
  });
  dirs.push("/tmp");
  const uniqueDirs = Array.from(new Set(dirs));
  for (let index = 0; index < max; index += 1) {
    uniqueDirs.forEach(function (dir) {
      add(dir.replace(/\/+$/, "") + "/discord-ipc-" + index);
    });
  }
  return paths;
}

function activitySignature(input) {
  if (!input) return "";
  const parts = [
    input.title || "",
    input.artist || "",
    input.album || "",
    input.art || "",
    input.playing ? "1" : "0",
    String(Math.round(Number(input.duration) || 0))
  ];
  if (!input.playing) parts.push(String(Math.round(Number(input.position) || 0)));
  return parts.join("\u0001");
}

function createDiscordPresence(options) {
  const opts = options || {};
  const platform = opts.platform || process.platform;
  const env = opts.env || process.env;
  const log = typeof opts.log === "function" ? opts.log : function () {};
  const now = typeof opts.now === "function" ? opts.now : Date.now;
  const pid = Number.isInteger(opts.pid) ? opts.pid : process.pid;
  const defaultClientId = parseClientId(opts.defaultClientId);
  const minSendIntervalMs = Number.isFinite(opts.minSendIntervalMs)
    ? Math.max(0, opts.minSendIntervalMs)
    : MIN_SEND_INTERVAL_MS;
  const retryDelayMs = Number.isFinite(opts.retryDelayMs)
    ? Math.max(0, opts.retryDelayMs)
    : RETRY_DELAY_MS;
  const reconnectDelayMs = Number.isFinite(opts.reconnectDelayMs)
    ? Math.max(0, opts.reconnectDelayMs)
    : RECONNECT_DELAY_MS;
  const connectTimeoutMs = Number.isFinite(opts.connectTimeoutMs)
    ? Math.max(50, opts.connectTimeoutMs)
    : CONNECT_TIMEOUT_MS;
  const createConnection =
    typeof opts.createConnection === "function"
      ? opts.createConnection
      : function (socketPath) {
          return net.createConnection(socketPath);
        };
  const fixedPath =
    typeof opts.socketPath === "string" && opts.socketPath
      ? opts.socketPath
      : env && typeof env.VINYL_DISCORD_IPC === "string" && env.VINYL_DISCORD_IPC
        ? env.VINYL_DISCORD_IPC
        : "";

  const statusListeners = new Set();
  let status = { state: "disabled" };

  let enabled = false;
  let clientId = "";
  let desired = null;
  let socket = null;
  let ready = false;
  let connecting = false;
  let destroyed = false;
  let pending = Buffer.alloc(0);
  let nonce = 0;
  let retryTimer = null;
  let sendTimer = null;
  let connectToken = 0;

  let lastSignature = null;
  let lastSentAt = 0;
  let lastSentPosition = 0;
  let lastSentPlaying = false;

  function setStatus(state) {
    const next = { state: String(state || "disabled") };
    if (next.state === status.state) return;
    status = next;
    statusListeners.forEach(function (fn) {
      try {
        fn({ state: status.state });
      } catch (error) {
        /* pendengar tidak boleh merusak proses utama */
      }
    });
  }

  function clearTimer(timer) {
    if (timer) clearTimeout(timer);
    return null;
  }

  function paths() {
    if (fixedPath) return [fixedPath];
    return defaultSocketPaths(platform, env);
  }

  function write(sock, opcode, payload) {
    if (!sock || sock.destroyed || !sock.writable) return false;
    try {
      sock.write(encodeFrame(opcode, payload));
      return true;
    } catch (error) {
      log("warn", "gagal menulis IPC", { message: error && error.message });
      return false;
    }
  }

  function detachSocket() {
    const current = socket;
    socket = null;
    ready = false;
    pending = Buffer.alloc(0);
    if (current) {
      current.removeAllListeners();
      current.on("error", function () {});
      try {
        current.destroy();
      } catch (error) {
        /* soket sudah tertutup */
      }
    }
  }

  function scheduleRetry(delay) {
    if (destroyed || !enabled || !clientId) return;
    if (retryTimer) return;
    retryTimer = setTimeout(function () {
      retryTimer = null;
      if (destroyed || !enabled || !clientId || ready || connecting) return;
      attemptConnect(true);
    }, delay);
    if (retryTimer.unref) retryTimer.unref();
  }

  function candidateList() {
    return paths();
  }

  function attemptConnect(silent) {
    if (destroyed || !enabled || !clientId) return;
    if (connecting || ready) return;
    connecting = true;
    clearTimer(retryTimer);
    retryTimer = null;
    const token = ++connectToken;
    if (!silent) setStatus("connecting");

    const candidates = candidateList();
    let index = 0;

    function finishFailure() {
      if (token !== connectToken) return;
      connecting = false;
      if (destroyed || !enabled || !clientId) return;
      if (!ready) setStatus("not-running");
      scheduleRetry(retryDelayMs);
    }

    function tryNext() {
      if (token !== connectToken) return;
      if (destroyed || !enabled || !clientId) {
        connecting = false;
        return;
      }
      if (ready) {
        connecting = false;
        return;
      }
      if (index >= candidates.length) {
        finishFailure();
        return;
      }
      const path = candidates[index++];
      let settled = false;
      let sock;
      try {
        sock = createConnection(path);
      } catch (error) {
        tryNext();
        return;
      }
      const timer = setTimeout(function () {
        if (settled) return;
        settled = true;
        cleanup();
        try {
          sock.destroy();
        } catch (error) {
          /* abaikan */
        }
        tryNext();
      }, connectTimeoutMs);
      if (timer.unref) timer.unref();

      function cleanup() {
        clearTimeout(timer);
        sock.removeListener("connect", onConnect);
        sock.removeListener("error", onError);
        sock.removeListener("close", onClose);
      }

      function onConnect() {
        if (settled) return;
        settled = true;
        cleanup();
        if (token !== connectToken || destroyed || !enabled || !clientId) {
          try {
            sock.destroy();
          } catch (error) {
            /* abaikan */
          }
          tryNext();
          return;
        }
        connecting = false;
        socket = sock;
        ready = false;
        pending = Buffer.alloc(0);
        sock.on("data", onData);
        sock.on("error", onSocketError);
        sock.on("close", onSocketClose);
        if (!write(sock, OP_HANDSHAKE, { v: 1, client_id: clientId })) {
          handleDisconnect("handshake gagal ditulis");
          return;
        }
        log("info", "terhubung ke IPC Discord", { path: path });
      }

      function onError() {
        if (settled) return;
        settled = true;
        cleanup();
        try {
          sock.destroy();
        } catch (error) {
          /* abaikan */
        }
        tryNext();
      }

      function onClose() {
        if (settled) return;
        settled = true;
        cleanup();
        tryNext();
      }

      sock.on("connect", onConnect);
      sock.on("error", onError);
      sock.on("close", onClose);
    }

    tryNext();
  }

  function onData(chunk) {
    pending = pending.length ? Buffer.concat([pending, chunk]) : Buffer.from(chunk);
    const parsed = decodeFrames(pending);
    if (parsed.invalid) {
      log("warn", "frame IPC Discord tidak valid");
      handleDisconnect("frame tidak valid");
      return;
    }
    pending = parsed.rest;
    parsed.frames.forEach(function (frame) {
      if (frame.opcode === OP_PING) {
        write(socket, OP_PONG, frame.data);
        return;
      }
      if (frame.opcode === OP_CLOSE) {
        handleDisconnect("Discord menutup koneksi");
        return;
      }
      if (frame.opcode !== OP_FRAME || !frame.data || typeof frame.data !== "object") return;
      if (frame.data.evt === "READY") onReady();
    });
  }

  function onSocketError(error) {
    log("warn", "galat soket IPC Discord", { message: error && error.message });
  }

  function onSocketClose() {
    handleDisconnect("soket IPC Discord tertutup");
  }

  function handleDisconnect(reason) {
    if (destroyed) return;
    log("info", "koneksi IPC Discord terputus", { reason: reason || "" });
    detachSocket();
    lastSignature = null;
    clearTimer(sendTimer);
    sendTimer = null;
    if (!enabled || !clientId) return;
    setStatus("connecting");
    scheduleRetry(reconnectDelayMs);
  }

  function onReady() {
    if (ready || !socket) return;
    ready = true;
    lastSignature = null;
    lastSentAt = 0;
    setStatus("connected");
    if (desired) {
      requestSend();
    }
  }

  function flushSend() {
    sendTimer = null;
    if (!ready || !socket || !clientId) return;
    const activity = presenceActivity(desired, now());
    const signature = activitySignature(desired);
    const args = { pid: pid, activity: activity };
    nonce += 1;
    const ok = write(socket, OP_FRAME, {
      cmd: "SET_ACTIVITY",
      args: args,
      nonce: String(nonce)
    });
    if (!ok) {
      handleDisconnect("gagal mengirim activity");
      return;
    }
    lastSignature = signature;
    lastSentAt = now();
    lastSentPosition = desired ? Number(desired.position) || 0 : 0;
    lastSentPlaying = !!(desired && desired.playing);
  }

  function requestSend() {
    if (!ready || !socket) return;
    if (sendTimer) return;
    const wait = Math.max(0, minSendIntervalMs - (now() - lastSentAt));
    if (wait === 0) {
      flushSend();
      return;
    }
    sendTimer = setTimeout(flushSend, wait);
    if (sendTimer.unref) sendTimer.unref();
  }

  function shutdownSocket() {
    connectToken += 1;
    connecting = false;
    detachSocket();
    lastSignature = null;
    clearTimer(retryTimer);
    retryTimer = null;
    clearTimer(sendTimer);
    sendTimer = null;
  }

  function update(raw) {
    if (destroyed) return { state: status.state };
    const payload = raw && typeof raw === "object" ? raw : {};
    const nextEnabled = !!payload.enabled;
    const nextClientId = parseClientId(payload.clientId) || defaultClientId;
    const track = payload.track && typeof payload.track === "object" ? payload.track : null;
    const title = track ? sanitizeText(track.title, 128) : "";
    const nextDesired = title
      ? {
          title: title,
          artist: track ? sanitizeText(track.artist, 128) : "",
          album: track ? sanitizeText(track.album, 128) : "",
          art: track ? sanitizeText(track.art, 256) : "",
          playing: !!payload.isPlaying,
          position: Number.isFinite(Number(payload.position)) ? Math.max(0, Number(payload.position)) : 0,
          duration: Number.isFinite(Number(payload.duration)) ? Math.max(0, Number(payload.duration)) : 0
        }
      : null;
    const previousClientId = clientId;

    enabled = nextEnabled;
    clientId = nextClientId;
    desired = nextDesired;

    if (!enabled) {
      if (socket) {
        if (ready) {
          nonce += 1;
          write(socket, OP_FRAME, {
            cmd: "SET_ACTIVITY",
            args: { pid: pid, activity: null },
            nonce: String(nonce)
          });
        }
        shutdownSocket();
      } else {
        clearTimer(retryTimer);
        retryTimer = null;
        clearTimer(sendTimer);
        sendTimer = null;
      }
      setStatus("disabled");
      return { state: status.state };
    }

    if (!clientId) {
      if (socket) {
        if (ready) {
          nonce += 1;
          write(socket, OP_FRAME, {
            cmd: "SET_ACTIVITY",
            args: { pid: pid, activity: null },
            nonce: String(nonce)
          });
        }
        shutdownSocket();
      } else {
        clearTimer(retryTimer);
        retryTimer = null;
      }
      setStatus("no-client-id");
      return { state: status.state };
    }

    if (clientId !== previousClientId && (socket || connecting || retryTimer)) {
      shutdownSocket();
    }

    if (!socket && !connecting) {
      // Saat percobaan ulang terjadwal, jangan buka percobaan baru setiap
      // pembaruan posisi dari pemutar.
      if (retryTimer) return { state: status.state };
      // Status tetap "not-running" selama percobaan ulang otomatis agar UI
      // tidak berkedip; percobaan pertama menampilkan "connecting".
      const silent = status.state === "not-running" || status.state === "connecting";
      attemptConnect(silent);
      return { state: status.state };
    }

    if (!ready) return { state: status.state };

    if (!desired) {
      if (lastSignature) requestSend();
      return { state: status.state };
    }

    const signature = activitySignature(desired);
    const signatureChanged = signature !== lastSignature;
    let jumped = false;
    if (!signatureChanged && lastSignature != null) {
      if (desired.playing && lastSentPlaying) {
        const elapsed = Math.max(0, (now() - lastSentAt) / 1000);
        const expected = lastSentPosition + elapsed;
        if (Math.abs(desired.position - expected) > SEEK_TOLERANCE_SECONDS) jumped = true;
      }
    }
    if (signatureChanged || jumped) requestSend();
    return { state: status.state };
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    connectToken += 1;
    if (socket && ready) {
      nonce += 1;
      write(socket, OP_FRAME, {
        cmd: "SET_ACTIVITY",
        args: { pid: pid, activity: null },
        nonce: String(nonce)
      });
    }
    enabled = false;
    clientId = "";
    desired = null;
    shutdownSocket();
    statusListeners.clear();
    status = { state: "disabled" };
  }

  function onStatus(fn) {
    if (typeof fn !== "function") return function () {};
    statusListeners.add(fn);
    return function () {
      statusListeners.delete(fn);
    };
  }

  return {
    update: update,
    destroy: destroy,
    onStatus: onStatus,
    status: function () {
      return { state: status.state };
    }
  };
}

module.exports = {
  OP_HANDSHAKE,
  OP_FRAME,
  OP_CLOSE,
  OP_PING,
  OP_PONG,
  sanitizeText,
  parseClientId,
  encodeFrame,
  decodeFrames,
  presenceActivity,
  defaultSocketPaths,
  activitySignature,
  createDiscordPresence
};
