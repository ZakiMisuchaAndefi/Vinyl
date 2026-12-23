// SPDX-License-Identifier: GPL-3.0-or-later
/* ==========================================================================
   media.js — jembatan pemutaran audio
   --------------------------------------------------------------------------
   Player aplikasi memakai satu objek "audio" (elemen HTMLAudioElement).
   Modul ini menyediakan objek serupa yang bisa memutar dari dua mesin:

   1. elemen <audio> biasa (file lokal, blob, URL http) — seperti sebelumnya;
   2. pemutar YouTube resmi (IFrame API) untuk lagu YouTube.

   Mesin kedua dipakai karena YouTube memblokir permintaan video dari IP
   datacenter (Vercel). Dengan IFrame API, audio diambil langsung oleh browser
   pengguna lewat pemutar resmi YouTube, sehingga tidak ada batas ~1 MB dan
   tidak bergantung pada resolver di server.
   ========================================================================== */

(function (AM) {
  "use strict";

  const API_SRC = "https://www.youtube.com/iframe_api";
  const SCHEME = "yt:";
  const TICK_MS = 250;
  const HOST_ID = "ytEngine";
  const PLAYER_ID = "ytEnginePlayer";

  let apiPromise = null;

  function loadApi() {
    if (window.YT && typeof window.YT.Player === "function") return Promise.resolve();
    if (apiPromise) return apiPromise;

    apiPromise = new Promise((resolve, reject) => {
      let settled = false;
      let timer = 0;

      const finish = (error) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        if (error) {
          apiPromise = null;
          reject(error);
        } else {
          resolve();
        }
      };

      const previous = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = function () {
        try {
          if (typeof previous === "function") previous();
        } catch (error) {
          /* Abaikan callback milik pihak lain. */
        }
        finish();
      };

      timer = window.setTimeout(() => finish(new Error("YouTube IFrame API timeout")), 15000);

      const script = document.createElement("script");
      script.src = API_SRC;
      script.async = true;
      script.onerror = () => finish(new Error("Gagal memuat YouTube IFrame API"));
      document.head.appendChild(script);
    });

    return apiPromise;
  }

  function ensureHost() {
    let player = document.getElementById(PLAYER_ID);
    if (player) return player;

    let host = document.getElementById(HOST_ID);
    if (!host) {
      host = document.createElement("div");
      host.id = HOST_ID;
      host.setAttribute("aria-hidden", "true");
      // Tetap berada di dalam viewport dengan opacity nyaris nol agar Chromium/Edge
      // tidak memblokir atau men-throttle pemutar iframe yang berada di luar layar.
      host.style.cssText =
        "position:fixed;left:0;bottom:0;width:200px;height:112px;" +
        "opacity:0.001;overflow:hidden;pointer-events:none;border:0;z-index:-1;";
      document.body.appendChild(host);
    }

    player = document.createElement("div");
    player.id = PLAYER_ID;
    host.appendChild(player);
    return player;
  }

  function isYoutubeSource(value) {
    return String(value || "").indexOf(SCHEME) === 0;
  }

  class MediaEngine {
    constructor(element) {
      this.element = element;
      // Dua rute elemen (lihat audiolab.js): elemen asli tidak pernah
      // menempel graf Web Audio (dipakai FLAC lintas-origin & bawaan);
      // elemen kedua dibuat saat graf diminta dan selalu menempel graf.
      this.directElement = element;
      this.boundElements = new WeakSet();
      this.preservesPitchValue = true;
      this.handlers = new Map();

      this.mode = "audio";
      this._src = "";

      this.player = null;
      this.playerReady = false;
      this.playerPromise = null;
      this.videoId = "";
      this.pendingSeek = null;
      this.pendingPlay = false;
      this.playWaiters = [];
      this.state = -1;

      this.volumeValue = 0.8;
      this.mutedValue = false;
      this.rate = 1;

      this.ticker = 0;
      this.playRetryTimer = 0;
      this.lastDuration = 0;
      this.metaEmitted = false;
      this.loadToken = 0;
      // Menandai bahwa video YouTube saat ini sudah benar-benar PLAYING.
      // Event ENDED dari video lama yang datang terlambat harus diabaikan.
      this.videoStarted = false;

      this.bindElement();
    }

    /* ---------------------------------------------------------------- event */

    bindElement() {
      const types = [
        "play",
        "playing",
        "pause",
        "ended",
        "waiting",
        "error",
        "progress",
        "timeupdate",
        "durationchange",
        "loadedmetadata",
        "canplay",
        "loadeddata"
      ];

      // Simpan handler per tipe agar elemen kedua bisa menempel listener
      // yang sama tanpa risiko dobel.
      if (!this.elementHandlers) {
        this.elementHandlers = new Map();
        types.forEach((type) => {
          this.elementHandlers.set(
            type,
            (event) => {
              if (this.mode !== "audio") return;
              if (type === "durationchange" || type === "loadedmetadata" || type === "loadeddata") {
                const value = Number(this.element.duration);
                if (Number.isFinite(value) && value > 0) this.lastDuration = value;
              }
              this.emit(type, event);
            }
          );
        });
      }

      const element = this.element;
      if (this.boundElements.has(element)) return;
      this.boundElements.add(element);
      this.elementHandlers.forEach((handler, type) => {
        element.addEventListener(type, handler);
      });
    }

    addEventListener(type, handler) {
      if (typeof handler !== "function") return;
      if (!this.handlers.has(type)) this.handlers.set(type, new Set());
      this.handlers.get(type).add(handler);
    }

    removeEventListener(type, handler) {
      const set = this.handlers.get(type);
      if (set) set.delete(handler);
    }

    emit(type, detail) {
      const set = this.handlers.get(type);
      if (!set || !set.size) return;
      Array.from(set).forEach((handler) => {
        try {
          handler(detail);
        } catch (error) {
          console.error("[media] listener error:", error);
        }
      });
    }

    /* ---------------------------------------------------------------- sumber */

    // Elemen kedua untuk rute graf Web Audio. Dibuat sekali, tidak perlu
    // di-DOM karena <audio> tetap memutar walau terlepas dari dokumen.
    routedElement() {
      if (this._routedElement) return this._routedElement;
      const element = document.createElement("audio");
      element.preload = "metadata";
      element.setAttribute("data-vinyl-routed", "1");
      this._routedElement = element;
      return element;
    }

    // Tukar elemen aktif. Dipanggil AM.AudioLab.prepare() di antara lagu,
    // sebelum audio.src disetel, jadi tidak ada pemutaran yang terpotong.
    // `options.crossOrigin` menyalakan mode CORS untuk sumber lintas-origin
    // yang mengizinkan Web Audio; atribut harus disetel sebelum src.
    useRouted(routed, options) {
      const target = routed ? this.routedElement() : this.directElement;
      const crossOrigin = !!(options && options.crossOrigin);
      try {
        if (crossOrigin) target.crossOrigin = "anonymous";
        else target.crossOrigin = null;
      } catch (error) {
        /* Atribut crossOrigin tidak didukung; rute tetap dicoba. */
      }
      if (target === this.element) return this.element;

      const previous = this.element;
      try {
        previous.pause();
        previous.removeAttribute("src");
        previous.load();
      } catch (error) {
        /* Abaikan. */
      }

      // Salin properti pemutaran ke elemen baru.
      try {
        target.volume = previous.volume;
        target.muted = previous.muted;
        target.playbackRate = previous.playbackRate || 1;
      } catch (error) {
        /* Abaikan. */
      }
      if (typeof target.webkitPreservesPitch !== "undefined") {
        try {
          target.webkitPreservesPitch = previous.webkitPreservesPitch;
        } catch (error) {
          /* Abaikan. */
        }
      }
      target.preload = previous.preload || "metadata";

      this.element = target;
      this.bindElement();
      return target;
    }

    get src() {
      return this._src;
    }

    set src(value) {
      const text = String(value || "");
      this._src = text;

      if (isYoutubeSource(text)) {
        this.enterYoutube(text.slice(SCHEME.length));
        return;
      }

      this.exitYoutube();
      this.mode = "audio";
      this.element.src = text;
      this.applyElementRate();
      this.applyPreservesPitch();
    }

    getAttribute(name) {
      if (name === "src") return this._src || this.element.getAttribute("src") || "";
      return this.element.getAttribute(name);
    }

    removeAttribute(name) {
      if (name !== "src") {
        this.element.removeAttribute(name);
        return;
      }

      this._src = "";
      if (this.mode === "youtube") {
        this.stopTicker();
        window.clearTimeout(this.playRetryTimer);
        this.pendingPlay = false;
        this.pendingSeek = null;
        this.videoId = "";
        this.videoStarted = false;
        this.metaEmitted = false;
        this.lastDuration = 0;
        this.loadToken += 1;
        if (this.playerReady && this.player) {
          try {
            this.player.stopVideo();
          } catch (error) {
            /* Abaikan. */
          }
        }
        return;
      }

      this.element.removeAttribute("src");
    }

    load() {
      if (this.mode === "youtube") return;
      this.element.load();
      // Chrome mengembalikan playbackRate ke defaultPlaybackRate saat
      // berkas baru dimuat — pastikan kecepatan pilihan pengguna kembali.
      this.applyElementRate();
    }

    // Terapkan kecepatan tersimpan ke elemen (mode audio).
    applyElementRate() {
      if (this.mode === "youtube" || this.rate === 1) return;
      try {
        this.element.defaultPlaybackRate = this.rate;
        this.element.playbackRate = this.rate;
      } catch (error) {
        /* Abaikan. */
      }
    }

    get preservesPitch() {
      if (this.mode !== "youtube") {
        if (typeof this.element.preservesPitch === "boolean") return this.element.preservesPitch;
        return this.preservesPitchValue;
      }
      return this.preservesPitchValue;
    }

    set preservesPitch(value) {
      this.preservesPitchValue = value !== false;
      this.applyPreservesPitch();
    }

    applyPreservesPitch() {
      if (this.mode === "youtube") return;
      const value = this.preservesPitchValue;
      try {
        if ("preservesPitch" in this.element) this.element.preservesPitch = value;
        if ("webkitPreservesPitch" in this.element) this.element.webkitPreservesPitch = value;
      } catch (error) {
        /* Abaikan. */
      }
    }

    enterYoutube(rawId) {
      const id = String(rawId || "").trim();
      if (!/^[A-Za-z0-9_-]{11}$/.test(id)) {
        this.emit("error", new Error("ID video YouTube tidak valid"));
        return;
      }

      this.mode = "youtube";
      this.videoId = id;
      this.videoStarted = false;
      this.lastDuration = 0;
      this.metaEmitted = false;
      this.state = -1;
      this.pendingSeek = null;
      this.loadToken += 1;
      const token = this.loadToken;

      try {
        this.element.pause();
        this.element.removeAttribute("src");
        this.element.load();
      } catch (error) {
        /* Abaikan. */
      }

      this.ensurePlayer()
        .then(() => {
          if (this.loadToken !== token) return;
          this.applyVolume();
          if (this.pendingPlay && typeof this.player.loadVideoById === "function") {
            this.player.loadVideoById({ videoId: id });
          } else {
            this.player.cueVideoById({ videoId: id });
          }
          this.afterReady();
          this.schedulePlayRetry(token);
        })
        .catch((error) => {
          if (this.loadToken !== token) return;
          this.emit("error", error);
        });
    }

    // playVideo() bisa diabaikan YouTube bila dipanggil sebelum video siap.
    // Coba ulang beberapa kali selama lagu masih ingin diputar.
    schedulePlayRetry(token, attempt) {
      const round = Number(attempt) || 0;
      window.clearTimeout(this.playRetryTimer);
      this.playRetryTimer = window.setTimeout(() => {
        if (this.loadToken !== token || !this.pendingPlay) return;
        if (this.state === 1 || this.state === 3) return;
        if (!this.playerReady || !this.player) return;
        try {
          this.player.playVideo();
        } catch (error) {
          /* Abaikan. */
        }
        if (round < 3) this.schedulePlayRetry(token, round + 1);
      }, 400);
    }

    exitYoutube() {
      this.stopTicker();
      window.clearTimeout(this.playRetryTimer);
      this.pendingPlay = false;
      this.pendingSeek = null;
      this.videoId = "";
      this.videoStarted = false;
      this.metaEmitted = false;
      this.loadToken += 1;
      if (this.playerReady && this.player) {
        try {
          this.player.stopVideo();
        } catch (error) {
          /* Abaikan. */
        }
      }
    }

    /* --------------------------------------------------------------- pemutar */

    ensurePlayer() {
      if (this.playerReady && this.player) return Promise.resolve(this.player);
      if (this.playerPromise) return this.playerPromise;

      this.playerPromise = loadApi()
        .then(
          () =>
            new Promise((resolve, reject) => {
              const host = ensureHost();
              let settled = false;
              const timer = window.setTimeout(() => {
                if (settled) return;
                settled = true;
                reject(new Error("YouTube player timeout"));
              }, 20000);

              const done = () => {
                if (settled) return;
                settled = true;
                window.clearTimeout(timer);
                resolve(this.player);
              };

              this.player = new window.YT.Player(host, {
                width: 320,
                height: 180,
                playerVars: {
                  autoplay: 0,
                  controls: 0,
                  disablekb: 1,
                  fs: 0,
                  playsinline: 1,
                  rel: 0,
                  modestbranding: 1,
                  origin: window.location.origin
                },
                events: {
                  onReady: () => {
                    this.playerReady = true;
                    this.applyVolume();
                    done();
                    this.afterReady();
                  },
                  onStateChange: (event) => this.handleState(event && event.data),
                  onError: (event) => this.handlePlayerError(event)
                }
              });
            })
        )
        .catch((error) => {
          this.playerPromise = null;
          this.playerReady = false;
          throw error;
        });

      return this.playerPromise;
    }

    afterReady() {
      if (!this.playerReady || !this.player) return;
      this.applyVolume();

      // Kecepatan yang disetel sebelum pemutar siap harus diterapkan.
      if (this.rate !== 1) {
        try {
          this.player.setPlaybackRate(this.rate);
        } catch (error) {
          /* Abaikan. */
        }
      }

      if (this.pendingSeek != null) {
        const target = this.pendingSeek;
        this.pendingSeek = null;
        try {
          this.player.seekTo(target, true);
        } catch (error) {
          /* Abaikan. */
        }
      }

      if (this.pendingPlay) this.player.playVideo();
    }

    handleState(state) {
      if (this.mode !== "youtube") return;
      this.state = state;
      const YT = window.YT || {};
      const S = YT.PlayerState || {};

      if (state === S.PLAYING) {
        this.pendingPlay = false;
        this.videoStarted = true;
        window.clearTimeout(this.playRetryTimer);
        const duration = this.readDuration();
        if (duration > 0) this.lastDuration = duration;
        this.applyVolume();
        this.emitMetadata();
        this.emit("play", { state });
        this.emit("playing", { state });
        this.emit("progress", { state });
        this.startTicker();
        this.flushPlayWaiters();
        return;
      }

      if (state === S.PAUSED) {
        this.stopTicker();
        this.emit("pause", { state });
        return;
      }

      if (state === S.ENDED) {
        // Abaikan ENDED dari video sebelumnya yang datang setelah video baru
        // di-cue, dan cegah event ENDED ganda memajukan dua lagu.
        if (!this.videoStarted) return;
        this.videoStarted = false;
        this.stopTicker();
        this.emit("ended", { state });
        return;
      }

      if (state === S.BUFFERING) {
        this.emit("waiting", { state });
        return;
      }

      if (state === S.CUED) {
        const duration = this.readDuration();
        if (duration > 0) this.lastDuration = duration;
        this.emitMetadata();
        this.afterReady();
      }
    }

    handlePlayerError(event) {
      // Error dari pemutar YouTube lama tidak boleh menandai lagu audio/lagu
      // YouTube berikutnya sebagai gagal.
      if (this.mode !== "youtube") return;
      try {
        const data =
          this.player && typeof this.player.getVideoData === "function"
            ? this.player.getVideoData()
            : null;
        const current = data && data.video_id ? String(data.video_id) : "";
        if (current && this.videoId && current !== this.videoId) return;
      } catch (error) {
        /* Abaikan; tetap laporkan error pemutar. */
      }
      this.stopTicker();
      this.pendingPlay = false;
      window.clearTimeout(this.playRetryTimer);
      this.flushPlayWaiters();
      const code = event && event.data;
      const messages = {
        2: "ID video YouTube tidak valid",
        5: "Pemutar HTML5 tidak didukung browser ini",
        100: "Video tidak ditemukan atau bersifat privat",
        101: "Pemilik video melarang pemutaran di situs lain",
        150: "Pemilik video melarang pemutaran di situs lain"
      };
      this.emit("error", new Error(messages[code] || "Gagal memutar video YouTube (" + code + ")"));
    }

    readDuration() {
      if (!this.playerReady || !this.player) return 0;
      try {
        const value = Number(this.player.getDuration());
        return Number.isFinite(value) && value > 0 ? value : 0;
      } catch (error) {
        return 0;
      }
    }

    emitMetadata() {
      if (this.metaEmitted) return;
      this.metaEmitted = true;
      this.emit("durationchange", {});
      this.emit("loadedmetadata", {});
    }

    flushPlayWaiters() {
      if (!this.playWaiters.length) return;
      const waiters = this.playWaiters.slice();
      this.playWaiters = [];
      waiters.forEach((resolve) => resolve());
    }

    startTicker() {
      if (this.ticker) return;
      this.ticker = window.setInterval(() => {
        if (this.mode !== "youtube" || !this.playerReady || !this.player) return;
        this.emit("timeupdate", {});
        this.emit("progress", {});
      }, TICK_MS);
    }

    stopTicker() {
      if (!this.ticker) return;
      window.clearInterval(this.ticker);
      this.ticker = 0;
    }

    /* -------------------------------------------------------------- kontrol */

    play() {
      if (this.mode !== "youtube") return this.element.play();

      this.pendingPlay = true;
      const token = this.loadToken;

      const attempt = () => {
        if (this.loadToken !== token) return;
        if (!this.playerReady || !this.player || !this.videoId) return;
        this.player.playVideo();
      };

      if (this.playerReady) attempt();
      else
        this.ensurePlayer()
          .then(attempt)
          .catch((error) => this.emit("error", error));

      return new Promise((resolve) => {
        const timer = window.setTimeout(() => {
          this.playWaiters = this.playWaiters.filter((item) => item !== done);
          resolve();
        }, 5000);

        const done = () => {
          window.clearTimeout(timer);
          resolve();
        };

        this.playWaiters.push(done);
      });
    }

    pause() {
      this.pendingPlay = false;
      window.clearTimeout(this.playRetryTimer);
      if (this.mode === "youtube") {
        if (this.playerReady && this.player) {
          try {
            this.player.pauseVideo();
          } catch (error) {
            /* Abaikan. */
          }
        }
        return;
      }
      this.element.pause();
    }

    get currentTime() {
      if (this.mode !== "youtube") return Number(this.element.currentTime) || 0;
      if (this.playerReady && this.player) {
        try {
          return Number(this.player.getCurrentTime()) || 0;
        } catch (error) {
          return 0;
        }
      }
      return Number(this.pendingSeek) || 0;
    }

    set currentTime(value) {
      const seconds = Math.max(0, Number(value) || 0);
      if (this.mode !== "youtube") {
        this.element.currentTime = seconds;
        return;
      }
      if (this.playerReady && this.player) {
        try {
          this.player.seekTo(seconds, true);
        } catch (error) {
          /* Abaikan. */
        }
        this.pendingSeek = null;
        return;
      }
      this.pendingSeek = seconds;
    }

    get paused() {
      if (this.mode !== "youtube") return !!this.element.paused;
      const YT = window.YT || {};
      const S = YT.PlayerState || {};
      return this.state !== S.PLAYING;
    }

    get duration() {
      if (this.mode !== "youtube") return Number(this.element.duration) || 0;
      const value = this.readDuration();
      if (value > 0) this.lastDuration = value;
      return this.lastDuration;
    }

    get buffered() {
      if (this.mode !== "youtube") return this.element.buffered;

      const duration = this.duration;
      let fraction = 0;
      if (this.playerReady && this.player && typeof this.player.getVideoLoadedFraction === "function") {
        fraction = Number(this.player.getVideoLoadedFraction()) || 0;
      }
      fraction = Math.max(0, Math.min(1, fraction));

      if (!duration) return { length: 0, end: () => 0 };
      return { length: 1, end: () => fraction * duration };
    }

    get volume() {
      if (this.mode !== "youtube") return Number(this.element.volume);
      return this.volumeValue;
    }

    set volume(value) {
      this.volumeValue = Math.max(0, Math.min(1, Number(value) || 0));
      if (this.mode !== "youtube") {
        this.element.volume = this.volumeValue;
        return;
      }
      this.applyVolume();
    }

    get muted() {
      if (this.mode !== "youtube") return !!this.element.muted;
      return this.mutedValue;
    }

    set muted(value) {
      this.mutedValue = !!value;
      if (this.mode !== "youtube") {
        this.element.muted = this.mutedValue;
        return;
      }
      this.applyVolume();
    }

    get playbackRate() {
      if (this.mode !== "youtube") return Number(this.element.playbackRate) || 1;
      return this.rate;
    }

    set playbackRate(value) {
      const rate = Number(value) || 1;
      this.rate = rate;
      if (this.mode !== "youtube") {
        try {
          this.element.defaultPlaybackRate = rate;
          this.element.playbackRate = rate;
        } catch (error) {
          /* Abaikan. */
        }
        return;
      }
      if (this.playerReady && this.player) {
        try {
          this.player.setPlaybackRate(rate);
        } catch (error) {
          /* Abaikan. */
        }
      }
    }

    get preload() {
      return this.element.preload;
    }

    set preload(value) {
      this.element.preload = value;
    }

    applyVolume() {
      if (!this.playerReady || !this.player) return;
      try {
        this.player.setVolume(Math.round(this.volumeValue * 100));
        if (this.mutedValue) this.player.mute();
        else this.player.unMute();
      } catch (error) {
        /* Abaikan. */
      }
    }
  }

  AM.Media = {
    create(element) {
      const engine = new MediaEngine(element || document.getElementById("audio"));
      AM.Media.instance = engine;
      return engine;
    },
    isYoutubeSource,
    /** Buang pemutar YouTube (dipakai saat halaman dibongkar). */
    destroy(engine) {
      if (!engine) return;
      try {
        engine.stopTicker();
        if (engine.player && typeof engine.player.destroy === "function") engine.player.destroy();
      } catch (error) {
        /* Abaikan. */
      }
    }
  };
})(window.AM = window.AM || {});
