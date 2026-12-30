// SPDX-License-Identifier: GPL-3.0-or-later
/* ==========================================================================
   app.js — bootstrap, router, aksi UI, impor, playlist, pengaturan
   ========================================================================== */

(function (AM) {
  "use strict";

  const U = AM.Utils;
  const L = AM.Library;
  const O = AM.Online;
  const P = AM.Player;
  const UI = AM.UI;

  function T(text, vars) {
    return AM.I18n && typeof AM.I18n.t === "function" ? AM.I18n.t(text, vars) : text;
  }

  const KNOWN_ROUTES = new Set([
    "home",
    "browse",
    "radio",
    "recent",
    "top",
    "wrapped",
    "modules",
    "settings",
    "artists",
    "albums",
    "songs",
    "favorites",
    "search",
    "album",
    "artist",
    "playlist",
    "genre",
    "notfound"
  ]);

  const KEYED_ROUTES = new Set(["album", "artist", "playlist", "genre"]);
  const NAV_FOR_ROUTE = {
    home: "home",
    browse: "browse",
    radio: "radio",
    recent: "recent",
    top: "top",
    wrapped: "wrapped",
    modules: "modules",
    settings: "settings",
    artists: "artists",
    albums: "albums",
    songs: "songs",
    favorites: "favorites",
    album: "albums",
    artist: "artists",
    genre: "browse"
  };

  // Pilihan format streaming. Nama tombol tetap ramah awam; detail format
  // dijelaskan di baris keterangan dan tooltip.
  const STREAM_FORMATS = [
    { id: "low", label: "Hemat", hint: "OPUS 70 kbps · 48 kHz" },
    { id: "medium", label: "Standar", hint: "OPUS 160 kbps · 48 kHz" },
    { id: "high", label: "Tinggi", hint: "AAC/OPUS hingga 256 kbps" },
    { id: "flac", label: "FLAC", hint: "Lossless via katalog Tracks" }
  ];

  const DOWNLOAD_QUALITIES = [
    { id: "low", label: "Hemat", hint: "OPUS sekitar 50 kbps" },
    { id: "medium", label: "Standar", hint: "OPUS sekitar 70 kbps" },
    { id: "high", label: "Tinggi", hint: "OPUS/AAC hingga 160 kbps" },
    { id: "best", label: "Terbaik", hint: "audio sumber" },
    { id: "flac", label: "FLAC", hint: "lossless dari katalog Tracks" }
  ];

  function qualitySegmented(action, current, extra, qualities) {
    const list = qualities || DOWNLOAD_QUALITIES;
    return (
      '<div class="segmented segmented--wrap">' +
      list.map(
        (quality) =>
          '<button class="segmented__btn' +
          (quality.id === current ? " is-active" : "") +
          '" type="button" data-action="' +
          action +
          '" data-value="' +
          quality.id +
          '" title="' +
          quality.hint +
          '">' +
          quality.label +
          "</button>"
      ).join("") +
      (extra || "") +
      "</div>"
    );
  }

  const els = {};
  let lastAnalyticsPath = "";
  const state = {
    booted: false,
    currentRoute: null,
    viewTitle: "Dengarkan Sekarang",
    history: [],
    historyIndex: 0,
    queueOpen: false,
    queueNotificationUnread: false,
    dragDepth: 0,
    activeImportModal: null,
    importJob: null,
    importPlaylistId: "",
    suppressRefresh: false,
    blockedNotified: false,
    searchTimer: 0,
    searchOnlineTimer: 0,
    lyricsOpen: false,
    lyricsActiveIndex: -1,
    lyricsRequestToken: 0,
    lyricsLoadingTrackId: "",
    lyricsFailedTrackId: "",
    lyricsSearchedTrackIds: new Set(),
    lyricsUserScrollUntil: 0,
    lyricsScrollTimer: 0,
    lyricsScrollFrame: 0,
    lyricsScrollLastTime: 0,
    youtubeErrorToast: null,
    nowPlayingOpen: false,
    nowPlayingCloseTimer: 0,
    settingsFocusTarget: "",
    lastTimeDetail: null,
    desktopUpdate: {
      status: "idle",
      version: "",
      percent: 0,
      message: ""
    },
    desktopUpdateSilent: false
  };

  // PWA: simpan event pemasangan agar bisa dipicu dari Pengaturan → Tentang.
  let installPrompt = null;

  window.addEventListener("beforeinstallprompt", function (event) {
    event.preventDefault();
    installPrompt = event;
    // Kalau Pengaturan sudah terbuka, tampilkan tombol "Pasang" tanpa reload.
    if (state.currentRoute && state.currentRoute.name === "settings") {
      refreshView({ keepScroll: true });
    }
  });

  window.addEventListener("appinstalled", function () {
    installPrompt = null;
    // Baris "Pasang aplikasi" langsung berubah jadi status terpasang.
    if (state.currentRoute && state.currentRoute.name === "settings") {
      refreshView({ keepScroll: true });
    }
  });

  /* ------------------------------------------------------------------------
     Helper
     ------------------------------------------------------------------------ */

  function $(selector, root) {
    return (root || document).querySelector(selector);
  }

  function $$(selector, root) {
    return Array.from((root || document).querySelectorAll(selector));
  }

  function icon(name, className) {
    return U.svgIcon(name, className);
  }

  function toast(message, options) {
    return UI.toast(message, options);
  }

  // Path internal yang sedang ditampilkan, mis. "/settings/pemutaran?tab=audio".
  function currentPath() {
    return location.pathname + location.search;
  }

  function normalizePath(value) {
    const raw = String(value == null ? "" : value).trim();
    if (!raw) return "/home";

    // Terima sisa format hash lama (#/home) agar tautan lama tetap berfungsi.
    const input = raw.startsWith("#/") ? raw.slice(1) : raw;
    let url;
    try {
      url = new URL(input, location.origin);
    } catch (error) {
      return "/home";
    }
    // Hanya izinkan path di origin sendiri.
    if (url.origin !== location.origin) return "/home";

    // /index.html (mis. dari bookmark lama atau cache) dibuka sebagai /home.
    if (url.pathname === "/index.html") return "/home" + url.search;

    const pathname = !url.pathname || url.pathname === "/" ? "/home" : url.pathname;
    return pathname + url.search;
  }

  function parsePath(value) {
    const raw = String(value || "/").split("#")[0];
    const queryIndex = raw.indexOf("?");
    const pathPart = (queryIndex >= 0 ? raw.slice(0, queryIndex) : raw) || "/";
    const queryPart = queryIndex >= 0 ? raw.slice(queryIndex + 1) : "";
    let segments;
    try {
      segments = pathPart.split("/").filter(Boolean).map((part) => decodeURIComponent(part));
    } catch (error) {
      segments = pathPart.split("/").filter(Boolean);
    }

    const query = {};
    try {
      new URLSearchParams(queryPart).forEach((value, key) => {
        query[key] = value;
      });
    } catch (error) {
      /* Query tidak valid — abaikan. */
    }

    const requested = segments[0] || "home";
    const name = KNOWN_ROUTES.has(requested) ? requested : "notfound";
    const params = {};
    if (KEYED_ROUTES.has(name) && segments.length > 1) {
      params.key = segments.slice(1).join("/");
    }

    // Halaman detail Pengaturan: /settings/pemutaran -> params.section.
    if (name === "settings" && segments.length > 1) {
      params.section = segments[1];
    }

    return { name, params, query, raw: pathPart };
  }

  function buildPath(route, query) {
    const name = route.name || "home";
    let path = "/" + name;
    if (KEYED_ROUTES.has(name) && route.params && route.params.key != null) {
      path += "/" + encodeURIComponent(route.params.key);
    }
    const params = new URLSearchParams();
    Object.keys(query || {}).forEach((key) => {
      const value = query[key];
      if (value !== undefined && value !== null && String(value) !== "") {
        params.set(key, String(value));
      }
    });
    const queryString = params.toString();
    if (queryString) path += "?" + queryString;
    return path;
  }

  function routePath(route) {
    return buildPath(route, route.query || {});
  }

  function cacheElements() {
    els.sidebar = $("#sidebar");
    els.sidebarScrim = $("#sidebarScrim");
    els.sidebarClose = $("#sidebarClose");
    els.sidebarSearch = $("#sidebarSearch");
    els.sidebarPlaylists = $("#sidebarPlaylists");
    els.sidebarPickYouTube = $("#sidebarPickYouTube");
    els.sidebarImportPlaylist = $("#sidebarImportPlaylist");
    els.sidebarNewPlaylist = $("#sidebarNewPlaylist");
    els.sidebarImport = $("#sidebarImport");
    els.storageInfo = $("#storageInfo");
    els.menuBtn = $("#menuBtn");
    els.backBtn = $("#backBtn");
    els.forwardBtn = $("#forwardBtn");
    els.desktopTitlebar = $("#desktopTitlebar");
    els.desktopTitlebarTitle = $("#desktopTitlebarTitle");
    els.topbar = $(".topbar");
    els.topbarTitle = $("#topbarTitle");
    els.topbarSearch = $("#topbarSearch");
    els.topbarQueue = $("#topbarQueue");
    els.topbarImport = $("#topbarImport");
    els.topbarProfile = $("#topbarProfile");
    els.themeToggle = $("#themeToggle");
    els.view = $("#view");
    els.audio = $("#audio");

    els.player = $("#player");
    els.playerArt = $("#playerArt");
    els.playerArtButton = $("#playerArtButton");
    els.playerTitle = $("#playerTitle");
    els.playerArtist = $("#playerArtist");
    els.playerFormat = $("#playerFormat");
    els.playerLike = $("#playerLike");
    els.playerDownload = $("#playerDownload");
    els.btnShuffle = $("#btnShuffle");
    els.btnPrev = $("#btnPrev");
    els.btnPlay = $("#btnPlay");
    els.btnNext = $("#btnNext");
    els.btnRepeat = $("#btnRepeat");
    els.repeatOneBadge = $("#repeatOneBadge");
    els.curTime = $("#curTime");
    els.durTime = $("#durTime");
    els.seek = $("#seek");
    els.seekFill = $("#seekFill");
    els.seekBuffer = $("#seekBuffer");
    els.seekThumb = $("#seekThumb");
    els.volume = $("#volume");
    els.volumeFill = $("#volumeFill");
    els.volumeThumb = $("#volumeThumb");
    els.btnMute = $("#btnMute");
    els.btnSleep = $("#btnSleep");
    els.sleepTime = $("#sleepTime");
    els.btnQueue = $("#btnQueue");

    els.queuePanel = $("#queuePanel");
    els.queueBody = $("#queueBody");
    els.queueClose = $("#queueClose");
    els.queueClear = $("#queueClear");
    els.queueCount = $("#queueCount");

    els.lyricsPanel = $("#lyricsPanel");
    els.lyricsBody = $("#lyricsBody");
    els.lyricsTitle = $("#lyricsTitle");
    els.lyricsMeta = $("#lyricsMeta");
    els.lyricsArtist = $("#lyricsArtist");
    els.lyricsHint = $("#lyricsHint");
    els.btnLyrics = $("#btnLyrics");
    els.topbarLyrics = $("#topbarLyrics");
    els.nowPlaying = $("#nowPlaying");
    els.npBackdrop = $("#npBackdrop");
    els.npArt = $("#npArt");
    els.npTitle = $("#npTitle");
    els.npArtist = $("#npArtist");
    els.npAlbum = $("#npAlbum");
    els.npFormat = $("#npFormat");
    els.npFormatDetail = $("#npFormatDetail");
    els.npContext = $("#npContext");
    els.npClose = $("#npClose");
    els.npExpand = $("#npExpand");
    els.npLike = $("#npLike");
    els.npShuffle = $("#npShuffle");
    els.npPrev = $("#npPrev");
    els.npPlay = $("#npPlay");
    els.npNext = $("#npNext");
    els.npRepeat = $("#npRepeat");
    els.npRepeatOne = $("#npRepeatOne");
    els.npSeek = $("#npSeek");
    els.npCurTime = $("#npCurTime");
    els.npDurTime = $("#npDurTime");

    els.modalRoot = $("#modalRoot");
    els.menuRoot = $("#menuRoot");
    els.toasts = $("#toasts");
    els.dropOverlay = $("#dropOverlay");
    els.fileInput = $("#fileInput");
    els.folderInput = $("#folderInput");
    els.backupInput = $("#backupInput");
  }

  /* ------------------------------------------------------------------------
     Boot
     ------------------------------------------------------------------------ */

  async function boot() {
    if (state.booted) return;
    state.booted = true;
    cacheElements();
    bindChrome();
    bindDelegatedActions();
    bindKeyboard();
    bindPlayerEvents();
    bindOnlineEvents();
    bindHomeEvents();
    bindPlayerControls();
    initHistory();

    if (els.view) {
      els.view.innerHTML =
        '<div class="page"><div class="empty"><span class="empty__icon">' +
        icon("music") +
        '</span><h2>Menyiapkan Vinyl…</h2><p>Memuat koleksi, antrean, dan pengaturanmu.</p></div></div>';
    }

    try {
      await L.init();
    } catch (error) {
      console.error("[app] gagal memuat perpustakaan:", error);
      toast("Gagal memuat perpustakaan. Coba muat ulang halaman.", { type: "error", duration: 8000 });
    }

    if (AM.I18n && typeof AM.I18n.hydrate === "function") {
      AM.I18n.hydrate(L.getSetting("language", null));
    }
    if (AM.I18n && typeof AM.I18n.onChange === "function") {
      AM.I18n.onChange(function () {
        renderSidebarPlaylists();
        updateDocumentTitle();
        syncPlayerBar(P.getState());
        if (state.booted && state.currentRoute) refreshView({ keepScroll: true });
      });
    }

    initDesktopTitlebar();
    applyTheme(L.getSetting("theme", "dark"), false);
    P.init();
    if (AM.Lossless && typeof AM.Lossless.warm === "function") {
      AM.Lossless.warm();
    }
    if (AM.Youtube && typeof AM.Youtube.checkLocalResolver === "function") {
      AM.Youtube.checkLocalResolver().then((available) => {
        if (!available) {
          toast("Layanan YouTube tidak tersedia saat ini. Beberapa lagu mungkin tidak bisa diputar.", {
            icon: "info",
            duration: 9000
          });
        }
      });
    }
    renderSidebarPlaylists();
    updateStorageInfo();
    renderRoute({ focusSearch: true });
    registerServiceWorker();
    initDesktopUpdates();
    if (AM.Presence && typeof AM.Presence.init === "function") {
      AM.Presence.init();
      if (typeof AM.Presence.onStatus === "function") {
        AM.Presence.onStatus(function () {
          syncSettingsControls();
        });
      }
    }
    if (AM.ModuleAutoStart && typeof AM.ModuleAutoStart.start === "function") {
      // Tidak ditunggu: boot aplikasi tidak boleh tertahan sandbox modul.
      AM.ModuleAutoStart.start().catch(function (error) {
        console.warn("[modul] auto-start gagal:", (error && error.message) || error);
      });
    }

    // Intro pertama hanya muncul sekali; setelah selesai nama dipakai Beranda.
    if (AM.Onboarding && typeof AM.Onboarding.init === "function") {
      AM.Onboarding.init({
        onComplete: function () {
          const route = state.currentRoute && state.currentRoute.name;
          if (route === "home" || route === "settings") {
            refreshView({ keepScroll: true });
          }
        },
        onThemeSelect: function (theme) {
          applyTheme(theme, true);
        }
      });
    }

    if (L.state.storage === "memory") {
      toast(
        "Penyimpanan browser tidak tersedia. Impor hanya bertahan selama tab ini terbuka. Jalankan lewat server lokal untuk penyimpanan permanen.",
        { icon: "alert", duration: 9000 }
      );
    }
  }

  /* ------------------------------------------------------------------------
     Tema
     ------------------------------------------------------------------------ */

  let themeSwitchTimer = 0;

  function applyTheme(theme, persist) {
    const value = theme === "light" ? "light" : "dark";
    const root = document.documentElement;
    const prev = root.getAttribute("data-theme");
    const commit = function () {
      root.setAttribute("data-theme", value);
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute("content", value === "light" ? "#fff7fa" : "#000000");
      if (isDesktopApp() && typeof window.vinylDesktop.setTheme === "function") {
        window.vinylDesktop.setTheme(value);
      }
      if (els.themeToggle) {
        U.setIconIn(els.themeToggle, value === "light" ? "sun" : "moon");
        const label = value === "light" ? "Ganti ke tema gelap" : "Ganti ke tema terang";
        els.themeToggle.setAttribute("title", label);
        els.themeToggle.setAttribute("aria-label", label);
      }
      if (persist) L.setSetting("theme", value);
      syncSettingsControls();
    };

    const reduceMotion =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (persist && prev && prev !== value && !reduceMotion) {
      if (typeof document.startViewTransition === "function") {
        root.classList.add("is-theme-vt");
        const vt = document.startViewTransition(commit);
        vt.finished.finally(function () {
          root.classList.remove("is-theme-vt");
        });
        return;
      }
      root.classList.add("is-theme-switching");
      clearTimeout(themeSwitchTimer);
      commit();
      themeSwitchTimer = setTimeout(function () {
        root.classList.remove("is-theme-switching");
      }, 360);
      return;
    }

    commit();
  }

  function toggleTheme() {
    const current = document.documentElement.getAttribute("data-theme");
    applyTheme(current === "light" ? "dark" : "light", true);
  }

  /* ------------------------------------------------------------------------
     PWA
     ------------------------------------------------------------------------ */

  function isStandaloneApp() {
    return (
      window.matchMedia("(display-mode: standalone)").matches ||
      window.navigator.standalone === true
    );
  }

  function isIosDevice() {
    return /iphone|ipad|ipod/i.test(navigator.userAgent);
  }

  // Aplikasi desktop menyediakan jembatan terbatas lewat electron/preload.js.
  function isDesktopApp() {
    return !!(window.vinylDesktop && window.vinylDesktop.isDesktop);
  }

  function initDesktopTitlebar() {
    if (!isDesktopApp()) return;
    const root = document.documentElement;
    root.classList.add("is-desktop");
    if (window.vinylDesktop.platform === "darwin") {
      root.classList.add("is-desktop-mac");
    }
    if (els.desktopTitlebar) {
      els.desktopTitlebar.hidden = false;
    }
    const syncFullscreen = function (active) {
      root.classList.toggle("is-fullscreen", !!active);
    };
    if (typeof window.vinylDesktop.onFullscreenChange === "function") {
      window.vinylDesktop.onFullscreenChange(syncFullscreen);
    }
    document.addEventListener("fullscreenchange", function () {
      syncFullscreen(!!document.fullscreenElement);
    });
  }

  function desktopPlatformName() {
    const platform = String((window.vinylDesktop && window.vinylDesktop.platform) || "");
    if (platform === "darwin") return "macOS";
    if (platform === "win32") return "Windows";
    if (platform === "linux") return "Linux";
    return "";
  }

  function desktopVersionLabel() {
    const raw = String((window.vinylDesktop && window.vinylDesktop.version) || "").trim();
    // 1.0.0 ditampilkan sebagai "Vinyl 1.0", sedangkan 1.0.1 tetap lengkap.
    const short = raw ? raw.replace(/\.0$/, "") : "";
    return short ? "Vinyl " + short : "Vinyl";
  }

  function registerServiceWorker() {
    if (!("serviceWorker" in navigator)) return;
    const secure =
      location.protocol === "https:" ||
      location.hostname === "localhost" ||
      location.hostname === "127.0.0.1";
    if (!secure) return;
    navigator.serviceWorker.register("/sw.js").catch(function (error) {
      console.warn("[app] service worker gagal didaftarkan:", error);
    });
  }

  async function installApp(button) {
    if (!installPrompt) {
      toast(
        isIosDevice()
          ? "Di Safari: ketuk tombol Bagikan, lalu pilih “Tambah ke Layar Utama”."
          : "Pasang lewat menu browser: ⋮ → “Pasang aplikasi” atau “Instal Vinyl”.",
        { icon: "info", duration: 8000 }
      );
      return;
    }
    installPrompt.prompt();
    let choice = null;
    try {
      choice = await installPrompt.userChoice;
    } catch (error) {
      choice = null;
    }
    installPrompt = null;
    if (choice && choice.outcome === "accepted") {
      toast("Vinyl dipasang. Buka lewat ikon di layar utama.", { icon: "check" });
      if (button) {
        button.disabled = true;
        button.textContent = "Terpasang";
      }
    }
  }

  /* ------------------------------------------------------------------------
     Pembaruan aplikasi desktop
     ------------------------------------------------------------------------ */

  function desktopUpdateText(update) {
    switch (update.status) {
      case "checking":
        return "Memeriksa pembaruan…";
      case "available":
        return (
          "Pembaruan " +
          (update.version || "baru") +
          " tersedia. Unduh lalu pasang tanpa membuka browser."
        );
      case "downloading":
        return "Mengunduh pembaruan… " + Math.round(update.percent) + "%";
      case "downloaded":
        return (
          "Pembaruan " +
          (update.version || "baru") +
          " siap dipasang. Vinyl akan ditutup dan dibuka lagi."
        );
      case "not-available":
        return "Vinyl sudah versi terbaru.";
      case "installing":
        return "Memasang pembaruan. Vinyl akan dibuka lagi sebentar.";
      case "error":
        return update.message || "Gagal memeriksa pembaruan.";
      default:
        return desktopPlatformName()
          ? "Aplikasi " + desktopPlatformName() + ". Periksa pembaruan untuk mendapatkan versi terbaru."
          : "Periksa pembaruan untuk mendapatkan versi terbaru.";
    }
  }

  function desktopUpdateAction(update) {
    if (update.status === "available") return "update-download";
    if (update.status === "downloaded") return "update-install";
    return "update-check";
  }

  function desktopUpdateButtonLabel(update) {
    switch (update.status) {
      case "checking":
        return "Memeriksa…";
      case "available":
        return "Unduh pembaruan";
      case "downloading":
        return "Mengunduh…";
      case "downloaded":
        return "Pasang & mulai ulang";
      case "installing":
        return "Memasang…";
      case "not-available":
        return "Cek lagi";
      case "error":
        return "Coba lagi";
      default:
        return "Cek pembaruan";
    }
  }

  function settingsDesktopUpdateRow() {
    const update = state.desktopUpdate;
    const busy =
      update.status === "checking" ||
      update.status === "downloading" ||
      update.status === "installing";
    return (
      '<div class="settings-row" data-setting="update"><div class="settings-row__text">' +
      '<div class="settings-row__title">' +
      U.esc(desktopVersionLabel()) +
      "</div>" +
      '<div class="settings-row__sub" data-update-sub>' +
      U.esc(desktopUpdateText(update)) +
      "</div></div>" +
      '<div class="settings-row__action"><button class="btn btn--ghost btn--small" type="button" data-action="' +
      desktopUpdateAction(update) +
      '" data-update-button' +
      (busy ? " disabled" : "") +
      ">" +
      U.esc(desktopUpdateButtonLabel(update)) +
      "</button></div></div>"
    );
  }

  // Perbarui baris yang sedang tampil tanpa membangun ulang seluruh halaman.
  function paintDesktopUpdate() {
    const root = settingsRoot();
    if (!root) return;
    const row = root.querySelector('[data-setting="update"]');
    if (!row) return;
    const update = state.desktopUpdate;
    const sub = row.querySelector("[data-update-sub]");
    if (sub) sub.textContent = desktopUpdateText(update);
    const button = row.querySelector("[data-update-button]");
    if (!button) return;
    button.dataset.action = desktopUpdateAction(update);
    button.textContent = desktopUpdateButtonLabel(update);
    button.disabled =
      update.status === "checking" ||
      update.status === "downloading" ||
      update.status === "installing";
  }

  function handleDesktopUpdateEvent(event) {
    if (!event || !event.type) return;
    const update = state.desktopUpdate;

    if (event.type === "available") {
      const wasAvailable = update.status === "available";
      update.status = "available";
      update.version = event.version || "";
      paintDesktopUpdate();
      if (!wasAvailable) {
        toast("Pembaruan " + (update.version || "Vinyl") + " tersedia.", {
          icon: "info",
          duration: 9000,
          action: {
            label: "Lihat",
            onClick: function () {
              navigate("/settings/tentang");
            }
          }
        });
      }
      return;
    }

    if (event.type === "not-available") {
      update.status = "not-available";
      update.version = event.version || "";
      paintDesktopUpdate();
      return;
    }

    if (event.type === "progress") {
      update.status = "downloading";
      update.percent = Number(event.percent) || 0;
      paintDesktopUpdate();
      return;
    }

    if (event.type === "downloaded") {
      update.status = "downloaded";
      update.version = event.version || update.version;
      update.percent = 100;
      paintDesktopUpdate();
      toast('Pembaruan siap dipasang. Klik "Pasang & mulai ulang" di Pengaturan.', {
        icon: "check",
        duration: 10000,
        action: { label: "Pasang", onClick: installDesktopUpdate }
      });
      return;
    }

    if (event.type === "error") {
      // Pemeriksaan otomatis yang gagal (mis. sedang offline) tidak perlu
      // mengganggu pengguna dengan notifikasi.
      if (state.desktopUpdateSilent && update.status === "checking") {
        update.status = "idle";
        paintDesktopUpdate();
        return;
      }
      update.status = "error";
      update.message = event.message || "Gagal memeriksa pembaruan.";
      paintDesktopUpdate();
      toast(update.message, { type: "error", duration: 7000 });
    }
  }

  async function checkDesktopUpdates(options) {
    if (!isDesktopApp()) return;
    const update = state.desktopUpdate;
    if (
      update.status === "checking" ||
      update.status === "downloading" ||
      update.status === "installing"
    ) {
      return;
    }

    state.desktopUpdateSilent = !!(options && options.silent);
    update.status = "checking";
    update.message = "";
    paintDesktopUpdate();

    let result = null;
    try {
      result = await window.vinylDesktop.checkForUpdates();
    } catch (error) {
      result = { ok: false, error: "Gagal memeriksa pembaruan. Coba lagi nanti." };
    } finally {
      state.desktopUpdateSilent = false;
    }

    if (!result || result.ok) return;
    if (update.status !== "checking") return;

    update.status = "error";
    update.message = result.error || "Gagal memeriksa pembaruan.";
    paintDesktopUpdate();
    toast(update.message, { type: "error", duration: 7000 });
  }

  async function downloadDesktopUpdate() {
    if (!isDesktopApp()) return;
    const update = state.desktopUpdate;
    if (update.status !== "available") return;

    update.status = "downloading";
    update.percent = 0;
    paintDesktopUpdate();

    let result = null;
    try {
      result = await window.vinylDesktop.downloadUpdate();
    } catch (error) {
      result = { ok: false, error: "Gagal mengunduh pembaruan. Coba lagi nanti." };
    }

    if (!result || result.ok) return;
    if (update.status !== "downloading") return;

    update.status = "error";
    update.message = result.error || "Gagal mengunduh pembaruan.";
    paintDesktopUpdate();
    toast(update.message, { type: "error", duration: 7000 });
  }

  async function installDesktopUpdate() {
    if (!isDesktopApp()) return;
    const update = state.desktopUpdate;
    if (update.status !== "downloaded") return;

    update.status = "installing";
    paintDesktopUpdate();

    let result = null;
    try {
      result = await window.vinylDesktop.installUpdate();
    } catch (error) {
      result = { ok: false, error: "Gagal memasang pembaruan." };
    }

    if (result && result.ok) return; // aplikasi akan ditutup oleh proses utama

    update.status = "downloaded";
    paintDesktopUpdate();
    toast((result && result.error) || "Gagal memasang pembaruan.", {
      type: "error",
      duration: 7000
    });
  }

  function initDesktopUpdates() {
    if (!isDesktopApp()) return;
    if (typeof window.vinylDesktop.onUpdateEvent === "function") {
      window.vinylDesktop.onUpdateEvent(handleDesktopUpdateEvent);
    }
    // Pemeriksaan pertama berjalan diam-diam supaya tidak mengganggu onboarding.
    window.setTimeout(function () {
      checkDesktopUpdates({ silent: true });
    }, 7000);
  }

  /* ------------------------------------------------------------------------
     Router
     ------------------------------------------------------------------------ */

  function initHistory() {
    // Tautan lama berbentuk /#/home dipindahkan ke /home sebelum render pertama.
    if (location.hash.startsWith("#/")) {
      history.replaceState({ appIndex: 0 }, "", normalizePath(location.hash));
    }

    // Alamat "/" selalu dibuka sebagai /home.
    const path = normalizePath(currentPath());
    state.history = [path];
    state.historyIndex = 0;
    history.replaceState({ appIndex: 0 }, "", path);
  }

  function navigate(path, options) {
    const opts = options || {};
    const target = normalizePath(path);
    const same = target === currentPath();

    closeSidebar();
    UI.closeMenu();

    if (same) {
      renderRoute({ focusSearch: opts.focusSearch !== false });
      return;
    }

    if (opts.replace) {
      state.history[state.historyIndex] = target;
      history.replaceState({ appIndex: state.historyIndex }, "", target);
    } else {
      state.history = state.history.slice(0, state.historyIndex + 1);
      state.history.push(target);
      state.historyIndex = state.history.length - 1;
      history.pushState({ appIndex: state.historyIndex }, "", target);
    }

    renderRoute({ focusSearch: opts.focusSearch !== false });
    trackPageView();
  }

  function trackPageView() {
    if (typeof window.va !== "function" || !state.currentRoute) return;

    const path = location.pathname;
    if (path === lastAnalyticsPath) return;
    lastAnalyticsPath = path;
    window.va("pageview", { path: path });
  }

  function renderRoute(options) {
    const opts = options || {};
    const route = parsePath(currentPath());
    state.currentRoute = route;
    window.clearTimeout(state.searchOnlineTimer);

    const result = AM.Views.render(els.view, route);
    state.viewTitle = result && result.title ? result.title : "Vinyl";
    if (els.topbarTitle) {
      els.topbarTitle.textContent = state.viewTitle;
      if (viewTitleIsUserContent()) els.topbarTitle.setAttribute("data-i18n-skip", "");
      else els.topbarTitle.removeAttribute("data-i18n-skip");
    }
    if (AM.I18n && typeof AM.I18n.apply === "function") AM.I18n.apply(els.view);

    if (route.name === "home" && AM.Home) {
      AM.Home.load().catch((error) => {
        console.warn("[app] gagal memuat rekomendasi home:", error);
      });
    }

    if (route.name === "search" && route.query && route.query.q) {
      const value = cleanSearchQuery(route.query.q);
      if (value.length >= 2) prepareSearchOnline(value);
      AM.Views.updateSearch(route.query.q);
    }

    if (route.name === "settings") {
      syncSettingsControls();
      updateSleepTimerUI();
      fillStorageEstimate(document.getElementById("settingsRoot"));
      bindSettingsPage(document.getElementById("settingsRoot"));
      applySettingsFocusTarget();
    }

    if (route.name === "modules") {
      if (AM.ModulePage) AM.ModulePage.mount(document.getElementById("modulesRoot"));
    } else if (AM.ModulePage) {
      AM.ModulePage.unmount();
    }

    updateActiveNav(route);
    updateHistoryButtons();
    if (!opts.keepScroll) {
      els.view.scrollTop = 0;
      updateTopbarScrolled();
    }

    syncTrackRows();
    updateDocumentTitle();
    syncSettingsControls();

    if (route.name === "search" && opts.focusSearch !== false) {
      window.setTimeout(() => {
        const input = $("#searchInput");
        if (!input) return;
        input.focus({ preventScroll: true });
        const length = input.value.length;
        try {
          input.setSelectionRange(length, length);
        } catch (error) {
          /* Tipe input tertentu tidak mendukung selection. */
        }
      }, 40);
    }
  }

  function refreshView(options) {
    if (!state.currentRoute) return;
    const opts = options || {};
    const keepScroll = opts.keepScroll !== false;
    const top = keepScroll ? els.view.scrollTop : 0;
    renderRoute({ keepScroll: keepScroll, focusSearch: false });
    if (keepScroll) els.view.scrollTop = top;
    updateTopbarScrolled();
  }

  function bindOnlineEvents() {
    O.on("change", (snapshot) => {
      if (state.currentRoute && state.currentRoute.name === "search") {
        const query = searchRouteQuery();
        if (query && cleanSearchQuery(snapshot.query) === query) {
          AM.Views.updateSearch(query);
        }
      }
    });

    document.addEventListener("pointerover", (event) => {
      const row = event.target.closest && event.target.closest(".track-row--online");
      if (!row || row.contains(event.relatedTarget)) return;
      const track = O.getTrack(row.dataset.trackId);
      if (!track || !track.sourceId || !AM.Youtube) return;
      AM.Youtube.resolveAudio(track.sourceId).catch(() => {});
    });

    O.on("likeschange", (detail) => {
      if (detail && detail.id) updateLikeUI(detail.id);
      if (P.state.currentId === (detail && detail.id)) syncPlayerBar(P.getState());
      if (state.currentRoute && state.currentRoute.name === "favorites") {
        refreshView({ keepScroll: true });
      }
    });

    document.addEventListener(
      "error",
      (event) => {
        const img = event.target;
        if (!img || img.tagName !== "IMG" || img.dataset.artFallback) return;
        const row = img.closest(".track-row--online, .queue-item");
        if (!row && img !== els.playerArt) return;
        if (!/^https?:\/\//i.test(img.currentSrc || img.src || "")) return;
        const titleEl = row
          ? row.querySelector(".track-row__name, .queue-item__title")
          : null;
        const label = titleEl ? titleEl.textContent.trim() : img.alt || "Musik online";
        const seed = (row && (row.dataset.trackId || row.dataset.queueId)) || label || "musik-online";
        img.dataset.artFallback = "1";
        img.src = U.generatedArt(seed, { label });
      },
      true
    );
  }

  function bindHomeEvents() {
    if (!AM.Home) return;
    AM.Home.on("change", (snapshot) => {
      if (!state.currentRoute || state.currentRoute.name !== "home") return;
      AM.Views.updateHomeFeed(snapshot);
      syncTrackRows();
    });
  }

  function updateHistoryButtons() {
    if (els.backBtn) els.backBtn.disabled = state.historyIndex <= 0;
    if (els.forwardBtn) els.forwardBtn.disabled = state.historyIndex >= state.history.length - 1;
  }

  function updateActiveNav(route) {
    const target = NAV_FOR_ROUTE[route.name] || "";
    $$(".nav-item[data-nav]", els.sidebar).forEach((link) => {
      const active = link.dataset.nav === target;
      link.classList.toggle("is-active", active);
      if (active) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    });
    $$(".nav-item[data-playlist-key]", els.sidebar).forEach((link) => {
      const active = route.name === "playlist" && link.dataset.playlistKey === route.params.key;
      link.classList.toggle("is-active", active);
      if (active) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    });
  }

  function updateRouteQuery(patch) {
    if (!state.currentRoute) return;
    const query = Object.assign({}, state.currentRoute.query, patch);
    Object.keys(query).forEach((key) => {
      if (query[key] === "" || query[key] == null) delete query[key];
    });
    const path = buildPath(state.currentRoute, query);
    state.history[state.historyIndex] = path;
    history.replaceState({ appIndex: state.historyIndex }, "", path);
    refreshView({ keepScroll: true });
  }

  // Judul rute album/artis/playlist/genre berasal dari konten pengguna, jadi
  // tidak boleh ikut diterjemahkan.
  const USER_TITLE_ROUTES = { album: true, artist: true, playlist: true, genre: true };

  function viewTitleIsUserContent() {
    return !!(state.currentRoute && USER_TITLE_ROUTES[state.currentRoute.name]);
  }

  function updateDocumentTitle() {
    const track = P.currentTrack();
    if (track) document.title = track.title + " — " + track.artist + " · Vinyl";
    else document.title = (viewTitleIsUserContent() ? state.viewTitle : T(state.viewTitle)) + " · Vinyl";
    if (els.desktopTitlebarTitle) {
      els.desktopTitlebarTitle.textContent = document.title;
    }
  }

  /* ------------------------------------------------------------------------
     Sidebar & topbar
     ------------------------------------------------------------------------ */

  function openSidebar() {
    if (!els.sidebar) return;
    els.sidebar.classList.add("is-open");
    if (els.sidebarScrim) els.sidebarScrim.hidden = false;
  }

  function closeSidebar() {
    if (!els.sidebar) return;
    els.sidebar.classList.remove("is-open");
    if (els.sidebarScrim) els.sidebarScrim.hidden = true;
  }

  function updateTopbarScrolled() {
    if (!els.topbar || !els.view) return;
    els.topbar.classList.toggle("is-scrolled", els.view.scrollTop > 10);
  }

  function playlistBadgeLabel(playlist) {
    const src = playlist && playlist.source;
    if (src === "youtube") return "YT";
    if (src === "spotify") return "Spotify";
    if (src === "apple") return "Apple";
    return "";
  }

  function renderSidebarPlaylists() {
    if (!els.sidebarPlaylists) return;
    const playlists = L.state.playlists || [];
    if (!playlists.length) {
      els.sidebarPlaylists.innerHTML =
        '<li class="nav-empty">Belum ada playlist. <button type="button" data-action="new-playlist">Buat sekarang</button></li>';
    } else {
      els.sidebarPlaylists.innerHTML = playlists
        .map((playlist) => {
          const badge = playlistBadgeLabel(playlist);
          return (
            '<li class="nav-yt-row"><a class="nav-item" href="/playlist/' +
            encodeURIComponent(playlist.id) +
            '" data-playlist-key="' +
            U.esc(playlist.id) +
            '" title="' +
            U.esc(playlist.name) +
            '">' +
            icon("playlist") +
            "<span>" +
            U.esc(playlist.name) +
            "</span>" +
            (badge ? '<span class="nav-item__badge">' + U.esc(badge) + "</span>" : "") +
            "</a>" +
            '<button class="icon-btn icon-btn--tiny nav-yt-row__more" type="button" data-action="playlist-menu" data-key="' +
            U.esc(playlist.id) +
            '" title="Opsi playlist ' +
            U.esc(playlist.name) +
            '" aria-label="Opsi playlist ' +
            U.esc(playlist.name) +
            '">' +
            icon("more") +
            "</button></li>"
          );
        })
        .join("");
    }
    if (state.currentRoute) updateActiveNav(state.currentRoute);
    if (AM.I18n && typeof AM.I18n.apply === "function") AM.I18n.apply(els.sidebarPlaylists);
  }

  function updateStorageInfo() {
    if (!els.storageInfo) return;
    const count = L.state.tracks.length;
    if (!count) {
      els.storageInfo.textContent =
        L.state.storage === "indexeddb" ? "Penyimpanan lokal" : "Mode sementara";
    } else {
      els.storageInfo.textContent = count + " lagu · " + U.fmtBytes(L.totalSize());
    }
    els.storageInfo.title =
      L.state.storage === "indexeddb"
        ? "Koleksi tersimpan di IndexedDB browser ini"
        : "IndexedDB tidak tersedia — koleksi hanya bertahan selama tab ini terbuka";
    if (AM.I18n && typeof AM.I18n.apply === "function") AM.I18n.apply(els.storageInfo);
  }

  function openSearch() {
    closeSidebar();
    if (state.currentRoute && state.currentRoute.name === "search") {
      const input = $("#searchInput");
      if (input) {
        input.focus();
        input.select();
      }
      return;
    }
    navigate("/search", { focusSearch: true });
  }

  function setSearchQuery(value) {
    window.clearTimeout(state.searchOnlineTimer);
    const query = cleanSearchQuery(value);
    if (!state.currentRoute || state.currentRoute.name !== "search") {
      const path = value ? "/search?q=" + encodeURIComponent(value) : "/search";
      navigate(path, { focusSearch: true });
      return;
    }
    if (query.length >= 2) prepareSearchOnline(query);
    setSearchInput(value, true);
    const path = value ? buildPath(state.currentRoute, { q: value }) : "/search";
    state.history[state.historyIndex] = path;
    history.replaceState({ appIndex: state.historyIndex }, "", path);
    state.currentRoute = parsePath(path);
    const input = $("#searchInput");
    if (input) input.focus();
  }

  function setSearchInput(value, updateResults) {
    const input = $("#searchInput");
    if (input) input.value = value;
    if (updateResults) AM.Views.updateSearch(value);
  }

  /* ------------------------------------------------------------------------
     Pemutar — pembaruan UI
     ------------------------------------------------------------------------ */

  function bindPlayerEvents() {
    P.on("statechange", (detail) => {
      syncPlayerBar(detail || P.getState());
      syncTrackRows();
      if (detail && detail.isPlaying) dismissYoutubeErrorToast();
    });
    P.on("trackchange", () => {
      dismissYoutubeErrorToast();
      syncPlayerBar(P.getState());
      syncTrackRows();
      renderQueue();
    });
    P.on("format", () => {
      syncPlayerBar(P.getState());
      syncNowPlaying(P.getState());
    });
    P.on("queuechange", renderQueue);
    P.on("queueadded", () => {
      if (state.queueOpen || P.getQueue().queue.length < 2) return;
      state.queueNotificationUnread = true;
      updateQueueIndicator();
    });
    P.on("time", updateTime);
    P.on("time", (detail) => updateLyricsHighlight(detail && detail.currentTime));
    P.on("volumechange", updateVolume);
    P.on("sleeptimerchange", updateSleepTimerUI);
    P.on("sleepdone", () => {
      toast("Timer tidur selesai — pemutaran dijeda.", { icon: "clock", duration: 6000 });
    });
    P.on("trackchange", () => {
      if (state.lyricsOpen) renderLyricsPanel();
    });
    P.on("buffer", (detail) => {
      if (!els.seek || !detail) return;
      const ratio = Number(detail.buffered) || 0;
      els.seek.style.setProperty("--buffer", U.clamp(ratio, 0, 1) * 100 + "%");
    });
    P.on("error", (detail) => {
      const track = detail && detail.track ? detail.track : null;
      const error = detail && detail.error ? detail.error : null;
      const trackId = (track && track.id) || (detail && detail.trackId) || "";
      const title = track ? '"' + track.title + '"' : "Lagu ini";
      const missing = !!(error && error.code === "track-missing");
      const fileMissing = !!(error && error.code === "file-missing");
      const message = missing
        ? "Lagu ini tidak ditemukan di perpustakaan. Pilih lagu lain atau hapus dari antrean."
        : fileMissing
          ? "File audio lagu ini belum ada di perangkat. Impor ulang file musiknya untuk memutar."
          : error && error.code === "audio-unavailable" && error.message
            ? error.message
            : error && error.code === "stalled" && error.message
              ? error.message
              : track && track.online
                ? "Tidak dapat memutar " + title + " dari internet. Periksa koneksi lalu coba lagi."
                : "Tidak dapat memutar " + title + ". Format mungkin tidak didukung browser.";

      // Penting: jangan pernah melompat otomatis ke lagu berikutnya. Pengguna
      // harus tetap di lagu ini, melihat penyebabnya, dan memilih sendiri.
      dismissYoutubeErrorToast();
      const actions = [];
      if (!missing && !fileMissing && track && (!error || error.retryable !== false)) {
        actions.push({
          label: "Coba lagi",
          onClick: () => {
            state.youtubeErrorToast = null;
            P.retryCurrent();
          }
        });
      }
      if ((P.getQueue().queue || []).length > 1) {
        actions.push({
          label: "Lewati",
          onClick: () => {
            state.youtubeErrorToast = null;
            P.next(true, true);
          }
        });
      }
      state.youtubeErrorToast = toast(message, {
        type: "error",
        duration: 12000,
        actions
      });
      if (error) {
        console.warn("[app] pemutaran gagal:", trackId || "(tanpa id)", error);
      }
    });
    P.on("trackchange", () => {
      state.blockedNotified = false;
    });
    P.on("statechange", (detail) => {
      if (detail && detail.isPlaying) {
        state.blockedNotified = false;
      }
    });
    P.on("blocked", () => {
      if (state.blockedNotified) return;
      state.blockedNotified = true;
      toast("Pemutaran diblokir browser. Tekan tombol putar untuk memulai.", {
        icon: "info",
        duration: 5000
      });
    });
    document.addEventListener("vinyl:engine-fallback", () => {
      toast("Beralih ke pemutar YouTube resmi untuk sesi ini. EQ tidak aktif untuk sumber ini.", {
        icon: "info",
        duration: 7000
      });
    });
  }

  function dismissYoutubeErrorToast() {
    if (!state.youtubeErrorToast) return;
    state.youtubeErrorToast.dismiss();
    state.youtubeErrorToast = null;
  }

  // Angka desimal gaya Indonesia untuk label audio (44,1 kHz).
  function decimal(value, digits) {
    const text = Number(value).toFixed(digits == null ? 1 : digits);
    return (digits ? text : text.replace(/\.0$/, "")).replace(".", ",");
  }

  function khz(value) {
    if (!value) return "";
    return decimal(value / 1000) + " kHz";
  }

  function kbps(value) {
    if (!value) return "";
    return Math.round(value / 1000) + " kbps";
  }

  function channelsText(channels) {
    if (!channels) return "";
    if (channels === 1) return "1 (mono)";
    if (channels === 2) return "2 (stereo)";
    return channels + " kanal";
  }

  // Isi chip format: codec + sample rate (atau bitrate bila rate belum ada).
  // Contoh: "FLAC · 44,1 kHz", "OPUS · 48 kHz", "FLAC → OPUS · 48 kHz".
  function chipText(format) {
    if (!format) return "";
    if (format.pending) return "Mendeteksi…";
    const codec = format.codec || "Audio";
    const fallback = format.requested === "flac" && format.fallback;
    const head = fallback ? "FLAC → " + codec : codec;
    const rate = khz(format.sampleRate) || kbps(format.bitrate);
    return rate ? head + " · " + rate : head;
  }

  // Baris detail kecil saat "Stats for nerds" aktif di Now Playing.
  function formatDetailText(format) {
    if (!format || format.pending) return "";
    const bits = [];
    if (format.bitrate) bits.push(kbps(format.bitrate));
    const rate = khz(format.sampleRate);
    if (rate) bits.push(rate);
    const channels = channelsText(format.channels);
    if (channels) bits.push(channels);
    if (format.bitDepth) bits.push(format.bitDepth + "-bit");
    if (format.lossless) bits.push("lossless");
    if (format.itag) bits.push("itag " + format.itag);
    if (format.local) bits.push("berkas lokal");
    if (format.requested === "flac" && format.fallback) bits.push("FLAC tidak tersedia");
    return bits.join(" · ");
  }

  function formatTooltip(format) {
    const chip = chipText(format);
    if (!chip) return "Format audio sedang dideteksi";
    const detail = formatDetailText(format);
    return detail && detail !== chip ? chip + " — " + detail : chip;
  }

  const STREAM_MODE_LABELS = { low: "Hemat", medium: "Standar", high: "Tinggi", flac: "FLAC" };

  function statsSectionHTML(title, rows) {
    const items = rows
      .filter((row) => row && row[1] != null && row[1] !== "")
      .map(
        (row) =>
          '<div class="stats-row"><dt>' +
          U.esc(row[0]) +
          "</dt><dd>" +
          U.esc(row[1]) +
          "</dd></div>"
      )
      .join("");
    if (!items) return "";
    return (
      '<section class="stats-section"><h3 class="stats-section__title">' +
      U.esc(title) +
      '</h3><dl class="stats-list">' +
      items +
      "</dl></section>"
    );
  }

  function bufferPercent(audio) {
    try {
      if (!audio || !audio.buffered || !audio.buffered.length) return 0;
      const end = audio.buffered.end(audio.buffered.length - 1);
      if (!audio.duration) return 0;
      return Math.max(0, Math.min(100, Math.round((end / audio.duration) * 100)));
    } catch (error) {
      return 0;
    }
  }

  function engineLabel(track, streamSource) {
    if (!track) return "Tidak aktif";
    if (track.provider !== "youtube") return "Berkas lokal (browser)";
    if (streamSource === "lossless") return "Lossless langsung (Tracks)";
    const engine =
      AM.Youtube && typeof AM.Youtube.getStreamEngine === "function" ? AM.Youtube.getStreamEngine() : "";
    if (engine === "proxy") return "Proxy audio lokal";
    if (engine === "invidious") return "Invidious";
    if (engine === "iframe") return "Iframe YouTube";
    return "Otomatis";
  }

  // Panel "Stats for nerds": hanya data yang benar-benar bisa diamati.
  function openStatsForNerds() {
    const ensure = P.ensureFormat ? P.ensureFormat() : Promise.resolve(null);
    return Promise.resolve(ensure)
      .catch(() => null)
      .then(() => {
        const s = P.getState();
        const track = s.track;
        if (!track) return;
        const format = s.format || {};
        const audio = els.audio;
        const fallback = format.requested === "flac" && format.fallback;
        const status = s.isPlaying ? "Memutar" : audio && audio.readyState >= 2 ? "Dijeda" : "Memuat";
        const volume = s.muted ? "Bisu" : Math.round((Number(s.volume) || 0) * 100) + "%";
        const position =
          U.fmtTime(Number(s.currentTime) || 0) + " / " + U.fmtTime(Number(s.duration) || 0);
        const buffer = bufferPercent(audio);

        const formatRows = [
          ["Codec", format.codec || "Tidak diketahui"],
          ["Jenis", format.lossless ? "Lossless" : "Lossy (terkompresi)"],
          ["Wadah", format.container || "Tidak diketahui"],
          ["MIME", format.mimeType || "Tidak diketahui"],
          ["Bitrate", kbps(format.bitrate) || "Tidak tersedia"],
          ["Sample rate", khz(format.sampleRate) || "Tidak tersedia"],
          ["Kanal", channelsText(format.channels) || "Tidak tersedia"],
          ["Bit depth", format.bitDepth ? format.bitDepth + "-bit" : format.local ? "Tidak tersedia" : "—"],
          ["Itag", format.itag ? String(format.itag) + " (YouTube)" : "—"],
          ["Mode diminta", STREAM_MODE_LABELS[format.requested] || (format.local ? "Berkas lokal" : "Otomatis")],
          ["Asal audio", format.local ? "Berkas lokal" : format.losslessSource ? "FLAC lossless (" + format.losslessSource + ")" : track.providerLabel || "YouTube"]
        ];
        if (format.losslessSource && s.losslessMatch && s.losslessMatch.title) {
          formatRows.push([
            "Versi katalog",
            s.losslessMatch.title +
              (s.losslessMatch.artist ? " — " + s.losslessMatch.artist : "") +
              (s.losslessMatch.duration ? " (" + U.fmtTime(s.losslessMatch.duration) + ")" : "")
          ]);
        }
        if (fallback) {
          formatRows.push([
            "Catatan",
            "Sumber tidak menyediakan FLAC; dipakai " + (format.codec || "format terbaik")
          ]);
        }

        const playbackRows = [
          ["Mesin", engineLabel(track, s.streamSource)],
          ["Status", status],
          ["Posisi", position],
          ["Buffer", buffer + "%"],
          ["Volume", volume],
          ["Kecepatan", (audio && audio.playbackRate ? audio.playbackRate : 1) + "×"],
          ["Lagu", track.title || "—"],
          ["Artis", track.artist || "—"]
        ];

        const outputRows = [
          ["Perangkat keluaran", "Dikelola browser/OS"],
          ["Resampling", format.sampleRate ? "Dikelola browser/OS" : "Tidak diketahui"],
          ["Efek / DSP", "Tidak ada di aplikasi"],
          ["Kanal keluaran", channelsText(format.channels) || "Mengikuti sumber"]
        ];

        const body =
          '<div class="stats-panel">' +
          statsSectionHTML("Format & tentang", formatRows) +
          statsSectionHTML("Pemutaran", playbackRows) +
          statsSectionHTML("Output", outputRows) +
          '<p class="stats-note">Data perangkat keluaran dan resampling dikelola browser/sistem operasi sehingga tidak bisa dibaca aplikasi. Angka di atas adalah format audio yang benar-benar diterima pemutar.</p>' +
          "</div>";

        const title = track.title || "";
        const artist = track.artist || "";
        const subParts = title ? [title] : [];
        if (artist && !title.toLowerCase().includes(artist.toLowerCase())) subParts.push(artist);
        const modal = UI.openModal({
          eyebrow: "Stats for nerds",
          title: chipText(format) || "Format audio",
          sub: subParts.join(" · "),
          body,
          width: "wide"
        });
        modal.setFooter(UI.makeButton("Tutup", { primary: true, onClick: () => modal.close() }));
      });
  }

  function syncPlayerBar(playerState) {
    const s = playerState || P.getState();
    const track = s.track || null;
    const hasTrack = !!track;
    const hasQueue = s.queueLength > 0;
    const online = !!(track && track.online);
    const providerLabel = online ? track.providerLabel || O.providerLabel(track.provider) : "";

    const tr = AM.I18n && typeof AM.I18n.t === "function" ? AM.I18n.t : function (v) { return v; };

    if (els.playerTitle) {
      els.playerTitle.textContent = track ? track.title : tr("Tidak ada yang diputar");
      els.playerTitle.disabled = !hasTrack;
      els.playerTitle.title = track ? tr("Buka pemutar") : tr("Buka album");
    }
    if (els.playerArtist) {
      els.playerArtist.textContent = track ? track.artist : tr("Pilih lagu dari perpustakaanmu");
      els.playerArtist.disabled = !hasTrack;
      els.playerArtist.title = track
        ? online
          ? tr("Cari " + track.artist + " di " + providerLabel)
          : tr("Buka artis " + track.artist)
        : tr("Buka artis");
    }
    if (els.playerFormat) {
      const format = s.format || null;
      const text = hasTrack ? chipText(format) : "";
      els.playerFormat.textContent = text;
      els.playerFormat.hidden = !text;
      els.playerFormat.title = hasTrack ? formatTooltip(format) : "Info format audio";
      els.playerFormat.setAttribute(
        "aria-label",
        text ? "Info format audio: " + text : "Info format audio"
      );
    }
    if (els.playerArt) {
      const art = L.trackArt(track);
      if (els.playerArt.getAttribute("src") !== art) els.playerArt.src = art;
      els.playerArt.alt = track ? "Sampul " + (track.album || track.title) : "";
    }
    if (els.playerArtButton) {
      els.playerArtButton.disabled = !hasTrack;
      els.playerArtButton.title = "Buka pemutar";
      els.playerArtButton.setAttribute("aria-label", "Buka pemutar lagu yang sedang diputar");
    }

    if (els.playerLike) {
      const liked = !!track && !!track.liked;
      const likeLabel = liked ? "Hapus dari suka" : "Sukai lagu";
      els.playerLike.disabled = !hasTrack;
      els.playerLike.classList.toggle("is-liked", liked);
      els.playerLike.setAttribute("aria-pressed", liked ? "true" : "false");
      els.playerLike.setAttribute("aria-label", hasTrack ? likeLabel : "Sukai lagu");
      els.playerLike.setAttribute("title", hasTrack ? likeLabel : "Sukai");
      U.setIconIn(els.playerLike, liked ? "heart-fill" : "heart");
    }

    if (els.playerDownload) {
      const downloadsAllowed =
        !AM.Youtube ||
        typeof AM.Youtube.canDownload !== "function" ||
        AM.Youtube.canDownload();
      const downloadable = !!(
        downloadsAllowed &&
        track &&
        track.online &&
        track.provider === "youtube" &&
        track.sourceId
      );
      els.playerDownload.disabled = !downloadable;
      els.playerDownload.title = downloadable
        ? "Unduh audio (FLAC bila tersedia)"
        : downloadsAllowed
          ? "Unduhan tersedia untuk lagu YouTube"
          : "Unduhan tidak tersedia di versi web";
      els.playerDownload.setAttribute(
        "aria-label",
        downloadable
          ? "Unduh audio"
          : downloadsAllowed
            ? "Unduhan tidak tersedia"
            : "Unduhan tidak tersedia di versi web"
      );
    }

    if (els.btnPrev) els.btnPrev.disabled = !hasTrack;
    if (els.btnNext) els.btnNext.disabled = !hasQueue;
    if (els.btnPlay) {
      els.btnPlay.disabled = !hasTrack && !hasQueue;
      els.btnPlay.dataset.state = s.isPlaying ? "playing" : "paused";
      els.btnPlay.setAttribute("aria-label", s.isPlaying ? "Jeda" : "Putar");
      els.btnPlay.setAttribute("title", s.isPlaying ? "Jeda" : "Putar");
      U.setIconIn(els.btnPlay, s.isPlaying ? "pause" : "play");
    }
    if (els.btnShuffle) {
      els.btnShuffle.classList.toggle("is-active", !!s.shuffle);
      els.btnShuffle.setAttribute("aria-pressed", s.shuffle ? "true" : "false");
    }
    if (els.btnRepeat) {
      const labels = { off: "Ulangi: mati", all: "Ulangi: semua lagu", one: "Ulangi: satu lagu" };
      els.btnRepeat.classList.toggle("is-active", s.repeat !== "off");
      els.btnRepeat.setAttribute("aria-pressed", s.repeat !== "off" ? "true" : "false");
      els.btnRepeat.setAttribute("aria-label", labels[s.repeat] || labels.off);
      els.btnRepeat.setAttribute("title", labels[s.repeat] || labels.off);
    }
    if (els.repeatOneBadge) els.repeatOneBadge.hidden = s.repeat !== "one";

    updateQueueIndicator();
    if (els.btnQueue) els.btnQueue.setAttribute("aria-pressed", state.queueOpen ? "true" : "false");

    if (!hasTrack) {
      updateTime({ currentTime: 0, duration: 0, buffered: 0 });
    }

    syncSettingsControls();
    updateDocumentTitle();
    syncNowPlaying(s);
    if (AM.I18n && typeof AM.I18n.apply === "function") AM.I18n.apply(els.player);
  }

  /* ------------------------------------------------------------------------
     Tampilan pemutar penuh (Now Playing)
     ------------------------------------------------------------------------ */

  const NOW_PLAYING_CLOSE_MS = 340;

  function setNowPlayingOpen(open) {
    if (!els.nowPlaying) return;
    const next = !!open;
    if (next === !!state.nowPlayingOpen) return;
    if (next && !P.state.currentId) return;

    if (!next && state.lyricsOpen) setLyricsOpen(false);

    if (state.nowPlayingCloseTimer) {
      window.clearTimeout(state.nowPlayingCloseTimer);
      state.nowPlayingCloseTimer = 0;
    }
    state.nowPlayingOpen = next;

    if (next) {
      if (state.queueOpen) setQueueOpen(false);
      syncNowPlaying(P.getState());
      updateNowPlayingTime(state.lastTimeDetail);
      els.nowPlaying.hidden = false;
      els.nowPlaying.setAttribute("aria-hidden", "false");
      document.body.classList.add("has-now-playing");
      // Paksa reflow supaya transisi opacity/transform pasti berjalan,
      // termasuk saat tab tidak sedang aktif (requestAnimationFrame bisa tertunda).
      void els.nowPlaying.offsetWidth;
      els.nowPlaying.classList.add("is-open");
      if (els.npClose) els.npClose.focus({ preventScroll: true });
      return;
    }

    els.nowPlaying.classList.remove("is-open");
    if (els.playerArtButton && typeof els.playerArtButton.focus === "function") {
      els.playerArtButton.focus({ preventScroll: true });
    }
    els.nowPlaying.setAttribute("aria-hidden", "true");
    document.body.classList.remove("has-now-playing");
    state.nowPlayingCloseTimer = window.setTimeout(() => {
      state.nowPlayingCloseTimer = 0;
      if (!state.nowPlayingOpen && els.nowPlaying) els.nowPlaying.hidden = true;
    }, NOW_PLAYING_CLOSE_MS);
  }

  function openNowPlaying() {
    setNowPlayingOpen(true);
  }

  function closeNowPlaying() {
    setNowPlayingOpen(false);
  }

  function syncNowPlaying(playerState) {
    if (!els.nowPlaying) return;
    const s = playerState || P.getState();
    const track = s.track || null;
    const hasTrack = !!track;
    const online = !!(track && track.online);
    const art = track ? L.trackArt(track) : "";

    if (!hasTrack && state.nowPlayingOpen) setNowPlayingOpen(false);

    if (els.npArt) {
      if (els.npArt.getAttribute("src") !== art) els.npArt.src = art;
      els.npArt.alt = track ? "Sampul " + (track.album || track.title) : "";
    }
    if (els.npBackdrop) {
      if (els.npBackdrop.getAttribute("src") !== art) els.npBackdrop.src = art;
      els.npBackdrop.alt = "";
    }
    if (els.npTitle) {
      els.npTitle.textContent = track
        ? track.title
        : AM.I18n && typeof AM.I18n.t === "function"
          ? AM.I18n.t("Tidak ada yang diputar")
          : "Tidak ada yang diputar";
    }
    if (els.npArtist) {
      const album = track && track.album && track.album !== track.title ? track.album : "";
      els.npArtist.textContent = track
        ? [track.artist, album].filter(Boolean).join(" · ")
        : "Pilih lagu dari perpustakaanmu";
    }
    if (els.npAlbum) {
      const album = track && track.album ? String(track.album) : "";
      const provider = online ? track.providerLabel || O.providerLabel(track.provider) : "";
      const parts = [];
      if (provider && !parts.includes(provider)) parts.push(provider);
      els.npAlbum.textContent = parts.join(" · ");
    }
    if (els.npFormat) {
      const format = s.format || null;
      const text = hasTrack ? chipText(format) : "";
      els.npFormat.textContent = text;
      els.npFormat.hidden = !text;
      els.npFormat.title = hasTrack ? formatTooltip(format) : "Info format audio";
      els.npFormat.setAttribute("aria-label", text ? "Info format audio: " + text : "Info format audio");
    }
    if (els.npFormatDetail) {
      const stats = !!L.getSetting("statsForNerds", false);
      const detail = hasTrack && stats ? formatDetailText(s.format) : "";
      els.npFormatDetail.textContent = detail;
      els.npFormatDetail.hidden = !detail;
    }
    if (els.npContext) {
      const label = s.context && s.context.label ? String(s.context.label) : "";
      const source = track && track.album ? track.album : label || (online ? "internet" : "Perpustakaan");
      els.npContext.textContent = "Dari " + source;
    }

    const liked = !!track && !!track.liked;
    if (els.npLike) {
      els.npLike.disabled = !hasTrack;
      els.npLike.classList.toggle("is-liked", liked);
      els.npLike.setAttribute("aria-pressed", liked ? "true" : "false");
      els.npLike.setAttribute("title", liked ? "Hapus dari suka" : "Sukai");
      els.npLike.setAttribute("aria-label", liked ? "Hapus dari suka" : "Sukai lagu");
      U.setIconIn(els.npLike, liked ? "heart-fill" : "heart");
    }

    if (els.npPrev) els.npPrev.disabled = !hasTrack;
    if (els.npNext) els.npNext.disabled = !s.queueLength;
    if (els.npPlay) {
      els.npPlay.disabled = !hasTrack && !s.queueLength;
      els.npPlay.dataset.state = s.isPlaying ? "playing" : "paused";
      els.npPlay.setAttribute("aria-label", s.isPlaying ? "Jeda" : "Putar");
      els.npPlay.setAttribute("title", s.isPlaying ? "Jeda" : "Putar");
      U.setIconIn(els.npPlay, s.isPlaying ? "pause" : "play");
    }
    if (els.npShuffle) {
      els.npShuffle.classList.toggle("is-active", !!s.shuffle);
      els.npShuffle.setAttribute("aria-pressed", s.shuffle ? "true" : "false");
    }
    if (els.npRepeat) {
      const labels = { off: "Ulangi: mati", all: "Ulangi: semua lagu", one: "Ulangi: satu lagu" };
      els.npRepeat.classList.toggle("is-active", s.repeat !== "off");
      els.npRepeat.setAttribute("aria-pressed", s.repeat !== "off" ? "true" : "false");
      els.npRepeat.setAttribute("aria-label", labels[s.repeat] || labels.off);
      els.npRepeat.setAttribute("title", labels[s.repeat] || labels.off);
    }
    if (els.npRepeatOne) els.npRepeatOne.hidden = s.repeat !== "one";
    // npExpand does not need aria-pressed sync
    if (AM.I18n && typeof AM.I18n.apply === "function") AM.I18n.apply(els.nowPlaying);
  }

  function updateNowPlayingTime(detail) {
    if (!els.npSeek) return;
    const duration = Math.max(0, Number(detail && detail.duration) || 0);
    const current = Math.max(0, Number(detail && detail.currentTime) || 0);
    const ratio = duration > 0 ? U.clamp(current / duration, 0, 1) : 0;
    const buffer = U.clamp(Number(detail && detail.buffered) || 0, 0, 1);

    els.npSeek.style.setProperty("--pct", (ratio * 100).toFixed(3) + "%");
    els.npSeek.style.setProperty("--buffer", (buffer * 100).toFixed(3) + "%");
    els.npSeek.setAttribute("aria-valuemin", "0");
    els.npSeek.setAttribute("aria-valuemax", String(Math.round(duration)));
    els.npSeek.setAttribute("aria-valuenow", String(Math.round(current)));
    els.npSeek.setAttribute(
      "aria-valuetext",
      U.fmtTime(current) + " dari " + U.fmtTime(duration)
    );
    if (els.npCurTime) els.npCurTime.textContent = U.fmtTime(current);
    if (els.npDurTime) {
      const remaining = Math.max(0, duration - current);
      els.npDurTime.textContent = duration > 0 ? "-" + U.fmtTime(remaining) : U.fmtTime(0);
    }
  }

  function updateTime(detail) {
    const duration = Math.max(0, Number(detail && detail.duration) || 0);
    const current = Math.max(0, Number(detail && detail.currentTime) || 0);
    const ratio = duration > 0 ? U.clamp(current / duration, 0, 1) : 0;
    const buffer = U.clamp(Number(detail && detail.buffered) || 0, 0, 1);

    state.lastTimeDetail = { currentTime: current, duration, buffered: buffer };

    if (els.seek) {
      els.seek.style.setProperty("--pct", (ratio * 100).toFixed(3) + "%");
      els.seek.style.setProperty("--buffer", (buffer * 100).toFixed(3) + "%");
      els.seek.setAttribute("aria-valuemin", "0");
      els.seek.setAttribute("aria-valuemax", String(Math.round(duration)));
      els.seek.setAttribute("aria-valuenow", String(Math.round(current)));
      els.seek.setAttribute("aria-valuetext", U.fmtTime(current) + " dari " + U.fmtTime(duration));
      if (AM.I18n && typeof AM.I18n.apply === "function") AM.I18n.apply(els.seek);
    }
    if (els.curTime) els.curTime.textContent = U.fmtTime(current);
    if (els.durTime) els.durTime.textContent = U.fmtTime(duration);
    updateNowPlayingTime(detail);
  }

  function updateVolume(detail) {
    const volume = U.clamp(Number(detail && detail.volume) || 0, 0, 1);
    const muted = !!(detail && detail.muted);
    if (els.volume) {
      els.volume.style.setProperty("--pct", volume * 100 + "%");
      els.volume.setAttribute("aria-valuenow", String(Math.round(volume * 100)));
      els.volume.setAttribute("aria-valuetext", muted ? "Bisu" : Math.round(volume * 100) + "%");
      if (AM.I18n && typeof AM.I18n.apply === "function") AM.I18n.apply(els.volume);
    }
    if (els.btnMute) {
      const name = muted || volume === 0 ? "volume-x" : volume < 0.5 ? "volume-1" : "volume-2";
      U.setIconIn(els.btnMute, name);
      els.btnMute.setAttribute("title", muted ? "Bunyikan" : "Bisukan");
      els.btnMute.setAttribute("aria-label", muted ? "Bunyikan" : "Bisukan");
      els.btnMute.setAttribute("aria-pressed", muted ? "true" : "false");
    }
  }

  function syncTrackRows() {
    const currentId = P.state.currentId;
    const playing = P.state.isPlaying;
    $$("#view .track-row[data-track-id]").forEach((row) => {
      const current = row.dataset.trackId === currentId;
      row.classList.toggle("is-current", current);
      row.classList.toggle("is-playing", current && playing);
    });
  }

  /* ------------------------------------------------------------------------
     Antrean
     ------------------------------------------------------------------------ */

  function renderQueue() {
    if (!els.queueBody) return;
    const queue = P.getQueue();
    els.queueBody.innerHTML = AM.Views.queueHTML();
    if (els.queueCount) {
      els.queueCount.textContent = queue.queue.length + " lagu";
    }
    if (els.queueClear) els.queueClear.disabled = !queue.queue.length;
    if (AM.I18n && typeof AM.I18n.apply === "function") {
      AM.I18n.apply(els.queueBody);
      AM.I18n.apply(els.queueCount);
    }
    updateQueueIndicator();
  }

  function updateQueueIndicator() {
    $$(".queue-toggle").forEach((button) => {
      button.classList.toggle("has-unread", state.queueNotificationUnread);
    });
  }

  function setQueueOpen(open) {
    if (open && state.lyricsOpen) setLyricsOpen(false);
    state.queueOpen = !!open;
    if (state.queueOpen) state.queueNotificationUnread = false;
    if (els.queuePanel) {
      els.queuePanel.classList.toggle("is-open", state.queueOpen);
      els.queuePanel.setAttribute("aria-hidden", state.queueOpen ? "false" : "true");
    }
    if (els.btnQueue) els.btnQueue.setAttribute("aria-pressed", state.queueOpen ? "true" : "false");
    if (els.topbarQueue) els.topbarQueue.setAttribute("aria-pressed", state.queueOpen ? "true" : "false");
    updateQueueIndicator();
    if (state.queueOpen) renderQueue();
  }

  function toggleQueue() {
    setQueueOpen(!state.queueOpen);
  }

  /* ------------------------------------------------------------------------
     Lirik
     ------------------------------------------------------------------------ */

  function parseLyrics(raw) {
    const text = String(raw || "").replace(/\r\n?/g, "\n").trim();
    if (!text) return { synced: [], plain: [] };
    const lines = text.split("\n");
    const timeTag = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
    const synced = [];
    const plain = [];
    let hasTimestamps = false;

    lines.forEach((line) => {
      timeTag.lastIndex = 0;
      const stamps = [];
      let match = timeTag.exec(line);
      while (match) {
        hasTimestamps = true;
        const fraction = match[3] ? Number("0." + match[3]) : 0;
        stamps.push((Number(match[1]) || 0) * 60 + (Number(match[2]) || 0) + fraction);
        match = timeTag.exec(line);
      }
      const content = line.replace(timeTag, "").trim();
      if (!content) return;
      if (/^\[(ar|ti|al|by|offset|re|ve|length):/i.test(content)) return;
      if (stamps.length) {
        stamps.forEach((time) => synced.push({ time, text: content }));
      } else if (!hasTimestamps) {
        plain.push(content);
      }
    });

    if (!hasTimestamps) return { synced: [], plain };
    synced.sort((a, b) => a.time - b.time);
    return { synced, plain: [] };
  }

  function lyricsEmptyHTML() {
    return (
      '<div class="lyrics-empty">' +
      icon("lyrics") +
      "<p><strong>Lirik tidak tersedia</strong></p>" +
      "<p>Lirik tidak ditemukan di file atau katalog lirik online.</p>" +
      "</div>"
    );
  }

  function lyricsLoadingHTML() {
    return (
      '<div class="lyrics-empty">' +
      icon("lyrics") +
      "<p><strong>Mencari lirik…</strong></p>" +
      "<p>Lirik dicari berdasarkan judul dan artis lagu.</p>" +
      "</div>"
    );
  }

  function lyricsFailedHTML() {
    return (
      '<div class="lyrics-empty">' +
      icon("lyrics") +
      "<p><strong>Lirik gagal dimuat</strong></p>" +
      '<button class="btn btn--secondary btn--small" type="button" data-action="lyrics-retry">' +
      icon("refresh") +
      "<span>Coba lagi</span></button></div>"
    );
  }

  function lyricsTranslitHTML(text) {
    if (!AM.Romanize || typeof AM.Romanize.romanize !== "function") return "";
    const value = AM.Romanize.romanize(text);
    return value ? '<span class="lyrics-line__translit">' + U.esc(value) + "</span>" : "";
  }

  function renderLyricsPanel() {
    if (!els.lyricsBody) return;
    const track = P.currentTrack();
    const parsed = parseLyrics(track && track.lyrics);
    const synced = parsed.synced.length > 0;
    const hasLyrics = synced || parsed.plain.length > 0;
    state.lyricsActiveIndex = -1;
    els.lyricsBody.classList.toggle("is-static", !synced);

    if (els.lyricsTitle) {
      els.lyricsTitle.textContent = track ? track.title : "Lirik";
      if (track) els.lyricsTitle.setAttribute("data-i18n-skip", "");
      else els.lyricsTitle.removeAttribute("data-i18n-skip");
    }
    if (els.lyricsArtist) {
      els.lyricsArtist.textContent = track ? track.artist || "" : "";
      els.lyricsArtist.hidden = !track || !track.artist;
    }
    if (els.lyricsMeta) {
      if (!track) {
        els.lyricsMeta.textContent = "Pilih lagu untuk melihat lirik";
      } else if (!hasLyrics && state.lyricsLoadingTrackId === track.id) {
        els.lyricsMeta.textContent = "Mencari lirik…";
      } else if (!hasLyrics) {
        els.lyricsMeta.textContent =
          state.lyricsFailedTrackId === track.id
            ? "Gagal memuat lirik"
            : "Lirik tidak tersedia";
      } else {
        els.lyricsMeta.textContent = synced ? "Lirik sinkron" : "Lirik teks";
      }
    }
    if (els.lyricsHint) {
      els.lyricsHint.textContent = synced ? "Ketuk baris untuk melompat" : "Lirik file atau LRCLIB";
      els.lyricsHint.hidden = !synced;
    }

    if (!track || !hasLyrics) {
      if (track && state.lyricsLoadingTrackId === track.id) {
        els.lyricsBody.innerHTML = lyricsLoadingHTML();
      } else if (track && state.lyricsFailedTrackId === track.id) {
        els.lyricsBody.innerHTML = lyricsFailedHTML();
      } else if (track && state.lyricsSearchedTrackIds.has(track.id)) {
        els.lyricsBody.innerHTML = lyricsEmptyHTML();
      } else if (track && AM.Lyrics) {
        requestLyrics(track);
      } else {
        els.lyricsBody.innerHTML = lyricsEmptyHTML();
      }
      return;
    }

    if (synced) {
      els.lyricsBody.innerHTML =
        '<div class="lyrics-synced">' +
        parsed.synced
          .map(
            (line, index) =>
              '<button class="lyrics-line" type="button" data-action="lyrics-seek" data-time="' +
              line.time.toFixed(2) +
              '" data-index="' +
              index +
              '"><span class="lyrics-line__text">' +
              U.esc(line.text) +
              "</span>" +
              lyricsTranslitHTML(line.text) +
              "</button>"
          )
          .join("") +
        "</div>";
    } else {
      els.lyricsBody.innerHTML =
        '<div class="lyrics-plain">' +
        parsed.plain.map((line) => "<p>" + U.esc(line) + lyricsTranslitHTML(line) + "</p>").join("") +
        "</div>";
    }
    updateLyricsHighlight(P.state.currentTime, true);
  }

  async function requestLyrics(track, options) {
    const token = ++state.lyricsRequestToken;
    state.lyricsLoadingTrackId = track.id;
    state.lyricsFailedTrackId = "";
    if (els.lyricsMeta) els.lyricsMeta.textContent = "Mencari lirik…";
    els.lyricsBody.innerHTML = lyricsLoadingHTML();
    try {
      const result = await AM.Lyrics.lookup(track, options);
      if (
        token !== state.lyricsRequestToken ||
        !state.lyricsOpen ||
        !P.currentTrack() ||
        P.currentTrack().id !== track.id
      ) {
        return;
      }
      state.lyricsLoadingTrackId = "";
      state.lyricsSearchedTrackIds.add(track.id);
      if (result && result.lyrics) track.lyrics = result.lyrics;
      renderLyricsPanel();
    } catch (error) {
      if (token !== state.lyricsRequestToken) return;
      console.warn("[app] gagal memuat lirik:", error);
      state.lyricsLoadingTrackId = "";
      state.lyricsFailedTrackId = track.id;
      renderLyricsPanel();
    }
  }

  function updateLyricsHighlight(currentTime, force) {
    if (!state.lyricsOpen || !els.lyricsBody) return;
    const lines = $$(".lyrics-line", els.lyricsBody);
    if (!lines.length) return;
    const time = Number(currentTime) || 0;
    let active = -1;
    for (let i = 0; i < lines.length; i += 1) {
      const at = Number(lines[i].dataset.time) || 0;
      if (at <= time + 0.2) active = i;
      else break;
    }
    if (!force && active === state.lyricsActiveIndex) return;
    const previous = state.lyricsActiveIndex;
    state.lyricsActiveIndex = active;
    lines.forEach((line, index) => {
      const isActive = index === active;
      line.classList.toggle("is-active", isActive);
      if (isActive) line.setAttribute("aria-current", "true");
      else line.removeAttribute("aria-current");
      line.style.setProperty("--dist", String(active < 0 ? 6 : Math.abs(index - active)));
    });
    const line = lines[active];
    if (!line) {
      // Sebelum baris pertama (atau saat lagu diulang), kembali ke awal lirik.
      if ((previous >= 0 || force) && els.lyricsBody.scrollTop > 0) {
        scrollLyricsToTop(!!force);
      }
      return;
    }
    // Saat pengguna menggeser sendiri, jangan tarik paksa ke baris aktif.
    if (!force && Date.now() < state.lyricsUserScrollUntil) return;
    scrollLyricsTo(line, !!force);
  }

  // Baris aktif ditahan di sekitar 42% tinggi area lirik, seperti Apple Music.
  const LYRICS_ANCHOR = 0.42;
  const LYRICS_USER_PAUSE_MS = 4200;

  function getLyricsScrollTarget(line) {
    const body = els.lyricsBody;
    if (!body || !line) return 0;
    const box = body.getBoundingClientRect();
    const rect = line.getBoundingClientRect();
    const target =
      body.scrollTop + (rect.top - box.top) - box.height * LYRICS_ANCHOR + rect.height / 2;
    return U.clamp(target, 0, Math.max(0, body.scrollHeight - box.height));
  }

  function stopLyricsScroll() {
    if (state.lyricsScrollFrame) window.cancelAnimationFrame(state.lyricsScrollFrame);
    state.lyricsScrollFrame = 0;
    state.lyricsScrollLastTime = 0;
  }

  function animateLyricsScroll(timestamp) {
    const body = els.lyricsBody;
    if (!body || !state.lyricsOpen) {
      stopLyricsScroll();
      return;
    }
    const line =
      state.lyricsActiveIndex >= 0
        ? $$(".lyrics-line", body)[state.lyricsActiveIndex]
        : null;
    if (state.lyricsActiveIndex >= 0 && !line) {
      stopLyricsScroll();
      return;
    }

    const elapsed = state.lyricsScrollLastTime
      ? Math.min(timestamp - state.lyricsScrollLastTime, 32)
      : 16;
    state.lyricsScrollLastTime = timestamp;
    const target = line ? getLyricsScrollTarget(line) : 0;
    const remaining = target - body.scrollTop;
    if (Math.abs(remaining) < 0.5) {
      body.scrollTop = target;
      stopLyricsScroll();
      return;
    }

    body.scrollTop += remaining * (1 - Math.exp(-elapsed / 220));
    state.lyricsScrollFrame = window.requestAnimationFrame(animateLyricsScroll);
  }

  function scrollLyricsToTop(instant) {
    const body = els.lyricsBody;
    if (!body) return;
    stopLyricsScroll();
    if (instant || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      body.scrollTop = 0;
      return;
    }
    state.lyricsActiveIndex = -1;
    state.lyricsScrollFrame = window.requestAnimationFrame(animateLyricsScroll);
  }

  function scrollLyricsTo(line, instant) {
    if (!els.lyricsBody || !line) return;
    const body = els.lyricsBody;
    const top = getLyricsScrollTarget(line);
    if (Math.abs(top - body.scrollTop) < 1.5) return;
    if (instant || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      stopLyricsScroll();
      body.scrollTop = top;
      return;
    }
    if (!state.lyricsScrollFrame) {
      state.lyricsScrollLastTime = 0;
      state.lyricsScrollFrame = window.requestAnimationFrame(animateLyricsScroll);
    }
  }

  function markLyricsUserScroll() {
    if (!state.lyricsOpen) return;
    stopLyricsScroll();
    state.lyricsUserScrollUntil = Date.now() + LYRICS_USER_PAUSE_MS;
    if (state.lyricsScrollTimer) window.clearTimeout(state.lyricsScrollTimer);
    state.lyricsScrollTimer = window.setTimeout(() => {
      state.lyricsScrollTimer = 0;
      if (!state.lyricsOpen) return;
      const lines = $$(".lyrics-line", els.lyricsBody);
      scrollLyricsTo(lines[state.lyricsActiveIndex], false);
    }, LYRICS_USER_PAUSE_MS + 60);
  }

  function setLyricsOpen(open) {
    const next = !!open;
    if (next === state.lyricsOpen) return;
    if (next && !P.currentTrack()) return;
    if (next && state.queueOpen) setQueueOpen(false);
    if (next && !state.nowPlayingOpen) {
      setNowPlayingOpen(true);
      // Batal membuka lirik bila Now Playing tidak jadi terbuka (mis. tidak
      // ada lagu aktif).
      if (!state.nowPlayingOpen) return;
    }
    state.lyricsOpen = next;

    if (state.lyricsScrollTimer) {
      window.clearTimeout(state.lyricsScrollTimer);
      state.lyricsScrollTimer = 0;
    }
    stopLyricsScroll();
    state.lyricsUserScrollUntil = 0;

    if (!next) {
      state.lyricsRequestToken += 1;
      state.lyricsLoadingTrackId = "";
    }
    if (els.lyricsPanel) {
      // Panel lirik tidak pernah display:none agar transisi buka/tutup tetap
      // berjalan; sembunyikan lewat aria-hidden + CSS (opacity/visibility).
      els.lyricsPanel.setAttribute("aria-hidden", next ? "false" : "true");
    }
    $$(".lyrics-toggle").forEach((button) => {
      button.setAttribute("aria-pressed", next ? "true" : "false");
      button.title = next ? "Tutup lirik" : "Buka lirik";
      button.setAttribute("aria-label", next ? "Tutup lirik" : "Buka lirik");
    });
    if (els.nowPlaying) els.nowPlaying.classList.toggle("now-playing--lyrics", next);

    if (next) {
      // renderLyricsPanel() langsung menggulir ke baris aktif, jadi posisi
      // gulir tidak perlu direset saat menutup (bisa terlihat melompat).
      renderLyricsPanel();
    }
  }

  function toggleLyrics() {
    setLyricsOpen(!state.lyricsOpen);
  }

  /* ------------------------------------------------------------------------
     Timer tidur
     ------------------------------------------------------------------------ */

  function formatSleepRemaining(ms) {
    const total = Math.max(0, Math.ceil((Number(ms) || 0) / 1000));
    const minutes = Math.floor(total / 60);
    const seconds = total % 60;
    return minutes + ":" + String(seconds).padStart(2, "0");
  }

  function updateSleepTimerUI(timer) {
    const value = timer || P.getSleepTimer();
    const active = value.mode !== "off";
    const label =
      value.mode === "track" ? "akhir lagu" : formatSleepRemaining(value.remainingMs);

    if (els.btnSleep) {
      els.btnSleep.classList.toggle("is-active", active);
      els.btnSleep.setAttribute("aria-pressed", active ? "true" : "false");
      const title = active ? "Timer tidur · " + label : "Timer tidur";
      els.btnSleep.title = title;
      els.btnSleep.setAttribute("aria-label", title);
    }
    if (els.sleepTime) {
      els.sleepTime.hidden = !active;
      els.sleepTime.textContent = active ? (value.mode === "track" ? "1 lagu" : label) : "";
    }

    const settingsText = document.getElementById("settingsSleepText");
    if (settingsText) {
      settingsText.textContent = !active
        ? "Nonaktif — pemutaran berhenti mengikuti pilihanmu."
        : value.mode === "track"
          ? "Akan berhenti setelah lagu ini selesai."
          : "Berhenti otomatis dalam " + label + ".";
    }
  }

  function openSleepMenu(anchor) {
    const timer = P.getSleepTimer();
    const items = [5, 10, 15, 30, 45, 60].map((minutes) => ({
      label: minutes + " menit",
      icon: "clock",
      onSelect: () => {
        P.setSleepTimer(minutes);
        toast("Timer tidur: " + minutes + " menit.", { icon: "clock" });
      }
    }));
    items.push("divider", {
      label: "Akhir lagu",
      icon: "music",
      onSelect: () => {
        P.setSleepTimer("track");
        toast("Pemutaran berhenti setelah lagu ini selesai.", { icon: "clock" });
      }
    });
    if (timer.mode !== "off") {
      items.push("divider", {
        label: "Batalkan timer",
        icon: "x",
        onSelect: () => {
          P.cancelSleepTimer();
          toast("Timer tidur dibatalkan.");
        }
      });
    }
    UI.contextMenu({ anchor, items });
  }

  /* ------------------------------------------------------------------------
     Slider
     ------------------------------------------------------------------------ */

  function bindPlayerControls() {
    if (els.btnPlay) {
      els.btnPlay.addEventListener("click", () => {
        state.blockedNotified = false;
        P.toggle();
      });
    }
    if (els.btnPrev) els.btnPrev.addEventListener("click", () => P.prev());
    if (els.btnNext) els.btnNext.addEventListener("click", () => P.next(true));
    if (els.btnShuffle) els.btnShuffle.addEventListener("click", () => P.toggleShuffle());
    if (els.btnRepeat) els.btnRepeat.addEventListener("click", () => P.cycleRepeat());
    if (els.btnMute) els.btnMute.addEventListener("click", () => P.toggleMute());
    if (els.btnSleep) els.btnSleep.addEventListener("click", () => openSleepMenu(els.btnSleep));

    if (els.playerLike) {
      els.playerLike.addEventListener("click", () => {
        if (P.state.currentId) toggleLike(P.state.currentId);
      });
    }
    if (els.playerDownload) {
      els.playerDownload.addEventListener("click", () => downloadCurrentTrack());
    }
    if (els.playerArtButton) els.playerArtButton.addEventListener("click", openNowPlaying);
    if (els.playerTitle) els.playerTitle.addEventListener("click", openNowPlaying);
    if (els.playerArtist) els.playerArtist.addEventListener("click", openCurrentArtist);
    if (els.player) {
      els.player.addEventListener("click", (event) => {
        const target = event.target instanceof Element ? event.target : null;
        if (!target || target.closest("button, a, input, [role='slider']")) return;
        openNowPlaying();
      });
    }

    if (els.npClose) els.npClose.addEventListener("click", closeNowPlaying);
    if (els.npPlay) {
      els.npPlay.addEventListener("click", () => {
        state.blockedNotified = false;
        P.toggle();
      });
    }
    if (els.npPrev) els.npPrev.addEventListener("click", () => P.prev());
    if (els.npNext) els.npNext.addEventListener("click", () => P.next(true));
    if (els.npShuffle) els.npShuffle.addEventListener("click", () => P.toggleShuffle());
    if (els.npRepeat) els.npRepeat.addEventListener("click", () => P.cycleRepeat());
    if (els.npLike) {
      els.npLike.addEventListener("click", () => {
        if (P.state.currentId) toggleLike(P.state.currentId);
      });
    }
    if (els.npExpand) {
      els.npExpand.addEventListener("click", () => {
        if (document.fullscreenElement) {
          document.exitFullscreen().catch(() => {});
        } else {
          document.documentElement.requestFullscreen().catch(() => {});
        }
      });
    }

    if (els.lyricsBody) {
      els.lyricsBody.addEventListener("wheel", markLyricsUserScroll, { passive: true });
      els.lyricsBody.addEventListener("touchmove", markLyricsUserScroll, { passive: true });
      els.lyricsBody.addEventListener("keydown", (event) => {
        if (["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "].includes(event.key)) {
          markLyricsUserScroll();
        }
      });
    }

    // Saat tab kembali terlihat, gulir halus bisa tertinggal; luruskan posisi
    // baris aktif tanpa animasi agar tidak tampil di luar layar.
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState !== "visible" || !state.lyricsOpen || !els.lyricsBody) return;
      const lines = $$(".lyrics-line", els.lyricsBody);
      const line = lines[state.lyricsActiveIndex];
      if (line) scrollLyricsTo(line, true);
    });

    if (els.btnQueue) els.btnQueue.addEventListener("click", toggleQueue);
    if (els.topbarQueue) els.topbarQueue.addEventListener("click", toggleQueue);
    $$(".lyrics-toggle").forEach((button) => {
      button.addEventListener("click", toggleLyrics);
    });
    if (els.queueClose) els.queueClose.addEventListener("click", () => setQueueOpen(false));
    if (els.queueClear) {
      els.queueClear.addEventListener("click", () => {
        if (!P.getQueue().queue.length) return;
        P.clearQueue();
        toast("Antrean dibersihkan.");
      });
    }

    bindSeek();
    bindVolume();
  }

  function openExternalUrl(url) {
    if (!url) return false;
    try {
      const win = window.open(url, "_blank", "noopener,noreferrer");
      if (win) win.opener = null;
      return true;
    } catch (error) {
      return false;
    }
  }

  function openCurrentArtist() {
    const track = P.currentTrack();
    if (!track) return;
    if (track.online) {
      navigate("/search?q=" + encodeURIComponent(track.artist));
      return;
    }
    navigate("/artist/" + encodeURIComponent(track.artistKey));
  }

  function bindSeek() {
    bindSeekElement(els.seek, els.curTime);
    bindSeekElement(els.npSeek, els.npCurTime);
  }

  function bindSeekElement(el, timeEl) {
    if (!el) return;
    let dragging = false;
    let lastRatio = 0;

    function ratioFromEvent(event) {
      const rect = el.getBoundingClientRect();
      if (!rect.width) return 0;
      return U.clamp((event.clientX - rect.left) / rect.width, 0, 1);
    }

    function preview(ratio) {
      const duration = Number(P.state.duration) || 0;
      if (!(duration > 0)) return;
      lastRatio = ratio;
      el.style.setProperty("--pct", (ratio * 100).toFixed(3) + "%");
      if (timeEl) timeEl.textContent = U.fmtTime(ratio * duration);
      el.setAttribute("aria-valuenow", String(Math.round(ratio * duration)));
      el.setAttribute("aria-valuetext", U.fmtTime(ratio * duration) + " dari " + U.fmtTime(duration));
    }

    function finish(event) {
      if (!dragging) return;
      dragging = false;
      P.state.seeking = false;
      el.classList.remove("is-dragging");
      if (event && typeof event.clientX === "number") lastRatio = ratioFromEvent(event);
      const duration = Number(P.state.duration) || 0;
      if (duration > 0) P.seekTo(lastRatio * duration);
    }

    el.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || !(Number(P.state.duration) > 0)) return;
      dragging = true;
      P.state.seeking = true;
      el.classList.add("is-dragging");
      if (el.setPointerCapture) {
        try {
          el.setPointerCapture(event.pointerId);
        } catch (error) {
          /* Abaikan. */
        }
      }
      preview(ratioFromEvent(event));
      event.preventDefault();
    });

    el.addEventListener("pointermove", (event) => {
      if (!dragging) return;
      preview(ratioFromEvent(event));
    });

    el.addEventListener("pointerup", finish);
    el.addEventListener("pointercancel", finish);

    el.addEventListener("keydown", (event) => {
      const duration = Number(P.state.duration) || 0;
      if (!(duration > 0)) return;
      let handled = true;
      if (event.key === "ArrowRight") P.seekBy(5);
      else if (event.key === "ArrowLeft") P.seekBy(-5);
      else if (event.key === "Home") P.seekTo(0);
      else if (event.key === "End") P.seekTo(duration);
      else if (event.key === "ArrowUp") P.seekBy(5);
      else if (event.key === "ArrowDown") P.seekBy(-5);
      else handled = false;
      if (handled) {
        event.preventDefault();
        event.stopPropagation();
      }
    });
  }

  function bindVolume() {
    bindVolumeElement(els.volume);
  }

  function bindVolumeElement(el) {
    if (!el) return;
    let dragging = false;

    function ratioFromEvent(event) {
      const rect = el.getBoundingClientRect();
      if (el.getAttribute("aria-orientation") === "vertical") {
        if (!rect.height) return 0;
        // Rail vertikal: bawah = 0%, atas = 100%.
        return U.clamp((rect.bottom - event.clientY) / rect.height, 0, 1);
      }
      if (!rect.width) return 0;
      return U.clamp((event.clientX - rect.left) / rect.width, 0, 1);
    }

    el.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      dragging = true;
      el.classList.add("is-dragging");
      if (el.setPointerCapture) {
        try {
          el.setPointerCapture(event.pointerId);
        } catch (error) {
          /* Abaikan. */
        }
      }
      P.setVolume(ratioFromEvent(event));
      event.preventDefault();
    });

    el.addEventListener("pointermove", (event) => {
      if (!dragging) return;
      P.setVolume(ratioFromEvent(event));
    });

    function finish() {
      if (!dragging) return;
      dragging = false;
      el.classList.remove("is-dragging");
    }

    el.addEventListener("pointerup", finish);
    el.addEventListener("pointercancel", finish);

    el.addEventListener("keydown", (event) => {
      let handled = true;
      if (event.key === "ArrowRight" || event.key === "ArrowUp") P.setVolume(P.state.volume + 0.05);
      else if (event.key === "ArrowLeft" || event.key === "ArrowDown") P.setVolume(P.state.volume - 0.05);
      else if (event.key === "Home") P.setVolume(0);
      else if (event.key === "End") P.setVolume(1);
      else handled = false;
      if (handled) {
        event.preventDefault();
        event.stopPropagation();
      }
    });

    el.addEventListener(
      "wheel",
      (event) => {
        event.preventDefault();
        P.setVolume(P.state.volume + (event.deltaY < 0 ? 0.05 : -0.05));
      },
      { passive: false }
    );
  }

  /* ------------------------------------------------------------------------
     Chrome / event global
     ------------------------------------------------------------------------ */

  function bindChrome() {
    const kbd = $(".search-pill__kbd");
    if (kbd) kbd.textContent = U.isMac() ? "⌘K" : "Ctrl K";

    if (els.menuBtn) els.menuBtn.addEventListener("click", openSidebar);
    if (els.sidebarClose) els.sidebarClose.addEventListener("click", closeSidebar);
    if (els.sidebarScrim) els.sidebarScrim.addEventListener("click", closeSidebar);
    if (els.sidebarSearch) els.sidebarSearch.addEventListener("click", openSearch);
    if (els.topbarSearch) els.topbarSearch.addEventListener("click", openSearch);
    if (els.themeToggle) els.themeToggle.addEventListener("click", toggleTheme);
    if (els.sidebarImport) els.sidebarImport.addEventListener("click", () => openImportDialog());
    if (els.topbarImport) els.topbarImport.addEventListener("click", () => openImportDialog());
    if (els.topbarProfile) {
      els.topbarProfile.addEventListener("click", () => openProfileMenu(els.topbarProfile));
      if (AM.Account && typeof AM.Account.on === "function") {
        AM.Account.on("change", () => {
          renderTopbarProfile();
          updateYouTubeHeaderButton();
        });
      }
      renderTopbarProfile();
      updateYouTubeHeaderButton();
      if (AM.Account && AM.Account.getStatus().connected) {
        AM.Account.syncPlaylists().catch(() => null);
      }
    }
    if (els.sidebarPickYouTube) {
      els.sidebarPickYouTube.addEventListener("click", () => openYouTubePlaylistPicker());
    }
    if (els.sidebarImportPlaylist) {
      els.sidebarImportPlaylist.addEventListener("click", () => openImportPlaylistDialog());
    }
    if (els.sidebarNewPlaylist) {
      els.sidebarNewPlaylist.addEventListener("click", () => createPlaylistInteractive());
    }

    if (els.backBtn) els.backBtn.addEventListener("click", () => history.back());
    if (els.forwardBtn) els.forwardBtn.addEventListener("click", () => history.forward());

    if (els.view) {
      els.view.addEventListener("scroll", U.throttle(updateTopbarScrolled, 80), { passive: true });
    }

    if (els.fileInput) {
      els.fileInput.addEventListener("change", () => {
        const files = Array.from(els.fileInput.files || []);
        els.fileInput.value = "";
        if (files.length) startImport(files);
      });
    }
    if (els.folderInput) {
      els.folderInput.addEventListener("change", () => {
        const files = Array.from(els.folderInput.files || []);
        els.folderInput.value = "";
        if (files.length) startImport(files);
      });
    }
    if (els.backupInput) {
      els.backupInput.addEventListener("change", handleBackupInputChange);
    }

    const skip = $(".skip-link");
    if (skip) {
      skip.addEventListener("click", (event) => {
        event.preventDefault();
        if (els.view) els.view.focus();
      });
    }

    window.addEventListener("popstate", (event) => {
      const candidate = event.state && typeof event.state.appIndex === "number" ? event.state.appIndex : -1;
      // Riwayat lama (#/songs) tetap diarahkan ke path bersih saat tombol kembali dipakai.
      if (location.hash.startsWith("#/")) {
        history.replaceState(event.state, "", normalizePath(location.hash));
      }
      const path = normalizePath(currentPath());
      let index = candidate;
      if (index < 0 || index >= state.history.length || state.history[index] !== path) {
        const found = state.history.lastIndexOf(path);
        if (found >= 0) {
          index = found;
        } else {
          state.history = state.history.slice(0, state.historyIndex + 1);
          state.history.push(path);
          index = state.history.length - 1;
          // Jangan push state baru di sini; cukup perbarui indeks internal.
          history.replaceState({ appIndex: index }, "", path);
        }
      }
      state.historyIndex = index;
      renderRoute({ focusSearch: false });
      trackPageView();
      closeSidebar();
      UI.closeMenu();
    });

    window.addEventListener("resize", () => {
      if (window.innerWidth > 900) closeSidebar();
    });

    bindGlobalDrop();
  }

  function updateTopbarOnScroll() {
    updateTopbarScrolled();
  }

  /* ------------------------------------------------------------------------
     Aksi terdelegasi
     ------------------------------------------------------------------------ */

  function bindDelegatedActions() {
    document.addEventListener("click", (event) => {
      if (event.defaultPrevented) return;
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;

      const actionEl = target.closest("[data-action]");
      if (actionEl) {
        event.preventDefault();
        Promise.resolve(dispatchAction(actionEl)).catch((error) => {
          console.error("[app] aksi gagal:", error);
          toast("Terjadi kesalahan. Coba lagi.", { type: "error" });
        });
        return;
      }

      const link = target.closest("a[href]");
      if (link) {
        const href = link.getAttribute("href") || "";
        // Hanya link internal berbasis path; anchor (#...) dan berkas dibiarkan.
        if (!href.startsWith("/") || href.startsWith("//")) return;
        if (link.hasAttribute("download") || link.target === "_blank") return;
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;

        let url;
        try {
          url = new URL(link.href, location.href);
        } catch (error) {
          return;
        }
        if (url.origin !== location.origin) return;

        // Path dengan ekstensi (css, js, gambar, audio) bukan halaman aplikasi.
        const lastSegment = url.pathname.split("/").pop() || "";
        if (lastSegment.includes(".")) return;

        event.preventDefault();
        navigate(url.pathname + url.search, { focusSearch: true });
      }
    });

    document.addEventListener("keydown", (event) => {
      if (event.defaultPrevented) return;
      if (event.key !== "Enter" && event.key !== " ") return;
      const target = event.target instanceof Element ? event.target : null;
      if (!target || !target.matches('[data-action][role="button"]')) return;
      if (target.closest("button, a")) return;
      event.preventDefault();
      Promise.resolve(dispatchAction(target)).catch((error) => {
        console.error("[app] aksi gagal:", error);
        toast("Terjadi kesalahan. Coba lagi.", { type: "error" });
      });
    });

    document.addEventListener("dblclick", (event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target || target.closest("button, a, input")) return;
      const row = target.closest(".track-row[data-track-id]");
      if (!row) return;
      playFromRow(row.dataset.trackId, row);
    });

    document.addEventListener("input", (event) => {
      const target = event.target;
      if (!target) return;
      if (target.id === "searchInput") handleSearchInput(target.value);
    });

    document.addEventListener("keydown", (event) => {
      const target = event.target;
      if (!target) return;
      if (target.id !== "searchInput") return;
      if (event.key === "Enter") {
        const value = target.value.trim();
        if (!value) return;
        event.preventDefault();
        playSearch(value);
      } else if (event.key === "Escape" && target.value) {
        event.preventDefault();
        setSearchQuery("");
      }
    });
  }

  async function dispatchAction(actionEl) {
    const action = actionEl.dataset.action;
    switch (action) {
      case "open-import":
        openImportDialog();
        return;
      case "load-demo":
        return loadDemo();
      case "new-playlist":
        return createPlaylistInteractive();
      case "wrapped-play": {
        const trackId = actionEl.dataset.trackId || "";
        const track = resolveTrack(trackId);
        if (!track) {
          toast("Lagu ini tidak lagi tersedia di perangkat ini.", {
            type: "error"
          });
          return;
        }
        // Putar dari trek yang diklik, lalu lanjut ke peringkat di bawahnya
        // yang masih bisa diputar.
        const list = actionEl.closest(".wrapped-rank-list");
        const ids = list
          ? Array.from(list.querySelectorAll("[data-track-id]"))
              .map((row) => row.dataset.trackId)
              .filter((id) => id && resolveTrack(id))
          : [];
        if (!ids.includes(trackId)) ids.unshift(trackId);
        playQueueIds(ids, trackId, { type: "wrapped", label: "Wrapped" });
        return;
      }
      case "wrapped-card": {
        const Card = AM.WrappedCard;
        const report = Card ? currentWrappedReport() : null;
        if (!Card || typeof Card.download !== "function" || !report) {
          toast("Gagal membuat kartu Wrapped.", { type: "error" });
          return;
        }
        return Promise.resolve(Card.download(report))
          .then(function () {
            toast("Kartu Wrapped diunduh.", { type: "success" });
          })
          .catch(function (error) {
            console.error("[app] gagal membuat kartu Wrapped:", error);
            toast("Gagal membuat kartu Wrapped.", { type: "error" });
          });
      }
      case "wrapped-share": {
        const Card = AM.WrappedCard;
        const report = Card ? currentWrappedReport() : null;
        if (!Card || typeof Card.share !== "function" || !report) {
          toast("Gagal membagikan kartu Wrapped.", { type: "error" });
          return;
        }
        return Promise.resolve(Card.share(report))
          .then(function (result) {
            if (!result || result.cancelled) return;
            toast(result.shared ? "Kartu Wrapped dibagikan." : "Kartu Wrapped diunduh.", {
              type: "success"
            });
          })
          .catch(function (error) {
            console.error("[app] gagal membagikan kartu Wrapped:", error);
            toast("Gagal membagikan kartu Wrapped.", { type: "error" });
          });
      }
      case "open-album":
        if (actionEl.dataset.key) navigate("/album/" + encodeURIComponent(actionEl.dataset.key));
        return;
      case "open-artist":
        if (actionEl.dataset.key) navigate("/artist/" + encodeURIComponent(actionEl.dataset.key));
        return;
      case "open-playlist":
        if (actionEl.dataset.key) navigate("/playlist/" + encodeURIComponent(actionEl.dataset.key));
        return;
      case "open-genre":
        if (actionEl.dataset.key) navigate("/genre/" + encodeURIComponent(actionEl.dataset.key));
        return;
      case "play-album":
        return playAlbum(actionEl.dataset.key, false);
      case "shuffle-album":
        return playAlbum(actionEl.dataset.key, true);
      case "queue-album":
        return queueAlbum(actionEl.dataset.key);
      case "like-album":
        return likeAlbum(actionEl.dataset.key);
      case "album-menu":
        return openAlbumMenu(actionEl.dataset.key, actionEl);
      case "play-artist":
        return playArtist(actionEl.dataset.key, false);
      case "shuffle-artist":
        return playArtist(actionEl.dataset.key, true);
      case "queue-artist":
        return queueArtist(actionEl.dataset.key);
      case "play-playlist":
        return playPlaylist(actionEl.dataset.key, false);
      case "shuffle-playlist":
        return playPlaylist(actionEl.dataset.key, true);
      case "playlist-add":
        return openAddTracksToPlaylist(actionEl.dataset.key);
      case "playlist-import":
        return openImportDialog({ playlistId: actionEl.dataset.key });
      case "playlist-import-url":
        return openImportPlaylistDialog({ playlistId: actionEl.dataset.key });
      case "playlist-menu":
        return openPlaylistMenu(actionEl.dataset.key, actionEl);
      case "play-genre":
        return playGenre(actionEl.dataset.key, false);
      case "shuffle-genre":
        return playGenre(actionEl.dataset.key, true);
      case "play-track": {
        const row = actionEl.closest(".track-row");
        return playFromRow(actionEl.dataset.id, row);
      }
      case "toggle-like":
        return toggleLike(actionEl.dataset.id);
      case "track-menu":
        return openTrackMenu(actionEl.dataset.id, actionEl);
      case "play-songs":
        return playSongs();
      case "shuffle-library":
        return shuffleLibrary();
      case "shuffle-recent":
        return shuffleRecent();
      case "play-top":
        return playTop(false);
      case "shuffle-top":
        return playTop(true);
      case "clear-history":
        return clearHistoryInteractive();
      case "play-favorites":
        return playFavorites(false);
      case "shuffle-favorites":
        return playFavorites(true);
      case "play-search":
        return playSearch(actionEl.dataset.query || "");
      case "set-search":
        setSearchQuery(actionEl.dataset.q || "");
        return;
      case "clear-search":
        setSearchQuery("");
        return;
      case "search-online":
        return useOnlineSearch(actionEl.dataset.query || "");
      case "search-online-retry":
        return retrySearchOnline(actionEl.dataset.query || "");
      case "search-scope":
        if (AM.Online && typeof AM.Online.setScope === "function") {
          return AM.Online.setScope(actionEl.dataset.scope || "all");
        }
        return;
      case "search-load-more":
        if (AM.Online && typeof AM.Online.loadMore === "function") {
          return AM.Online.loadMore();
        }
        return;
      case "online-queue":
        return queueOnlineTrack(actionEl.dataset.id);
      case "online-menu":
        return openOnlineMenu(actionEl.dataset.id, actionEl);
      case "home-play":
        if (AM.Home) {
          return AM.Home.playTrack(
            actionEl.dataset.section || "rekomendasi",
            actionEl.dataset.id
          );
        }
        return;
      case "home-queue":
        if (AM.Home) return AM.Home.queueTrack(actionEl.dataset.id);
        return;
      case "home-play-section":
        if (AM.Home) {
          return AM.Home.playSection(
            actionEl.dataset.section || "rekomendasi",
            actionEl.dataset.shuffle === "true"
          );
        }
        return;
      case "home-station":
        if (AM.Home) return AM.Home.playStation(actionEl.dataset.id);
        return;
      case "home-seed":
        if (AM.Home) return AM.Home.playSeed(actionEl.dataset.query || "");
        return;
      case "home-refresh":
        if (AM.Home) return AM.Home.refresh();
        return;
      case "sort-songs":
        updateRouteQuery({ sort: actionEl.dataset.sort || "title" });
        return;
      case "sort-albums":
        updateRouteQuery({ sort: actionEl.dataset.sort || "recent" });
        return;
      case "queue-jump":
        if (actionEl.dataset.index != null) {
          P.playQueueIndex(Number(actionEl.dataset.index));
        } else if (actionEl.dataset.id) {
          P.playTrack(actionEl.dataset.id);
        }
        return;
      case "queue-remove":
        if (actionEl.dataset.index != null || actionEl.dataset.id) {
          if (actionEl.dataset.index != null) {
            P.removeQueueIndex(Number(actionEl.dataset.index));
          } else {
            P.removeFromQueue(actionEl.dataset.id);
          }
          if (!P.getQueue().queue.length) toast("Antrean kosong.");
        }
        return;
      case "set-theme":
        applyTheme(actionEl.dataset.theme || "dark", true);
        return;
      case "set-language":
        if (AM.I18n && typeof AM.I18n.setLanguage === "function") {
          AM.I18n.setLanguage(actionEl.dataset.value === "id" ? "id" : "en");
          syncSettingsControls();
        }
        return;
      case "set-shuffle":
        P.setShuffle(actionEl.dataset.value === "true");
        syncSettingsControls();
        return;
      case "set-repeat":
        P.setRepeat(actionEl.dataset.value || "off");
        syncSettingsControls();
        return;
      case "sleep-menu":
        return openSleepMenu(actionEl);
      case "lyrics-seek":
        if (actionEl.dataset.time != null) {
          P.seekTo(Number(actionEl.dataset.time));
          if (!P.state.isPlaying) P.play();
        }
        return;
      case "lyrics-retry": {
        const track = P.currentTrack();
        if (!track || !AM.Lyrics) return;
        state.lyricsFailedTrackId = "";
        state.lyricsSearchedTrackIds.delete(track.id);
        return requestLyrics(track, { force: true });
      }
      case "stats-info":
        return openStatsForNerds();
      case "set-stream-quality":
        return applyStreamQuality(actionEl.dataset.value || "high");
      case "set-download-quality":
        return applyDownloadQuality(actionEl.dataset.value || "best");
      case "set-stats":
        L.setSetting("statsForNerds", actionEl.dataset.value === "true");
        syncSettingsControls();
        syncPlayerBar();
        syncNowPlaying();
        return;
      case "set-discord-presence": {
        const enable = actionEl.dataset.value === "true";
        await L.setSetting("discordPresence", enable);
        if (AM.Presence && typeof AM.Presence.refresh === "function") AM.Presence.refresh();
        syncSettingsControls();
        toast(enable ? "Status Discord diaktifkan." : "Status Discord dimatikan.");
        return;
      }
      case "set-crossfade": {
        const seconds = [2, 4, 8].includes(Number(actionEl.dataset.value))
          ? Number(actionEl.dataset.value)
          : 0;
        await L.setSetting("crossfadeSeconds", seconds);
        syncSettingsControls();
        toast(
          seconds
            ? "Transisi lagu: " + seconds + " detik. Efek terdengar di akhir lagu yang sedang diputar."
            : "Transisi lagu dimatikan."
        );
        return;
      }
      case "set-eq": {
        const enableEq = actionEl.dataset.value === "true";
        await L.setSetting("eqEnabled", enableEq);
        if (enableEq && AM.AudioLab) AM.AudioLab.activate();
        if (AM.AudioLab) AM.AudioLab.applySettings();
        syncSettingsControls();
        return;
      }
      case "set-eq-preset": {
        const preset = String(actionEl.dataset.value || "datar");
        await L.setSetting("eqPreset", preset);
        if (AM.AudioLab && AM.AudioLab.PRESETS[preset]) {
          await L.setSetting("eqGains", AM.AudioLab.PRESETS[preset].slice());
        }
        if (AM.AudioLab) AM.AudioLab.applySettings();
        syncSettingsControls();
        return;
      }
      case "set-mono": {
        await L.setSetting("monoAudio", actionEl.dataset.value === "true");
        if (AM.AudioLab) AM.AudioLab.applySettings();
        syncSettingsControls();
        return;
      }
      case "set-comp": {
        await L.setSetting("compressor", actionEl.dataset.value === "true");
        if (AM.AudioLab) AM.AudioLab.applySettings();
        syncSettingsControls();
        return;
      }
      case "set-speed": {
        const speed = Number(actionEl.dataset.value) || 1;
        P.setPlaybackSpeed(speed);
        syncSettingsControls();
        toast(speed === 1 ? "Kecepatan putar: normal." : "Kecepatan putar: " + String(speed).replace(".", ",") + "×.");
        return;
      }
      case "set-pitch": {
        P.setPreservePitch(actionEl.dataset.value === "true");
        syncSettingsControls();
        return;
      }
      case "install-app":
        return installApp(actionEl);
      case "update-check":
        return checkDesktopUpdates();
      case "update-download":
        return downloadDesktopUpdate();
      case "update-install":
        return installDesktopUpdate();
      case "settings-open":
        return openSettingsSection(actionEl);
      case "edit-name":
        if (AM.Onboarding) AM.Onboarding.open({ start: "name" });
        return;
      case "settings-import":
        closeSettingsForAction(() => openImportDialog());
        return;
      case "settings-import-playlist":
        openImportPlaylistDialog();
        return;
      case "account-connect":
        openAccountConnectDialog();
        return;
      case "account-disconnect":
        disconnectYouTubeAccount();
        return;
      case "account-refresh-playlists":
        refreshYouTubeAccountPlaylists();
        return;
      case "account-import-playlist":
        importYouTubeAccountPlaylist(actionEl.dataset.id, actionEl);
        return;
      case "pick-yt-playlists":
        openYouTubePlaylistPicker();
        return;
      case "settings-demo":
        closeSettingsForAction(() => loadDemo());
        return;
      case "settings-export":
        try {
          exportBackup();
        } catch (error) {
          console.error("[app] gagal membuat cadangan:", error);
          toast("Gagal membuat cadangan.", { type: "error" });
        }
        return;
      case "settings-import-backup":
        pickBackupFile();
        return;
      case "settings-clear":
        return clearLibraryInteractive();
      case "settings-shortcuts":
        return showShortcuts();
      default:
        return;
    }
  }

  /* ------------------------------------------------------------------------
     Keyboard
     ------------------------------------------------------------------------ */

  function bindKeyboard() {
    document.addEventListener("keydown", (event) => {
      if (event.defaultPrevented) return;
      const mod = event.metaKey || event.ctrlKey;
      if (mod && (event.key === "k" || event.key === "K")) {
        if (UI.hasOpenModal()) return;
        event.preventDefault();
        openSearch();
        return;
      }

      if (event.key === "Escape") {
        if (UI.hasOpenModal() || UI.hasOpenMenu()) return;
        if (state.nowPlayingOpen) {
          event.preventDefault();
          closeNowPlaying();
          return;
        }
        if (state.lyricsOpen) {
          event.preventDefault();
          setLyricsOpen(false);
          return;
        }
        if (state.queueOpen) {
          event.preventDefault();
          setQueueOpen(false);
          return;
        }
        if (els.sidebar && els.sidebar.classList.contains("is-open")) {
          event.preventDefault();
          closeSidebar();
        }
        return;
      }

      if (UI.hasOpenModal() || UI.hasOpenMenu()) return;
      if (U.isTyping(event.target)) return;
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.repeat) return;

      const target = event.target instanceof Element ? event.target : null;
      const interactive = target
        ? target.closest('button, a[href], [role="button"], input, select, textarea, summary, [contenteditable="true"]')
        : null;

      if (event.key === " " || event.code === "Space") {
        if (interactive) return;
        event.preventDefault();
        P.toggle();
        return;
      }

      if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
        if (target && (target.id === "seek" || target.id === "volume" || target.id === "npSeek")) return;
        event.preventDefault();
        P.seekBy(event.key === "ArrowRight" ? 5 : -5);
        return;
      }

      const key = event.key.toLowerCase();
      if (key === "m") {
        event.preventDefault();
        P.toggleMute();
      } else if (key === "s") {
        event.preventDefault();
        P.toggleShuffle();
      } else if (key === "r") {
        event.preventDefault();
        P.cycleRepeat();
      } else if (key === "l") {
        if (P.state.currentId) {
          event.preventDefault();
          toggleLike(P.state.currentId);
        }
      } else if (key === "q") {
        event.preventDefault();
        toggleQueue();
      } else if (key === "/" || (event.shiftKey && key === "?")) {
        event.preventDefault();
        openSearch();
      }
    });
  }

  /* ------------------------------------------------------------------------
     Pencarian
     ------------------------------------------------------------------------ */

  function cleanSearchQuery(value) {
    return String(value || "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 80);
  }

  function searchRouteQuery() {
    if (!state.currentRoute || state.currentRoute.name !== "search") return "";
    return cleanSearchQuery(state.currentRoute.query && state.currentRoute.query.q);
  }

  function prepareSearchOnline(query, options) {
    const opts = options || {};
    const value = cleanSearchQuery(query);
    if (!value || !AM.Online || typeof AM.Online.prepare !== "function") {
      return Promise.resolve(null);
    }
    return AM.Online.prepare("youtube", value, { force: !!opts.force }).catch((error) => {
      console.warn("[app] gagal mencari di YouTube:", error);
      return null;
    });
  }

  function handleSearchInput(value) {
    window.clearTimeout(state.searchTimer);
    window.clearTimeout(state.searchOnlineTimer);
    const raw = String(value || "");
    state.searchTimer = window.setTimeout(() => {
      if (!state.currentRoute || state.currentRoute.name !== "search") return;
      AM.Views.updateSearch(raw);
      const path = raw ? buildPath(state.currentRoute, { q: raw }) : "/search";
      state.history[state.historyIndex] = path;
      history.replaceState({ appIndex: state.historyIndex }, "", path);
      state.currentRoute = parsePath(path);

      const query = cleanSearchQuery(raw);
      if (query.length < 2) return;
      state.searchOnlineTimer = window.setTimeout(() => {
        if (!state.currentRoute || state.currentRoute.name !== "search") return;
        if (searchRouteQuery() !== query) return;
        prepareSearchOnline(query);
      }, 420);
    }, 140);
  }

  /* ------------------------------------------------------------------------
     Aksi perpustakaan
     ------------------------------------------------------------------------ */

  function getRowQueue(row) {
    if (!row) return null;
    const type = row.dataset.queueType || "songs";
    return {
      type,
      key: row.dataset.queueKey || "",
      query: row.dataset.query || "",
      provider: row.dataset.queueProvider || "",
      scope: row.dataset.queueScope || "",
      label: row.dataset.queueLabel || "",
      playlistId: row.dataset.playlistId || ""
    };
  }

  function sortTracks(tracks, sort) {
    const list = (tracks || []).slice();
    if (sort === "artist") {
      list.sort(
        (a, b) => U.byText(a.artist, b.artist) || U.byText(a.album, b.album) || U.byText(a.title, b.title)
      );
    } else if (sort === "album") {
      list.sort(
        (a, b) => U.byText(a.album || "Singel", b.album || "Singel") || (a.trackNo || 0) - (b.trackNo || 0)
      );
    } else if (sort === "duration") {
      list.sort((a, b) => (b.duration || 0) - (a.duration || 0));
    } else {
      list.sort((a, b) => U.byText(a.title, b.title));
    }
    return list;
  }

  function idsFromQueue(queue) {
    const type = queue && queue.type ? queue.type : "songs";
    const key = queue && queue.key ? queue.key : "";
    const query = queue && queue.query ? queue.query : "";
    if (type === "album") {
      const album = L.getAlbum(key);
      return album ? album.tracks.map((track) => track.id) : [];
    }
    if (type === "artist") {
      const artist = L.getArtist(key);
      return artist ? artist.tracks.map((track) => track.id) : [];
    }
    if (type === "playlist") {
      const playlist = L.getPlaylist(key);
      return playlist ? L.playlistTracks(playlist).map((track) => track.id) : [];
    }
    if (type === "genre") {
      const genre = L.genres().find((item) => item.name === key);
      return genre ? genre.tracks.map((track) => track.id) : [];
    }
    if (type === "search") {
      return L.search(query, 500).tracks.map((track) => track.id);
    }
    if (type === "online") {
      return O.idsForQueue({
        provider: queue && queue.provider ? queue.provider : "",
        scope: queue && queue.scope ? queue.scope : "",
        query
      });
    }
    if (type === "recent") {
      return L.recent().map((track) => track.id);
    }
    if (type === "favorites") {
      return L.favorites().map((track) => track.id);
    }
    if (type === "online-favorites") {
      return O.likedTrackIds();
    }
    if (type === "top") {
      const rows = L.tracksByAdded()
        .filter((track) => (track.playCount || 0) > 0)
        .map((track) => ({
          id: track.id,
          playCount: track.playCount || 0,
          lastPlayedAt: track.lastPlayedAt || 0
        }));
      if (O && typeof O.topTracks === "function") {
        O.topTracks().forEach((track) => {
          rows.push({
            id: track.id,
            playCount: track.playCount || 0,
            lastPlayedAt: track.lastPlayedAt || 0
          });
        });
      }
      const seen = new Set();
      return rows
        .sort((a, b) =>
          (b.playCount || 0) - (a.playCount || 0) ||
          (b.lastPlayedAt || 0) - (a.lastPlayedAt || 0)
        )
        .filter((row) => {
          if (!row.id || seen.has(row.id)) return false;
          seen.add(row.id);
          return true;
        })
        .map((row) => row.id);
    }
    if (type === "songs") {
      const sort = state.currentRoute && state.currentRoute.name === "songs"
        ? (state.currentRoute.query && state.currentRoute.query.sort) || "title"
        : "title";
      return sortTracks(L.tracksByAdded(), sort).map((track) => track.id);
    }
    return L.tracksAlphabetical().map((track) => track.id);
  }

  function playQueueIds(ids, startId, context, shuffle) {
    const clean = (ids || []).filter(Boolean);
    if (!clean.length) {
      toast("Belum ada lagu untuk diputar.", { icon: "info" });
      return;
    }
    let start = startId && clean.includes(startId) ? startId : clean[0];
    if (shuffle) {
      P.setShuffle(true);
      start = clean[Math.floor(Math.random() * clean.length)];
    }
    P.playQueue(clean, start, context || { type: "library", label: "Perpustakaan" });
  }

  function resolveTrack(trackId) {
    if (!trackId) return null;
    return O.isOnlineId(trackId) ? O.getTrack(trackId) : L.getTrack(trackId);
  }

  // Laporan Wrapped untuk halaman yang sedang dibuka: tahun dari query bila
  // masih tersedia, selain itu tahun terbaru. Dipakai tombol unduh & bagikan.
  function currentWrappedReport() {
    const years =
      AM.Wrapped && typeof AM.Wrapped.availableYears === "function"
        ? AM.Wrapped.availableYears()
        : [];
    const query =
      state.currentRoute && state.currentRoute.query
        ? state.currentRoute.query
        : {};
    const requested = Number(query.year);
    const selected =
      Number.isInteger(requested) && years.indexOf(requested) >= 0
        ? requested
        : years[0] || new Date().getFullYear();
    return AM.Wrapped && typeof AM.Wrapped.report === "function"
      ? AM.Wrapped.report(selected)
      : null;
  }

  function trackSongKey(track) {
    if (!track) return "";
    const YT = AM.Youtube;
    if (!YT || typeof YT.normalizeSong !== "function") return "";
    const parsed =
      typeof YT.parseTrackInfo === "function"
        ? YT.parseTrackInfo(track.title, track.artist)
        : null;
    return YT.normalizeSong(track.songTitle || (parsed && parsed.song) || track.title);
  }

  function sameSongTitle(first, second) {
    if (!first || !second) return false;
    const YT = AM.Youtube;
    return YT && typeof YT.titlesSimilar === "function"
      ? YT.titlesSimilar(first, second)
      : first === second;
  }

  function isSongTitleQuery(query, track) {
    if (!track || !O.isOnlineId(track.id)) return false;
    const YT = AM.Youtube;
    if (!YT || typeof YT.normalizeSong !== "function") return false;
    const song = trackSongKey(track);
    const asked = YT.normalizeSong(query);
    if (!song || !asked) return false;
    if (asked === song) return true;
    if (sameSongTitle(asked, song)) return true;
    // Contoh: "panah asmara afgan" tetap dianggap pencarian judul lagu.
    return (" " + asked + " ").includes(" " + song + " ");
  }

  function playFromRow(trackId, row) {
    const track = resolveTrack(trackId);
    if (!track) return;
    const queue = getRowQueue(row) || { type: "songs" };
    let ids = idsFromQueue(queue);
    if (queue.type === "search" || queue.type === "online") {
      // Kalau yang dicari adalah judul lagu, mulai dari lagu ini saja lalu
      // biarkan radio mengisi lagu lain yang mirip. Untuk pencarian artis,
      // hasil lain tetap dipakai, tetapi unggahan berjudul sama dibuang.
      if (isSongTitleQuery(queue.query, track)) {
        ids = [trackId];
      } else {
        const seedSong = trackSongKey(track);
        ids = ids.filter((id) => {
          if (id === trackId) return true;
          const item = resolveTrack(id);
          return !item || !sameSongTitle(seedSong, trackSongKey(item));
        });
      }
    }
    if (!ids.includes(trackId)) ids.unshift(trackId);
    P.playQueue(ids, trackId, {
      type: queue.type || "songs",
      key: queue.key || "",
      provider: queue.provider || "",
      query: queue.query || "",
      label: contextLabel(queue)
    });
  }

  function contextLabel(queue) {
    if (!queue) return "Perpustakaan";
    if (queue.type === "album") {
      const album = L.getAlbum(queue.key);
      return album ? album.name : "Album";
    }
    if (queue.type === "artist") {
      const artist = L.getArtist(queue.key);
      return artist ? artist.name : "Artis";
    }
    if (queue.type === "playlist") {
      const playlist = L.getPlaylist(queue.key);
      return playlist ? playlist.name : "Playlist";
    }
    if (queue.type === "genre") return queue.key || "Genre";
    if (queue.type === "search") return queue.query || "Pencarian";
    if (queue.type === "online") {
      const provider = O.providerLabel(queue.provider);
      if (queue.label && queue.label !== queue.query) return queue.label;
      if (queue.query) return queue.query + " · " + provider;
      return provider + " Trending";
    }
    if (queue.type === "favorites") return "Suka";
    if (queue.type === "online-favorites") return "Suka · YouTube";
    if (queue.type === "recent") return "Terbaru";
    if (queue.type === "top") return queue.label || "Sering Diputar";
    return "Perpustakaan";
  }

  async function toggleLike(trackId) {
    if (!trackId) return;
    if (O.isOnlineId(trackId)) {
      const liked = O.toggleLike(trackId);
      if (liked === false && !O.getTrack(trackId)) {
        toast("Lagu ini belum siap disimpan. Coba putar dulu.", { icon: "info" });
      }
      return;
    }
    await L.toggleFavorite(trackId);
  }

  function updateLikeUI(trackId) {
    const track = resolveTrack(trackId);
    if (!track) return;
    const liked = !!track.liked;
    $$('[data-action="toggle-like"]').forEach((button) => {
      if (button.dataset.id !== trackId) return;
      button.classList.toggle("is-liked", liked);
      button.setAttribute("aria-pressed", liked ? "true" : "false");
      button.setAttribute("title", liked ? "Hapus dari suka" : "Sukai");
      button.setAttribute("aria-label", liked ? "Hapus dari suka" : "Sukai");
      U.setIconIn(button, liked ? "heart-fill" : "heart");
    });
    if (P.state.currentId === trackId && els.playerLike) {
      els.playerLike.disabled = false;
      els.playerLike.classList.toggle("is-liked", liked);
      els.playerLike.setAttribute("aria-pressed", liked ? "true" : "false");
      els.playerLike.setAttribute("aria-label", liked ? "Hapus dari suka" : "Sukai lagu");
      els.playerLike.setAttribute("title", liked ? "Hapus dari suka" : "Sukai");
      U.setIconIn(els.playerLike, liked ? "heart-fill" : "heart");
    }
  }

  async function playAlbum(key, shuffle) {
    const album = L.getAlbum(key);
    if (!album || !album.tracks.length) return;
    const ids = album.tracks.map((track) => track.id);
    playQueueIds(ids, ids[0], { type: "album", key: album.key, label: album.name }, shuffle);
  }

  async function queueAlbum(key) {
    const album = L.getAlbum(key);
    if (!album || !album.tracks.length) return;
    const added = await P.addToQueue(album.tracks.map((track) => track.id));
    if (added) {
      toast(added + " lagu dari “" + album.name + "” ditambahkan ke antrean.", {
        type: "success"
      });
    } else {
      toast("Tidak ada lagu baru untuk ditambahkan ke antrean.", { icon: "info" });
    }
  }

  async function likeAlbum(key) {
    const album = L.getAlbum(key);
    if (!album || !album.tracks.length) return;
    const target = !album.tracks.every((track) => track.liked);
    state.suppressRefresh = true;
    try {
      for (const track of album.tracks) {
        if (!!track.liked !== target) await L.toggleFavorite(track.id);
      }
    } finally {
      state.suppressRefresh = false;
    }
    refreshView({ keepScroll: true });
    toast(target ? "Album ditambahkan ke Suka." : "Album dihapus dari Suka.", { type: "success" });
  }

  async function playArtist(key, shuffle) {
    const artist = L.getArtist(key);
    if (!artist || !artist.tracks.length) return;
    const ids = artist.tracks.map((track) => track.id);
    playQueueIds(ids, ids[0], { type: "artist", key: artist.key, label: artist.name }, shuffle);
  }

  async function queueArtist(key) {
    const artist = L.getArtist(key);
    if (!artist || !artist.tracks.length) return;
    const added = await P.addToQueue(artist.tracks.map((track) => track.id));
    if (added) {
      toast(added + " lagu oleh " + artist.name + " ditambahkan ke antrean.", {
        type: "success"
      });
    } else {
      toast("Tidak ada lagu baru untuk ditambahkan ke antrean.", { icon: "info" });
    }
  }

  async function playPlaylist(id, shuffle) {
    const playlist = L.getPlaylist(id);
    if (!playlist) return;
    const tracks = L.playlistTracks(playlist);
    if (!tracks.length) {
      toast("Playlist ini masih kosong.", { icon: "info" });
      return;
    }
    const ids = tracks.map((track) => track.id);
    playQueueIds(ids, ids[0], { type: "playlist", key: playlist.id, label: playlist.name }, shuffle);
  }

  async function playGenre(key, shuffle) {
    const genre = L.genres().find((item) => item.name === key);
    if (!genre || !genre.tracks.length) return;
    const ids = genre.tracks.map((track) => track.id);
    playQueueIds(ids, ids[0], { type: "genre", key: genre.name, label: genre.name }, shuffle);
  }

  async function playSongs() {
    const ids = $$("#view .track-row[data-track-id]").map((row) => row.dataset.trackId);
    const fallback = sortTracks(L.tracksByAdded(), (state.currentRoute && state.currentRoute.query.sort) || "title");
    const list = ids.length ? ids : fallback.map((track) => track.id);
    if (!list.length) {
      toast("Belum ada lagu.", { icon: "info" });
      return;
    }
    playQueueIds(list, list[0], { type: "songs", label: "Semua lagu" }, false);
  }

  async function shuffleLibrary() {
    const ids = L.tracksAlphabetical().map((track) => track.id);
    if (!ids.length) {
      toast("Perpustakaan masih kosong.", { icon: "info" });
      return;
    }
    playQueueIds(ids, null, { type: "library", label: "Perpustakaan" }, true);
  }

  async function shuffleRecent() {
    const ids = L.recent().map((track) => track.id);
    if (!ids.length) {
      toast("Belum ada riwayat pemutaran.", { icon: "info" });
      return;
    }
    playQueueIds(ids, null, { type: "recent", label: "Riwayat" }, true);
  }

  async function playTop(shuffle) {
    const ids = idsFromQueue({ type: "top" });
    if (!ids.length) {
      toast("Belum ada lagu yang sering diputar.", { icon: "info" });
      return;
    }
    playQueueIds(
      ids,
      shuffle ? null : ids[0],
      { type: "top", label: "Sering Diputar" },
      shuffle
    );
  }

  async function clearHistoryInteractive() {
    const ok = await UI.confirm({
      title: "Hapus riwayat pemutaran?",
      message: "Daftar lagu yang pernah diputar akan dihapus. Lagu di perpustakaan tetap aman.",
      confirmLabel: "Hapus riwayat",
      danger: true,
      icon: "clock"
    });
    if (!ok) return;
    await L.clearHistory();
    toast("Riwayat pemutaran dihapus.", { type: "success" });
    refreshView({ keepScroll: true });
  }

  async function playFavorites(shuffle) {
    const ids = L.favorites().map((track) => track.id);
    if (O && typeof O.likedTrackIds === "function") {
      O.likedTrackIds().forEach((id) => {
        if (!ids.includes(id)) ids.push(id);
      });
    }
    if (!ids.length) {
      toast("Belum ada lagu yang disukai.", { icon: "info" });
      return;
    }
    playQueueIds(ids, ids[0], { type: "favorites", label: "Suka" }, shuffle);
  }

  async function playSearch(query) {
    const value = String(query || "").trim();
    if (!value) return;
    const results = L.search(value, 500);
    if (results.tracks.length) {
      const ids = results.tracks.map((track) => track.id);
      P.playQueue(ids, ids[0], { type: "search", query: value, label: value });
      return;
    }

    const snapshot = await prepareSearchOnline(value);
    const onlineTracks =
      snapshot &&
      cleanSearchQuery(snapshot.query).toLowerCase() === cleanSearchQuery(value).toLowerCase() &&
      Array.isArray(snapshot.results)
        ? snapshot.results
        : [];
    if (!onlineTracks.length) {
      toast("Tidak ada lagu untuk diputar. Coba kata kunci lain.", { icon: "info" });
      return;
    }
    const ids = onlineTracks.map((track) => track.id);
    P.playQueue(ids, ids[0], {
      type: "online",
      provider: "youtube",
      query: cleanSearchQuery(value),
      label: "Cari · YouTube"
    });
  }

  function retrySearchOnline(query) {
    const value = cleanSearchQuery(query) || searchRouteQuery();
    if (!value) return;
    prepareSearchOnline(value, { force: true });
  }

  function useOnlineSearch(query) {
    const value = String(query || "").trim();
    const params = new URLSearchParams();
    if (value) params.set("q", value);
    navigate(params.toString() ? "/search?" + params.toString() : "/search");
  }

  function queueOnlineTrack(trackId) {
    const track = O.getTrack(trackId);
    if (!track) return;
    const snapshot = O.snapshot();
    const query = snapshot.provider === track.provider ? snapshot.query : "";
    const context = {
      type: "online",
      provider: track.provider,
      query,
      label: contextLabel({ type: "online", provider: track.provider, query })
    };
    return addTrackToQueue(
      track,
      { context },
      "“" + track.title + "” ditambahkan ke antrean."
    );
  }

  async function addTrackToQueue(track, options, successMessage) {
    const added = await P.addToQueue([track.id], options);
    if (added) {
      toast(successMessage, { type: "success" });
    } else {
      toast("Tidak ada lagu baru untuk ditambahkan ke antrean.", { icon: "info" });
    }
  }

  function openOnlineMenu(trackId, anchor) {
    const track = O.getTrack(trackId);
    if (!track) return;
    const liked = !!track.liked;
    const quality =
      AM.Downloads && typeof AM.Downloads.downloadQuality === "function"
        ? AM.Downloads.qualityLabel(AM.Downloads.downloadQuality())
        : "";
    const row = anchor.closest(".track-row");
    const items = [
      {
        label: "Putar",
        icon: "play",
        onSelect: () => playFromRow(trackId, row)
      },
      {
        label: "Putar berikutnya",
        icon: "list",
        onSelect: () =>
          addTrackToQueue(track, { next: true }, "“" + track.title + "” akan diputar berikutnya.")
      },
      {
        label: "Tambahkan ke antrean",
        icon: "plus",
        onSelect: () => queueOnlineTrack(trackId)
      },
      "divider",
      {
        label: liked ? "Hapus dari Suka" : "Sukai lagu",
        icon: liked ? "heart-fill" : "heart",
        onSelect: () => toggleLike(trackId)
      },
      {
        label: "Unduh audio" + (quality ? " · " + quality : ""),
        icon: "download",
        onSelect: () => downloadTrack(track)
      }
    ];
    UI.contextMenu({ anchor, items });
  }

  async function downloadTrack(track) {
    const YT = AM.Youtube;
    if (YT && typeof YT.canDownload === "function" && !YT.canDownload()) {
      toast("Unduhan audio tidak tersedia di versi web. Gunakan aplikasi desktop.", {
        type: "error"
      });
      return;
    }
    if (!AM.Downloads) {
      toast("Modul unduhan belum siap. Muat ulang halaman.", { type: "error" });
      return;
    }
    try {
      await AM.Downloads.download(track);
    } catch (error) {
      console.warn("[app] unduhan gagal:", error);
      toast("Unduhan gagal dimulai. Coba lagi.", { type: "error" });
    }
  }

  function downloadCurrentTrack() {
    const track = P.currentTrack();
    if (!track || !track.online || track.provider !== "youtube") {
      toast("Unduhan tersedia untuk lagu YouTube.", { icon: "info" });
      return;
    }
    downloadTrack(track);
  }

  /* ------------------------------------------------------------------------
     Menu konteks
     ------------------------------------------------------------------------ */

  function openTrackMenu(trackId, anchor) {
    const track = L.resolveTrack ? L.resolveTrack(trackId) : L.getTrack(trackId);
    if (!track) return;
    const row = anchor.closest(".track-row");
    const queue = getRowQueue(row) || { type: "songs" };
    if (track.online) {
      const onlineItems = [
        {
          label: "Putar",
          icon: "play",
          onSelect: () => playFromRow(trackId, row)
        },
        {
          label: "Putar berikutnya",
          icon: "list",
          onSelect: () =>
            addTrackToQueue(track, { next: true }, "“" + track.title + "” akan diputar berikutnya.")
        },
        {
          label: "Tambahkan ke antrean",
          icon: "plus",
          onSelect: () =>
            addTrackToQueue(track, {}, "“" + track.title + "” ditambahkan ke antrean.")
        },
        "divider",
        {
          label: "Tambahkan ke playlist…",
          icon: "playlist",
          onSelect: () => openAddToPlaylist([trackId])
        }
      ];
      if (track.externalUrl && /^https?:\/\//i.test(track.externalUrl)) {
        onlineItems.push({
          label: "Buka di YouTube",
          icon: "external",
          onSelect: () => window.open(track.externalUrl, "_blank", "noopener,noreferrer")
        });
      }
      if (queue.playlistId) {
        onlineItems.push("divider", {
          label: "Hapus dari playlist",
          icon: "minus",
          danger: true,
          onSelect: async () => {
            await L.removeFromPlaylist(queue.playlistId, [trackId]);
            toast("Lagu dihapus dari playlist.");
          }
        });
      }
      UI.contextMenu({ anchor, items: onlineItems });
      return;
    }
    const items = [
      {
        label: "Putar",
        icon: "play",
        onSelect: () => playFromRow(trackId, row)
      },
      {
        label: "Putar berikutnya",
        icon: "list",
        onSelect: () =>
          addTrackToQueue(track, { next: true }, "“" + track.title + "” akan diputar berikutnya.")
      },
      {
        label: "Tambahkan ke antrean",
        icon: "plus",
        onSelect: () =>
          addTrackToQueue(track, {}, "“" + track.title + "” ditambahkan ke antrean.")
      },
      "divider",
      {
        label: track.liked ? "Hapus dari Suka" : "Sukai lagu",
        icon: track.liked ? "heart-fill" : "heart",
        onSelect: () => toggleLike(trackId)
      },
      {
        label: "Tambahkan ke playlist…",
        icon: "playlist",
        onSelect: () => openAddToPlaylist([trackId])
      },
      "divider",
      {
        label: "Buka album",
        icon: "disc",
        onSelect: () => {
          if (track.albumKey) navigate("/album/" + encodeURIComponent(track.albumKey));
        }
      },
      {
        label: "Buka artis",
        icon: "user",
        onSelect: () => {
          if (track.artistKey) navigate("/artist/" + encodeURIComponent(track.artistKey));
        }
      }
    ];

    if (queue.playlistId) {
      items.push("divider", {
        label: "Hapus dari playlist",
        icon: "minus",
        onSelect: async () => {
          await L.removeFromPlaylist(queue.playlistId, [trackId]);
          toast("Lagu dihapus dari playlist.");
        }
      });
    }

    items.push("divider", {
      label: "Hapus dari perpustakaan",
      icon: "trash",
      danger: true,
      onSelect: async () => {
        const ok = await UI.confirm({
          title: "Hapus lagu?",
          message:
            "“" +
            track.title +
            "” akan dihapus dari perpustakaan aplikasi ini. File asli di perangkatmu tidak terpengaruh.",
          confirmLabel: "Hapus lagu",
          danger: true,
          icon: "trash"
        });
        if (!ok) return;
        state.suppressRefresh = true;
        try {
          await L.removeTracks([trackId]);
        } finally {
          state.suppressRefresh = false;
        }
        afterTrackRemoval({ albumKey: track.albumKey, artistKey: track.artistKey });
        toast("Lagu dihapus dari perpustakaan.");
      }
    });

    UI.contextMenu({ anchor, items });
  }

  function afterTrackRemoval(info) {
    if (
      state.currentRoute &&
      state.currentRoute.name === "album" &&
      info.albumKey &&
      !L.getAlbum(info.albumKey)
    ) {
      navigate("/albums", { replace: true });
      return;
    }
    if (
      state.currentRoute &&
      state.currentRoute.name === "artist" &&
      info.artistKey &&
      !L.getArtist(info.artistKey)
    ) {
      navigate("/artists", { replace: true });
      return;
    }
    refreshView({ keepScroll: true });
  }

  function openAlbumMenu(key, anchor) {
    const album = L.getAlbum(key);
    if (!album) return;
    const allLiked = album.tracks.every((track) => track.liked);
    const items = [
      { label: "Putar album", icon: "play", onSelect: () => playAlbum(key, false) },
      { label: "Acak album", icon: "shuffle", onSelect: () => playAlbum(key, true) },
      {
        label: "Tambahkan ke antrean",
        icon: "plus",
        onSelect: () => queueAlbum(key)
      },
      "divider",
      {
        label: allLiked ? "Hapus album dari Suka" : "Sukai semua lagu",
        icon: allLiked ? "heart-fill" : "heart",
        onSelect: () => likeAlbum(key)
      },
      {
        label: "Tambahkan ke playlist…",
        icon: "playlist",
        onSelect: () =>
          openAddToPlaylist(album.tracks.map((track) => track.id), {
            title: "Tambahkan album ke playlist",
            sub: album.name
          })
      },
      {
        label: "Buka artis",
        icon: "user",
        onSelect: () => navigate("/artist/" + encodeURIComponent(album.artistKey))
      },
      "divider",
      {
        label: "Hapus album dari perpustakaan",
        icon: "trash",
        danger: true,
        onSelect: async () => {
          const ok = await UI.confirm({
            title: "Hapus album?",
            message:
              "Semua " +
              album.tracks.length +
              " lagu dalam “" +
              album.name +
              "” akan dihapus dari perpustakaan aplikasi. File asli tetap aman.",
            confirmLabel: "Hapus album",
            danger: true,
            icon: "trash"
          });
          if (!ok) return;
          state.suppressRefresh = true;
          try {
            await L.removeTracks(album.tracks.map((track) => track.id));
          } finally {
            state.suppressRefresh = false;
          }
          if (state.currentRoute && state.currentRoute.name === "album" && state.currentRoute.params.key === key) {
            navigate("/albums", { replace: true });
          } else {
            refreshView({ keepScroll: true });
          }
          toast("Album dihapus dari perpustakaan.");
        }
      }
    ];
    UI.contextMenu({ anchor, items });
  }

  function openPlaylistMenu(id, anchor) {
    const playlist = L.getPlaylist(id);
    if (!playlist) return;
    const sourceLabel =
      playlist.source === "spotify"
        ? "Spotify"
        : playlist.source === "apple"
          ? "Apple Music"
          : playlist.source === "youtube"
            ? "YouTube"
            : "";
    const canRefreshSource = Boolean(
      AM.Account &&
        typeof AM.Account.refreshImportedPlaylist === "function" &&
        (playlist.externalUrl || playlist.externalId || playlist.source === "youtube")
    );
    const items = [
      { label: "Putar playlist", icon: "play", onSelect: () => playPlaylist(id, false) },
      { label: "Acak playlist", icon: "shuffle", onSelect: () => playPlaylist(id, true) },
      {
        label: "Tambahkan ke antrean",
        icon: "list",
        onSelect: () => {
          const tracks = L.playlistTracks(playlist);
          if (!tracks.length) {
            toast("Playlist ini masih kosong.", { icon: "info" });
            return;
          }
          const added = P.enqueue(tracks.map((t) => t.id));
          toast(added + " lagu ditambahkan ke antrean.", { type: "success" });
        }
      },
      "divider",
      { label: "Tambah lagu…", icon: "plus", onSelect: () => openAddTracksToPlaylist(id) },
      { label: "Impor playlist dari link…", icon: "download", onSelect: () => openImportPlaylistDialog({ playlistId: id }) }
    ];

    if (canRefreshSource) {
      items.push({
        label: "Segarkan dari " + (sourceLabel || "sumber"),
        icon: "repeat",
        onSelect: async () => {
          try {
            const res = await AM.Account.refreshImportedPlaylist(id);
            toast("Playlist “" + playlist.name + "” diperbarui (" + (res.imported || 0) + " lagu).", {
              type: "success"
            });
          } catch (error) {
            toast((error && error.message) || "Gagal menyegarkan playlist.", { type: "error" });
          }
        }
      });
    }

    if (playlist.externalUrl) {
      items.push({
        label: "Buka di " + (sourceLabel || "sumber asli"),
        icon: "external",
        onSelect: () => window.open(playlist.externalUrl, "_blank", "noopener,noreferrer")
      });
    }

    items.push(
      "divider",
      {
        label: "Ganti nama playlist",
        icon: "edit",
        onSelect: async () => {
          const name = await UI.prompt({
            title: "Ganti nama playlist",
            label: "Nama playlist",
            value: playlist.name,
            confirmLabel: "Simpan"
          });
          if (!name) return;
          await L.updatePlaylist(id, { name });
          toast("Nama playlist diperbarui.", { type: "success" });
        }
      },
      "divider",
      {
        label: "Hapus playlist",
        icon: "trash",
        danger: true,
        onSelect: async () => {
          const ok = await UI.confirm({
            title: "Hapus playlist?",
            message:
              "Playlist “" +
              playlist.name +
              "” akan dihapus dari Vinyl. Lagu di perpustakaan dan playlist asli di platform lain tetap aman.",
            confirmLabel: "Hapus playlist",
            danger: true,
            icon: "trash"
          });
          if (!ok) return;
          if (AM.Account && typeof AM.Account.unlinkLocalPlaylist === "function") {
            AM.Account.unlinkLocalPlaylist(id);
          }
          await L.deletePlaylist(id);
          if (state.currentRoute && state.currentRoute.name === "playlist" && state.currentRoute.params.key === id) {
            navigate("/home", { replace: true });
          }
          toast("Playlist dihapus.");
        }
      }
    );
    UI.contextMenu({ anchor, items });
  }

  /* ------------------------------------------------------------------------
     Playlist — buat & pilih
     ------------------------------------------------------------------------ */

  async function createPlaylistInteractive(options) {
    const opts = options || {};
    closeSidebar();
    const name = await UI.prompt({
      title: "Playlist baru",
      eyebrow: "Playlist",
      label: "Nama playlist",
      placeholder: "Misalnya: Lagu untuk malam",
      confirmLabel: "Buat playlist"
    });
    if (!name) return null;
    const playlist = L.createPlaylist(name);
    renderSidebarPlaylists();
    toast("Playlist “" + playlist.name + "” dibuat.", { type: "success" });
    if (opts.navigate !== false) {
      navigate("/playlist/" + encodeURIComponent(playlist.id));
    }
    return playlist;
  }

  function openAddToPlaylist(trackIds, options) {
    const opts = options || {};
    const ids = Array.from(new Set(trackIds || [])).filter((id) => L.getTrack(id));
    if (!ids.length) return;

    const selected = new Set();
    const body = document.createElement("div");
    body.innerHTML =
      (opts.sub ? '<p class="field__hint" style="margin-bottom:12px">' + U.esc(opts.sub) + "</p>" : "") +
      '<div class="picker-search"><input class="input" type="search" data-picker-filter placeholder="Cari playlist…" aria-label="Cari playlist"></div>' +
      '<div class="picker-list" data-picker-list></div>';

    const footer = document.createElement("div");
    const footerActions = document.createElement("div");
    footerActions.className = "inline-actions";
    const createButton = UI.makeButton("Playlist baru", {
      small: false,
      icon: "plus",
      className: "btn--secondary"
    });
    const cancelButton = UI.makeButton("Batal", { onClick: () => api.close() });
    const saveButton = UI.makeButton("Tambahkan", { primary: true, onClick: () => save() });
    footerActions.appendChild(cancelButton);
    footerActions.appendChild(saveButton);
    footer.appendChild(createButton);
    footer.appendChild(footerActions);

    function renderList(filter) {
      const list = body.querySelector("[data-picker-list]");
      if (!list) return;
      const needle = U.normalize(filter || "");
      const playlists = L.state.playlists.filter(
        (playlist) => !needle || U.normalize(playlist.name).includes(needle)
      );
      if (!L.state.playlists.length) {
        list.innerHTML =
          '<div class="picker-empty">Belum ada playlist. Buat playlist baru untuk mulai menyusun koleksi.</div>';
        updateSave();
        return;
      }
      if (!playlists.length) {
        list.innerHTML = '<div class="picker-empty">Playlist tidak ditemukan.</div>';
        updateSave();
        return;
      }
      list.innerHTML = playlists
        .map((playlist) => {
          const isSelected = selected.has(playlist.id);
          return (
            '<button class="picker-item' +
            (isSelected ? " is-selected" : "") +
            '" type="button" role="checkbox" aria-checked="' +
            (isSelected ? "true" : "false") +
            '" data-pick-playlist="' +
            U.esc(playlist.id) +
            '">' +
            '<span class="picker-item__art"><img src="' +
            U.esc(L.playlistArt(playlist)) +
            '" alt="" loading="lazy"></span>' +
            '<span class="picker-item__text"><span class="picker-item__title">' +
            U.esc(playlist.name) +
            '</span><span class="picker-item__sub">' +
            L.playlistTracks(playlist).length +
            " lagu</span></span>" +
            '<span class="picker-item__check">' +
            icon("check") +
            "</span></button>"
          );
        })
        .join("");
      updateSave();
    }

    function updateSave() {
      saveButton.disabled = selected.size === 0 || !L.state.playlists.length;
      saveButton.innerHTML =
        icon("plus") + "<span>" + (selected.size ? "Tambahkan (" + selected.size + ")" : "Tambahkan") + "</span>";
    }

    async function save() {
      if (!selected.size) return;
      const chosen = Array.from(selected);
      let added = 0;
      for (const playlistId of chosen) {
        // eslint-disable-next-line no-await-in-loop
        added += await L.addToPlaylist(playlistId, ids);
      }
      api.close();
      if (added) {
        toast(
          added +
            " lagu ditambahkan ke " +
            (chosen.length === 1 ? "playlist." : chosen.length + " playlist."),
          { type: "success" }
        );
      } else {
        toast("Lagu sudah ada di playlist yang dipilih.", { icon: "info" });
      }
      refreshView({ keepScroll: true });
    }

    const api = UI.openModal({
      title: opts.title || "Tambahkan ke playlist",
      eyebrow: "Playlist",
      sub: ids.length + " lagu dipilih",
      body,
      footer,
      footerBetween: true,
      initialFocus: "[data-picker-filter]",
      onClose: () => {
        /* Tidak ada yang perlu dibersihkan. */
      }
    });

    body.addEventListener("click", (event) => {
      const item = event.target.closest("[data-pick-playlist]");
      if (!item) return;
      const id = item.dataset.pickPlaylist;
      if (selected.has(id)) selected.delete(id);
      else selected.add(id);
      item.classList.toggle("is-selected", selected.has(id));
      item.setAttribute("aria-checked", selected.has(id) ? "true" : "false");
      updateSave();
    });

    const filter = body.querySelector("[data-picker-filter]");
    if (filter) {
      filter.addEventListener("input", () => renderList(filter.value));
    }

    createButton.addEventListener("click", async () => {
      const playlist = await createPlaylistInteractive({ navigate: false });
      if (!playlist) return;
      selected.add(playlist.id);
      renderSidebarPlaylists();
      renderList(filter ? filter.value : "");
      toast("Playlist baru ditambahkan. Tekan Tambahkan untuk menyimpan.", { icon: "info" });
    });

    renderList("");
  }

  function openAddTracksToPlaylist(playlistId) {
    const playlist = L.getPlaylist(playlistId);
    if (!playlist) return;
    const existing = new Set(playlist.trackIds);
    const available = L.tracksAlphabetical().filter((track) => !existing.has(track.id));
    const selected = new Set();
    const body = document.createElement("div");

    if (!L.allTracks().length) {
      let emptyModal;
      emptyModal = UI.openModal({
        title: "Tambah lagu",
        eyebrow: "Playlist",
        sub: playlist.name,
        body: AM.Views.emptyState({
          icon: "music",
          title: "Perpustakaan masih kosong",
          text: "Impor musik terlebih dahulu untuk menambahkan lagu ke playlist.",
          actions:
            '<button class="btn btn--primary" type="button" data-action="open-import">' +
            icon("upload") +
            "<span>Impor musik</span></button>"
        }),
        footer: UI.makeButton("Tutup", { primary: true, onClick: () => emptyModal.close() })
      });
      return;
    }

    body.innerHTML =
      '<div class="picker-search"><input class="input" type="search" data-picker-filter placeholder="Cari lagu, artis, atau album…" aria-label="Cari lagu"></div>' +
      '<div class="picker-list picker-list--tracks" data-picker-list></div>';

    const footer = document.createElement("div");
    footer.className = "inline-actions";
    const cancel = UI.makeButton("Batal", { onClick: () => api.close() });
    const save = UI.makeButton("Tambahkan", { primary: true, onClick: () => doSave() });
    footer.appendChild(cancel);
    footer.appendChild(save);

    let api;

    function renderTracks(filter) {
      const list = body.querySelector("[data-picker-list]");
      if (!list) return;
      const needle = U.normalize(filter || "");
      const tracks = available.filter((track) => {
        if (!needle) return true;
        return (
          U.normalize(track.title).includes(needle) ||
          U.normalize(track.artist).includes(needle) ||
          U.normalize(track.album).includes(needle)
        );
      });
      if (!available.length) {
        list.innerHTML =
          '<div class="picker-empty">Semua lagu di perpustakaan sudah ada di playlist ini.</div>';
      } else if (!tracks.length) {
        list.innerHTML = '<div class="picker-empty">Tidak ada lagu yang cocok.</div>';
      } else {
        list.innerHTML = tracks
          .map((track) => {
            const isSelected = selected.has(track.id);
            return (
              '<button class="picker-item' +
              (isSelected ? " is-selected" : "") +
              '" type="button" role="checkbox" aria-checked="' +
              (isSelected ? "true" : "false") +
              '" data-pick-track="' +
              U.esc(track.id) +
              '">' +
              '<span class="picker-item__art"><img src="' +
              U.esc(L.trackArt(track)) +
              '" alt="" loading="lazy"></span>' +
              '<span class="picker-item__text"><span class="picker-item__title">' +
              U.esc(track.title) +
              '</span><span class="picker-item__sub">' +
              U.esc(track.artist) +
              (track.album ? " · " + U.esc(track.album) : "") +
              "</span></span>" +
              '<span class="picker-item__check">' +
              icon("check") +
              "</span></button>"
            );
          })
          .join("");
      }
      updateSave();
    }

    function updateSave() {
      save.disabled = !selected.size;
      save.innerHTML =
        icon("plus") + "<span>" + (selected.size ? "Tambah (" + selected.size + ")" : "Tambahkan") + "</span>";
    }

    async function doSave() {
      if (!selected.size) return;
      const added = await L.addToPlaylist(playlistId, Array.from(selected));
      api.close();
      if (added) {
        toast(added + " lagu ditambahkan ke “" + playlist.name + "”.", { type: "success" });
        refreshView({ keepScroll: true });
      } else {
        toast("Tidak ada lagu baru yang ditambahkan.", { icon: "info" });
      }
    }

    api = UI.openModal({
      title: "Tambah lagu",
      eyebrow: "Playlist",
      sub: playlist.name,
      width: "wide",
      body,
      footer,
      initialFocus: "[data-picker-filter]"
    });

    body.addEventListener("click", (event) => {
      const item = event.target.closest("[data-pick-track]");
      if (!item) return;
      const id = item.dataset.pickTrack;
      if (selected.has(id)) selected.delete(id);
      else selected.add(id);
      item.classList.toggle("is-selected", selected.has(id));
      item.setAttribute("aria-checked", selected.has(id) ? "true" : "false");
      updateSave();
    });

    const filter = body.querySelector("[data-picker-filter]");
    if (filter) filter.addEventListener("input", () => renderTracks(filter.value));

    renderTracks("");
  }

  /* ------------------------------------------------------------------------
     Impor
     ------------------------------------------------------------------------ */

  function importChooserHTML() {
    return (
      '<div class="dropzone" data-import-dropzone>' +
      '<span class="dropzone__icon">' +
      icon("upload") +
      "</span>" +
      "<h3>Seret file musik ke sini</h3>" +
      "<p>atau pilih file dari perangkatmu. Metadata dan sampul dibaca otomatis.</p>" +
      '<div class="import-actions">' +
      '<button class="btn btn--primary btn--small" type="button" data-import-pick>' +
      icon("folder") +
      "<span>Pilih file</span></button>" +
      '<button class="btn btn--secondary btn--small" type="button" data-import-folder>' +
      icon("folder") +
      "<span>Pilih folder</span></button>" +
      "</div>" +
      '<p class="import-formats"><strong>MP3 · M4A · FLAC · WAV · OGG</strong><br>File tetap berada di perangkat ini.</p>' +
      '<button class="text-btn" type="button" data-import-demo style="margin-top:8px">' +
      icon("sparkles") +
      " Coba perpustakaan demo</button>" +
      "</div>"
    );
  }

  function resetImportChooser(modal) {
    if (!modal) return;
    const target = state.importPlaylistId ? L.getPlaylist(state.importPlaylistId) : null;
    modal.setTitle(
      target ? "Impor ke playlist" : "Impor musik",
      target
        ? "File masuk ke perpustakaan sekaligus ke “" + target.name + "”."
        : "Tambahkan file audio dari perangkatmu."
    );
    modal.setBody(importChooserHTML());
    modal.setFooter(null);
    bindImportChooser(modal, modal.body);
  }

  function openImportDialog(options) {
    const opts = options || {};
    const target = opts.playlistId ? L.getPlaylist(opts.playlistId) : null;
    if (opts.playlistId) state.importPlaylistId = opts.playlistId;
    closeSidebar();
    if (state.activeImportModal) {
      if (!state.importJob) resetImportChooser(state.activeImportModal);
      return state.activeImportModal;
    }

    const body = document.createElement("div");
    body.innerHTML = importChooserHTML();

    const modal = UI.openModal({
      title: target ? "Impor ke playlist" : "Impor musik",
      eyebrow: target ? "Playlist" : "Perpustakaan",
      sub: target
        ? "File masuk ke perpustakaan sekaligus ke “" + target.name + "”."
        : "Tambahkan file audio dari perangkatmu.",
      body,
      onClose: () => {
        if (state.activeImportModal === modal) state.activeImportModal = null;
        if (state.importJob) state.importJob.cancel = true;
        state.importPlaylistId = "";
      }
    });

    state.activeImportModal = modal;
    bindImportChooser(modal, body);
    return modal;
  }

  function bindImportChooser(modal, body) {
    if (!body) return;
    const dropzone = body.querySelector("[data-import-dropzone]");
    const pick = body.querySelector("[data-import-pick]");
    const folder = body.querySelector("[data-import-folder]");
    const demo = body.querySelector("[data-import-demo]");

    if (pick) pick.addEventListener("click", () => els.fileInput && els.fileInput.click());
    if (folder) folder.addEventListener("click", () => els.folderInput && els.folderInput.click());
    if (demo) {
      demo.addEventListener("click", () => {
        loadDemo(modal);
      });
    }

    if (dropzone) {
      dropzone.addEventListener("click", (event) => {
        if (event.target.closest("button, a, input")) return;
        if (els.fileInput) els.fileInput.click();
      });
      dropzone.addEventListener("dragover", (event) => {
        event.preventDefault();
        event.stopPropagation();
        dropzone.classList.add("is-dragover");
      });
      dropzone.addEventListener("dragleave", () => {
        dropzone.classList.remove("is-dragover");
      });
      dropzone.addEventListener("drop", async (event) => {
        event.preventDefault();
        event.stopPropagation();
        dropzone.classList.remove("is-dragover");
        if (state.importJob) {
          toast("Impor sedang berjalan. Tunggu hingga selesai.", { icon: "info" });
          return;
        }
        const files = await filesFromDataTransfer(event.dataTransfer);
        if (files.length) startImport(files);
        else toast("Tidak ada file yang terbaca.", { icon: "alert" });
      });
    }
  }

  function showImportProgress(modal, options) {
    if (!modal) return;
    const opts = options || {};
    modal.setTitle(opts.title || "Mengimpor musik", opts.sub || "Jangan tutup jendela ini.");
    const body = document.createElement("div");
    body.innerHTML =
      '<div class="progress"><div class="progress__bar" data-import-bar></div></div>' +
      '<div class="progress-meta"><strong data-import-count>Menyiapkan…</strong><span data-import-pct>0%</span></div>' +
      '<div class="import-progress-file" data-import-file><span data-import-stage>Membaca file</span> · <span data-import-name>—</span></div>';
    modal.setBody(body);
    if (opts.onCancel) {
      const footer = document.createElement("div");
      footer.className = "inline-actions";
      const cancel = UI.makeButton("Batalkan", {
        onClick: () => {
          cancel.disabled = true;
          cancel.innerHTML = "<span>Membatalkan…</span>";
          opts.onCancel();
        }
      });
      footer.appendChild(cancel);
      modal.setFooter(footer);
    } else {
      modal.setFooter(null);
    }
  }

  function updateImportProgress(modal, detail) {
    if (!modal || !modal.el) return;
    const current = Number(detail && detail.current) || 0;
    const total = Number(detail && detail.total) || 0;
    const ratio = total > 0 ? U.clamp(current / total, 0, 1) : 0;
    const bar = modal.el.querySelector("[data-import-bar]");
    const count = modal.el.querySelector("[data-import-count]");
    const pct = modal.el.querySelector("[data-import-pct]");
    const stage = modal.el.querySelector("[data-import-stage]");
    const name = modal.el.querySelector("[data-import-name]");
    if (bar) bar.style.width = (ratio * 100).toFixed(2) + "%";
    if (pct) pct.textContent = Math.round(ratio * 100) + "%";
    if (count) {
      count.textContent =
        total > 0 ? "Memproses " + current + " dari " + total + " file" : "Memeriksa file…";
    }
    if (stage) stage.textContent = (detail && detail.stage) || "Memproses";
    if (name) name.textContent = (detail && detail.name) || "—";
  }

  function summaryRow(iconName, html) {
    return '<div class="import-summary__row">' + icon(iconName) + "<div>" + html + "</div></div>";
  }

  function importSummaryHTML(summary) {
    const rows = [];
    if (summary.added) {
      rows.push(
        summaryRow("check", "<strong>" + summary.added + " lagu</strong> berhasil diimpor ke perpustakaan.")
      );
    }
    if (summary.restored) {
      rows.push(
        summaryRow("check", "<strong>" + summary.restored + " lagu</strong> dipulihkan dengan file audio.")
      );
    }
    if (summary.skipped) {
      rows.push(summaryRow("info", "<strong>" + summary.skipped + " lagu</strong> dilewati karena sudah ada."));
    }
    if (summary.unsupported) {
      rows.push(
        summaryRow("alert", "<strong>" + summary.unsupported + " file</strong> bukan audio yang didukung dan dilewati.")
      );
    }
    if (summary.failed) {
      rows.push(summaryRow("alert", "<strong>" + summary.failed + " file</strong> gagal diimpor."));
    }
    if (summary.cancelled) {
      rows.push(summaryRow("info", "Impor dibatalkan sebelum semua file selesai."));
    }
    if (summary.playlistName) {
      rows.push(
        summaryRow(
          "playlist",
          summary.playlistAdded
            ? "<strong>" +
              summary.playlistAdded +
              " lagu</strong> ditambahkan ke playlist “" +
              U.esc(summary.playlistName) +
              "”."
            : "Semua lagu sudah ada di playlist “" + U.esc(summary.playlistName) + "”."
        )
      );
    }
    if (!rows.length) {
      rows.push(
        summaryRow(
          "info",
          summary.errors && summary.errors.length
            ? "Tidak ada file yang berhasil diimpor."
            : "Tidak ada file audio yang dipilih."
        )
      );
    }
    if (summary.errors && summary.errors.length) {
      summary.errors.slice(0, 12).forEach((error) => {
        rows.push(
          summaryRow(
            "alert",
            "<strong>" + U.esc(error.name || "File") + "</strong><br>" + U.esc(error.message || "Gagal diimpor")
          )
        );
      });
    }
    return '<div class="import-summary">' + rows.join("") + "</div>";
  }

  function showImportSummary(modal, summary) {
    if (!modal || !modal.el || !modal.el.isConnected) return;
    const added = summary.added || 0;
    const restored = summary.restored || 0;
    const title = added || restored
      ? "Impor selesai"
      : summary.cancelled
        ? "Impor dibatalkan"
        : "Tidak ada yang diimpor";
    const sub = added
      ? added +
        " lagu ditambahkan ke perpustakaanmu" +
        (summary.playlistName ? " dan playlist “" + summary.playlistName + "”." : ".")
      : restored
        ? restored + " lagu dipulihkan dengan file audio."
        : "Periksa detail di bawah ini.";
    modal.setTitle(title, sub);
    modal.setBody(importSummaryHTML(summary));

    const footer = document.createElement("div");
    footer.className = "inline-actions";
    footer.appendChild(
      UI.makeButton("Impor lagi", {
        onClick: () => resetImportChooser(modal)
      })
    );
    footer.appendChild(
      UI.makeButton("Selesai", {
        primary: true,
        onClick: () => modal.close()
      })
    );
    modal.setFooter(footer);
  }

  async function applyImportPlaylistTarget(summary, playlistId) {
    const targetId = playlistId || state.importPlaylistId;
    if (!summary || !targetId) return summary;
    const playlist = L.getPlaylist(targetId);
    const ids = (summary.addedIds || []).concat(summary.existingIds || []);
    if (!playlist || !ids.length) return summary;
    summary.playlistId = playlist.id;
    summary.playlistName = playlist.name;
    summary.playlistAdded = await L.addToPlaylist(playlist.id, ids);
    return summary;
  }

  async function startImport(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    const targetPlaylistId = state.importPlaylistId;
    if (state.importJob) {
      toast("Impor sedang berjalan. Tunggu hingga selesai.", { icon: "info" });
      return;
    }

    const modal = state.activeImportModal || openImportDialog();
    const job = { cancel: false };
    state.importJob = job;

    const audioCount = files.filter((file) => L.isAudioFile(file)).length;
    showImportProgress(modal, {
      title: "Mengimpor musik",
      sub: "Jangan tutup jendela ini sampai selesai.",
      onCancel: () => {
        job.cancel = true;
        const count = modal.body.querySelector("[data-import-count]");
        if (count) count.textContent = "Membatalkan setelah file ini…";
      }
    });

    const off = L.on("importprogress", (detail) => updateImportProgress(modal, detail));
    let summary;
    try {
      summary = await L.importFiles(files, { shouldCancel: () => job.cancel });
    } catch (error) {
      console.error("[app] impor gagal:", error);
      summary = {
        total: audioCount,
        added: 0,
        restored: 0,
        skipped: 0,
        failed: files.length,
        unsupported: 0,
        errors: [{ name: "Impor", message: error && error.message ? error.message : "Gagal mengimpor" }],
        addedIds: [],
        cancelled: false
      };
    } finally {
      off();
      if (state.importJob === job) state.importJob = null;
    }

    await applyImportPlaylistTarget(summary, targetPlaylistId);

    if (modal.el && modal.el.isConnected) {
      showImportSummary(modal, summary);
    } else if (summary.playlistName) {
      toast(
        (summary.playlistAdded || 0) +
          " lagu ditambahkan ke playlist “" +
          summary.playlistName +
          "”.",
        { type: "success" }
      );
    } else if (summary.added || summary.restored) {
      const parts = [];
      if (summary.added) parts.push(summary.added + " lagu diimpor ke perpustakaan.");
      if (summary.restored) parts.push(summary.restored + " lagu dipulihkan dengan file audio.");
      toast(parts.join(" "), { type: "success" });
    } else if (summary.failed || summary.errors.length) {
      toast("Impor selesai dengan masalah. " + summary.failed + " file gagal.", { type: "error" });
    }
  }

  async function loadDemo(sourceModal) {
    if (state.importJob) {
      toast("Impor sedang berjalan. Tunggu hingga selesai.", { icon: "info" });
      return;
    }
    if (L.getSetting("demoLoaded", false) && L.allTracks().length) {
      toast("Perpustakaan demo sudah dimuat.", { icon: "info" });
      return;
    }
    if (L.allTracks().length) {
      const ok = await UI.confirm({
        title: "Muat perpustakaan demo?",
        message:
          "Ini akan menambahkan 12 lagu demo ke perpustakaanmu. Kamu bisa menghapusnya kapan saja tanpa memengaruhi file aslimu.",
        confirmLabel: "Muat demo"
      });
      if (!ok) return;
    }

    const modal = sourceModal || state.activeImportModal || openImportDialog();
    const targetPlaylistId = state.importPlaylistId;
    showImportProgress(modal, {
      title: "Menyiapkan demo",
      sub: "Membuat audio contoh di browser. Ini mungkin memerlukan beberapa detik."
    });

    const updateDemo = (detail) =>
      updateImportProgress(modal, {
        current: detail.current,
        total: detail.total,
        name: detail.name,
        stage: "Merender audio demo"
      });
    const updateImport = (detail) => updateImportProgress(modal, detail);
    const offDemo = L.on("demo-progress", updateDemo);
    const offImport = L.on("importprogress", updateImport);

    let summary;
    try {
      summary = await L.importDemo();
    } catch (error) {
      console.error("[app] demo gagal:", error);
      summary = {
        total: 0,
        added: 0,
        skipped: 0,
        failed: 1,
        unsupported: 0,
        errors: [{ name: "Demo", message: error && error.message ? error.message : "Gagal membuat demo" }],
        addedIds: [],
        cancelled: false
      };
    } finally {
      offDemo();
      offImport();
    }

    await applyImportPlaylistTarget(summary, targetPlaylistId);

    if (modal.el && modal.el.isConnected) {
      showImportSummary(modal, summary);
    } else if (summary.added) {
      toast("Perpustakaan demo siap — " + summary.added + " lagu ditambahkan.", { type: "success" });
    }
    if (summary.added) refreshView({ focusSearch: false });
  }

  async function filesFromDataTransfer(dataTransfer) {
    if (!dataTransfer) return [];
    const items = dataTransfer.items ? Array.from(dataTransfer.items) : [];
    const entries = items
      .filter((item) => item.kind === "file" && typeof item.webkitGetAsEntry === "function")
      .map((item) => item.webkitGetAsEntry())
      .filter(Boolean);

    if (!entries.length) return Array.from(dataTransfer.files || []);

    const files = [];
    for (const entry of entries) {
      // eslint-disable-next-line no-await-in-loop
      await walkEntry(entry, files);
    }
    return files;
  }

  function readEntryFile(entry) {
    return new Promise((resolve) => {
      entry.file(
        (file) => resolve(file),
        () => resolve(null)
      );
    });
  }

  function readDirectoryEntries(reader) {
    return new Promise((resolve) => {
      const result = [];
      const read = () => {
        reader.readEntries(
          (entries) => {
            if (!entries.length) {
              resolve(result);
              return;
            }
            result.push.apply(result, entries);
            read();
          },
          () => resolve(result)
        );
      };
      read();
    });
  }

  async function walkEntry(entry, result) {
    if (!entry) return;
    if (entry.isFile) {
      const file = await readEntryFile(entry);
      if (file) result.push(file);
      return;
    }
    if (entry.isDirectory) {
      const reader = entry.createReader();
      const entries = await readDirectoryEntries(reader);
      for (const child of entries) {
        // eslint-disable-next-line no-await-in-loop
        await walkEntry(child, result);
      }
    }
  }

  function bindGlobalDrop() {
    const hasFiles = (event) => {
      const types = event.dataTransfer && event.dataTransfer.types;
      return types ? Array.from(types).includes("Files") : false;
    };

    const modalOpen = () => UI.hasOpenModal();

    window.addEventListener("dragenter", (event) => {
      if (!hasFiles(event) || modalOpen()) return;
      event.preventDefault();
      state.dragDepth += 1;
      if (els.dropOverlay) els.dropOverlay.hidden = false;
    });

    window.addEventListener("dragover", (event) => {
      if (!hasFiles(event)) return;
      if (modalOpen()) {
        if (els.dropOverlay) els.dropOverlay.hidden = true;
        return;
      }
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
      if (els.dropOverlay) els.dropOverlay.hidden = false;
    });

    window.addEventListener("dragleave", (event) => {
      if (!hasFiles(event)) return;
      state.dragDepth = Math.max(0, state.dragDepth - 1);
      if ((!state.dragDepth || modalOpen()) && els.dropOverlay) els.dropOverlay.hidden = true;
    });

    window.addEventListener("drop", async (event) => {
      if (!hasFiles(event) || modalOpen()) return;
      event.preventDefault();
      state.dragDepth = 0;
      if (els.dropOverlay) els.dropOverlay.hidden = true;
      if (state.importJob) {
        toast("Impor sedang berjalan. Tunggu hingga selesai.", { icon: "info" });
        return;
      }
      const files = await filesFromDataTransfer(event.dataTransfer);
      if (files.length) startImport(files);
      else toast("Tidak ada file audio yang terbaca.", { icon: "alert" });
    });
  }

  /* ------------------------------------------------------------------------
     Pengaturan
     ------------------------------------------------------------------------ */

  /* ------------------------------------------------------------------------
     Struktur halaman Pengaturan — hub kategori + halaman detail per kategori.
     Setiap kategori punya ikon, deskripsi, dan ringkasan state terkini.
     Barisnya tetap memakai markup .settings-row dan aksi yang sama agar
     seluruh logika pengaturan lama tidak berubah.
     ------------------------------------------------------------------------ */

  const SETTINGS_SECTIONS = [
    {
      id: "tampilan",
      icon: "sun",
      title: "Tampilan",
      desc: "Tema dan tampilan antarmuka.",
      summary: function () {
        return document.documentElement.getAttribute("data-theme") === "light" ? "Terang" : "Gelap";
      }
    },
    {
      id: "pemutaran",
      icon: "shuffle",
      title: "Pemutaran",
      desc: "Acak, ulangi, dan timer tidur.",
      summary: function () {
        return (
          "Acak: " +
          (P.state.shuffle ? "Aktif" : "Mati") +
          " · Ulangi: " +
          (P.state.repeat === "one" ? "Satu" : P.state.repeat === "all" ? "Semua" : "Mati")
        );
      }
    },
    {
      id: "audio",
      icon: "speaker",
      title: "Audio",
      desc: "Kualitas streaming dan unduhan (Tracks, cadangan YouTube).",
      summary: function () {
        const stream = STREAM_FORMATS.find(function (item) {
          return item.id === L.getSetting("streamQuality", "high");
        });
        const download = DOWNLOAD_QUALITIES.find(function (item) {
          return item.id === L.getSetting("downloadQuality", "best");
        });
        return "Streaming: " + (stream ? stream.label : "Tinggi") + " · Unduhan: " + (download ? download.label : "Terbaik");
      }
    },
    {
      id: "discord",
      icon: "globe",
      title: "Discord",
      desc: "Tampilkan lagu yang sedang diputar di status Discord.",
      desktopOnly: true,
      summary: function () {
        return L.getSetting("discordPresence", true) ? "Aktif" : "Mati";
      }
    },
    {
      id: "audiolab",
      icon: "sliders",
      title: "Audio Lab",
      desc: "Equalizer, efek audio, transisi lagu, dan kecepatan.",
      summary: function () {
        const eq = L.getSetting("eqEnabled", false)
          ? audioLabPresetLabel(String(L.getSetting("eqPreset", "datar")))
          : "Mati";
        const fade = Number(L.getSetting("crossfadeSeconds", 0)) || 0;
        return "EQ: " + eq + " · Transisi: " + (fade ? fade + " dtk" : "Mati");
      }
    },
    {
      id: "akun",
      icon: "user",
      title: "Akun & Impor Playlist",
      desc: "Impor playlist YouTube, Spotify, Apple Music, dan akun YouTube opsional.",
      summary: function () {
        const status = AM.Account ? AM.Account.getStatus() : null;
        if (status && status.connected) {
          return "Terhubung: " + (status.accountName || "Akun YouTube");
        }
        return "YouTube · Spotify · Apple Music";
      }
    },
    {
      id: "data",
      icon: "folder",
      title: "Perpustakaan & Penyimpanan",
      desc: "Impor musik, penyimpanan lokal, dan data.",
      summary: function () {
        const count = L.state.tracks.length;
        if (!count) return "Belum ada musik";
        return count + " lagu · " + U.fmtBytes(L.totalSize());
      }
    },
    {
      id: "tentang",
      icon: "info",
      title: "Tentang",
      desc: "Pintasan, kredit, dan informasi aplikasi.",
      summary: function () {
        return "Versi aplikasi · pintasan keyboard · kredit open source";
      }
    }
  ];

  function availableSettingsSections() {
    return SETTINGS_SECTIONS.filter(function (item) {
      return !item.desktopOnly || isDesktopApp();
    });
  }

  function settingsSectionMeta(section) {
    return (
      availableSettingsSections().find(function (item) {
        return item.id === section;
      }) || null
    );
  }

  // Indeks pencarian pengaturan individual. `focus` adalah nilai
  // data-setting pada baris tujuan; `keywords` membantu pencocokan longgar.
  const SETTINGS_INDEX = [
    { id: "theme", label: "Tema", section: "tampilan", keywords: "tema tampilan mode gelap terang amoled dark light" },
    { id: "language", label: "Bahasa", section: "tampilan", keywords: "bahasa language english indonesia inggris terjemahan locale" },
    { id: "shuffle", label: "Acak", section: "pemutaran", keywords: "acak shuffle random urutan antrean" },
    { id: "repeat", label: "Ulangi", section: "pemutaran", keywords: "ulangi repeat loop semua satu" },
    { id: "sleep", label: "Timer tidur", section: "pemutaran", keywords: "timer tidur sleep otomatis berhenti" },
    { id: "stream", label: "Format streaming", section: "audio", keywords: "streaming kualitas bitrate opus aac flac lossless monochrome tracks" },
    { id: "stats", label: "Stats for nerds", section: "audio", keywords: "stats info detail format audio now playing" },
    { id: "download", label: "Kualitas unduhan", section: "audio", keywords: "unduhan download kualitas flac lossless" },
    { id: "playlist-import", label: "Impor playlist eksternal", section: "akun", keywords: "impor playlist youtube spotify apple music tautan link" },
    { id: "youtube-account", label: "Akun YouTube", section: "akun", keywords: "akun youtube login oauth metrolist sinkron playlist" },
    { id: "crossfade", label: "Transisi lagu", section: "audiolab", keywords: "transisi crossfade fade mulus perpindahan antar lagu" },
    { id: "eq", label: "Equalizer", section: "audiolab", keywords: "equalizer eq sepuluh band 10 pita bass treble frekuensi koreksi suara" },
    { id: "eqpreset", label: "Preset equalizer", section: "audiolab", keywords: "preset equalizer bass vokal elektronik akustik rock datar" },
    { id: "eqband", label: "Kurva equalizer", section: "audiolab", keywords: "kurva pita db desibel slider 31hz 62hz 125hz 250hz 500hz 1khz 2khz 4khz 8khz 16khz" },
    { id: "mono", label: "Mono audio", section: "audiolab", keywords: "mono satu kanal speaker headset" },
    { id: "comp", label: "Kompresor dinamis", section: "audiolab", keywords: "kompresor compressor meratakan volume keras pelan dinamika" },
    { id: "speed", label: "Kecepatan putar", section: "audiolab", keywords: "kecepatan speed tempo lambat cepat 1x 2x putaran" },
    { id: "pitch", label: "Pertahankan nada", section: "audiolab", keywords: "pitch nada chipmunk preservesPitch tempo nada asli" },
    {
      id: "discord",
      label: "Status Discord",
      section: "discord",
      keywords: "discord rich presence status lagu spotify aplikasi desktop"
    },
    { id: "name", label: "Nama panggilan", section: "data", keywords: "nama panggilan sapaan panggil profil onboarding" },
    { id: "import", label: "Impor musik", section: "data", keywords: "impor musik file upload mp3 m4a flac wav ogg" },
    { id: "demo", label: "Perpustakaan demo", section: "data", keywords: "demo contoh lagu percobaan" },
    { id: "storage", label: "Penyimpanan", section: "data", keywords: "penyimpanan storage kuota indexeddb memori data" },
    { id: "backup", label: "Cadangkan data", section: "data", keywords: "cadangkan backup ekspor export json unduh simpan data riwayat statistik" },
    { id: "restore", label: "Pulihkan cadangan", section: "data", keywords: "pulihkan restore impor import backup cadangan json gabungkan ganti" },
    { id: "clear", label: "Hapus semua data", section: "data", keywords: "hapus semua data reset bersihkan" },
    isDesktopApp()
      ? { id: "update", label: "Versi aplikasi", section: "tentang", keywords: "versi pembaruan update aplikasi windows tentang" }
      : { id: "install", label: "Pasang aplikasi", section: "tentang", keywords: "pasang install pwa aplikasi offline layar utama" },
    { id: "shortcuts", label: "Pintasan keyboard", section: "tentang", keywords: "pintasan keyboard shortcut bantuan" }
  ];

  function settingsThemeRow() {
    const theme = document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark";
    return (
      '<div class="settings-row" data-setting="theme"><div class="settings-row__text"><div class="settings-row__title">Tema</div><div class="settings-row__sub">Mode gelap memakai hitam murni untuk layar AMOLED.</div></div>' +
      '<div class="settings-row__action"><div class="segmented">' +
      '<button class="segmented__btn' +
      (theme === "dark" ? " is-active" : "") +
      '" type="button" data-action="set-theme" data-theme="dark">' +
      icon("moon") +
      "Gelap</button>" +
      '<button class="segmented__btn' +
      (theme === "light" ? " is-active" : "") +
      '" type="button" data-action="set-theme" data-theme="light">' +
      icon("sun") +
      "Terang</button>" +
      "</div></div></div>"
    );
  }

  function settingsLanguageRow() {
    const lang = AM.I18n && typeof AM.I18n.language === "function" ? AM.I18n.language() : "en";
    return (
      '<div class="settings-row" data-setting="language"><div class="settings-row__text"><div class="settings-row__title">Bahasa</div><div class="settings-row__sub">Pilih bahasa yang dipakai Vinyl.</div></div>' +
      '<div class="settings-row__action"><div class="segmented">' +
      '<button class="segmented__btn' +
      (lang === "en" ? " is-active" : "") +
      '" type="button" data-action="set-language" data-value="en">English</button>' +
      '<button class="segmented__btn' +
      (lang === "id" ? " is-active" : "") +
      '" type="button" data-action="set-language" data-value="id">Indonesia</button>' +
      "</div></div></div>"
    );
  }

  function settingsShuffleRow() {
    const shuffle = P.state.shuffle;
    return (
      '<div class="settings-row" data-setting="shuffle"><div class="settings-row__text"><div class="settings-row__title">Acak</div><div class="settings-row__sub">Putar antrean dalam urutan acak.</div></div>' +
      '<div class="settings-row__action"><div class="segmented">' +
      '<button class="segmented__btn' +
      (!shuffle ? " is-active" : "") +
      '" type="button" data-action="set-shuffle" data-value="false">Mati</button>' +
      '<button class="segmented__btn' +
      (shuffle ? " is-active" : "") +
      '" type="button" data-action="set-shuffle" data-value="true">Aktif</button>' +
      "</div></div></div>"
    );
  }

  function settingsRepeatRow() {
    const repeat = P.state.repeat;
    return (
      '<div class="settings-row" data-setting="repeat"><div class="settings-row__text"><div class="settings-row__title">Ulangi</div><div class="settings-row__sub">Ulangi semua lagu atau satu lagu.</div></div>' +
      '<div class="settings-row__action"><div class="segmented">' +
      '<button class="segmented__btn' +
      (repeat === "off" ? " is-active" : "") +
      '" type="button" data-action="set-repeat" data-value="off">Mati</button>' +
      '<button class="segmented__btn' +
      (repeat === "all" ? " is-active" : "") +
      '" type="button" data-action="set-repeat" data-value="all">Semua</button>' +
      '<button class="segmented__btn' +
      (repeat === "one" ? " is-active" : "") +
      '" type="button" data-action="set-repeat" data-value="one">Satu</button>' +
      "</div></div></div>"
    );
  }

  function settingsSleepRow() {
    return (
      '<div class="settings-row" data-setting="sleep"><div class="settings-row__text"><div class="settings-row__title">Timer tidur</div><div class="settings-row__sub" id="settingsSleepText">Nonaktif — pemutaran berhenti mengikuti pilihanmu.</div></div>' +
      '<div class="settings-row__action"><button class="btn btn--secondary btn--small" type="button" data-action="sleep-menu">' +
      icon("moon") +
      "Atur</button></div></div>"
    );
  }

  function settingsStreamRow() {
    const streamQuality = L.getSetting("streamQuality", "high");
    return (
      '<div class="settings-row" data-setting="stream"><div class="settings-row__text"><div class="settings-row__title">Format streaming</div><div class="settings-row__sub">Hemat = OPUS 70 kbps · Standar = OPUS 160 kbps · Tinggi = hingga 256 kbps (AAC/OPUS) · FLAC = lossless dari katalog Tracks (monochrome.st) bila lagunya tersedia; jika tidak, otomatis turun ke audio YouTube terbaik. Format yang benar-benar dipakai selalu tampil di pemutar.</div></div>' +
      '<div class="settings-row__action">' +
      qualitySegmented("set-stream-quality", streamQuality, "", STREAM_FORMATS) +
      "</div></div>"
    );
  }

  function settingsStatsRow() {
    const statsForNerds = !!L.getSetting("statsForNerds", false);
    return (
      '<div class="settings-row" data-setting="stats"><div class="settings-row__text"><div class="settings-row__title">Stats for nerds</div><div class="settings-row__sub">Tampilkan baris detail kecil di bawah judul pada tampilan Now Playing. Klik chip format di pemutar untuk membuka panel info lengkap.</div></div>' +
      '<div class="settings-row__action"><div class="segmented">' +
      '<button class="segmented__btn' +
      (statsForNerds ? "" : " is-active") +
      '" type="button" data-action="set-stats" data-value="false">Mati</button>' +
      '<button class="segmented__btn' +
      (statsForNerds ? " is-active" : "") +
      '" type="button" data-action="set-stats" data-value="true">Aktif</button>' +
      "</div></div></div>"
    );
  }

  function settingsDownloadRow() {
    const downloadQuality = L.getSetting("downloadQuality", "best");
    return (
      '<div class="settings-row" data-setting="download"><div class="settings-row__text"><div class="settings-row__title">Kualitas unduhan</div><div class="settings-row__sub">Unduhan berjalan langsung di browser, tanpa server lokal maupun ffmpeg. Pilih <strong>FLAC</strong> untuk mengambil versi lossless dari katalog Tracks; bila lagunya tidak tersedia, audio terbaik YouTube yang diunduh. Pilihan lain mengunduh audio sumber YouTube (OPUS/AAC).</div></div>' +
      '<div class="settings-row__action">' +
      qualitySegmented("set-download-quality", downloadQuality) +
      "</div></div>"
    );
  }

  function settingsNameRow() {
    const stored = L.getSetting("displayName", "");
    const name = typeof stored === "string" ? stored.trim() : "";
    return (
      '<div class="settings-row" data-setting="name"><div class="settings-row__text"><div class="settings-row__title">Nama panggilan</div><div class="settings-row__sub">' +
      (name
        ? "Vinyl menyapamu dengan &ldquo;" +
          U.esc(name) +
          "&rdquo; di Beranda. Tersimpan di perangkat ini."
        : "Vinyl belum tahu harus memanggilmu apa. Atur nama panggilan untuk sapaan di Beranda.") +
      '</div></div><div class="settings-row__action"><button class="btn btn--secondary btn--small" type="button" data-action="edit-name">' +
      icon("edit") +
      (name ? "Ubah" : "Atur") +
      "</button></div></div>"
    );
  }

  function settingsImportRow() {
    return (
      '<div class="settings-row" data-setting="import"><div class="settings-row__text"><div class="settings-row__title">Impor musik</div><div class="settings-row__sub">MP3, M4A, FLAC, WAV, OGG, dan format audio lain yang didukung browser.</div></div>' +
      '<div class="settings-row__action"><button class="btn btn--secondary btn--small" type="button" data-action="settings-import">' +
      icon("upload") +
      "Impor</button></div></div>"
    );
  }

  function settingsDemoRow() {
    return (
      '<div class="settings-row" data-setting="demo"><div class="settings-row__text"><div class="settings-row__title">Perpustakaan demo</div><div class="settings-row__sub">Tambahkan 12 lagu contoh untuk mencoba semua fitur tanpa file pribadi.</div></div>' +
      '<div class="settings-row__action"><button class="btn btn--secondary btn--small" type="button" data-action="settings-demo">' +
      icon("sparkles") +
      "Muat demo</button></div></div>"
    );
  }

  function settingsStorageRow() {
    return (
      '<div class="settings-row" data-setting="storage"><div class="settings-row__text"><div class="settings-row__title">Penyimpanan</div>' +
      '<div class="settings-row__sub" id="settingsStorageText">' +
      storageSummaryText() +
      '</div><div class="storage-line"><div class="storage-bar"><span id="settingsStorageBar" style="width:0%"></span></div></div></div>' +
      '<div class="settings-row__action"><span class="settings-row__sub">' +
      (L.state.storage === "indexeddb" ? "IndexedDB" : "Memori") +
      "</span></div></div>"
    );
  }

  function settingsBackupRow() {
    return (
      '<div class="settings-row" data-setting="backup"><div class="settings-row__text"><div class="settings-row__title">Cadangkan data</div><div class="settings-row__sub">Unduh metadata perpustakaan, playlist, riwayat, pengaturan, lagu suka, dan statistik putar sebagai file JSON. File audio tidak disertakan.</div></div>' +
      '<div class="settings-row__action"><button class="btn btn--secondary btn--small" type="button" data-action="settings-export">' +
      icon("download") +
      "Ekspor</button></div></div>"
    );
  }

  function settingsRestoreRow() {
    return (
      '<div class="settings-row" data-setting="restore"><div class="settings-row__text"><div class="settings-row__title">Pulihkan cadangan</div><div class="settings-row__sub">Gabungkan atau ganti data dari file cadangan Vinyl. Lagu lokal tetap perlu file audio aslinya untuk diputar.</div></div>' +
      '<div class="settings-row__action"><button class="btn btn--secondary btn--small" type="button" data-action="settings-import-backup">' +
      icon("upload") +
      "Impor</button></div></div>"
    );
  }

  function settingsClearRow() {
    return (
      '<div class="settings-row" data-setting="clear"><div class="settings-row__text"><div class="settings-row__title">Hapus semua data</div><div class="settings-row__sub">Menghapus seluruh lagu, sampul, dan playlist dari aplikasi. File asli tidak terhapus.</div></div>' +
      '<div class="settings-row__action"><button class="btn btn--danger btn--small" type="button" data-action="settings-clear">Hapus</button></div></div>'
    );
  }

  /* -- Audio Lab ------------------------------------------------------------ */

  const EQ_PRESET_LABELS = {
    datar: "Datar",
    bass: "Bass",
    vokal: "Vokal",
    elektronik: "Elektronik",
    akustik: "Akustik",
    rock: "Rock"
  };

  function audioLabPresetLabel(id) {
    return EQ_PRESET_LABELS[id] || "Datar";
  }

  function fmtDb(value) {
    // Tanpa satuan: kolom fader sempit (10 pita), satuan dijelaskan di
    // deskripsi baris ("−12 hingga +12 dB").
    const number = Math.round(Number(value) * 2) / 2;
    return (number > 0 ? "+" : "") + String(number).replace(".", ",");
  }

  function settingsAudioLabRows() {
    const eqEnabled = !!L.getSetting("eqEnabled", false);
    const eqPreset = String(L.getSetting("eqPreset", "datar"));
    const gains = AM.AudioLab ? AM.AudioLab.eqGains() : [0, 0, 0, 0, 0];
    const speed = Number(L.getSetting("playbackSpeed", 1)) || 1;
    const pitch = L.getSetting("preservePitch", true) !== false;
    const cf = Number(L.getSetting("crossfadeSeconds", 0)) || 0;

    const bands = AM.AudioLab
      ? AM.AudioLab.BANDS.map(function (band, index) {
          return (
            '<label class="eq-band">' +
            '<span class="eq-band__label">' +
            band.label +
            "</span>" +
            '<input class="eq-band__range" type="range" min="-12" max="12" step="0.5" value="' +
            gains[index] +
            '" data-band="' +
            index +
            '"' +
            ' orient="vertical"' +
            (eqEnabled ? "" : " disabled") +
            ' aria-label="Pita ' +
            band.label +
            '">' +
            '<span class="eq-band__value">' +
            fmtDb(gains[index]) +
            "</span>" +
            "</label>"
          );
        }).join("")
      : "";

    return (
      '<div class="settings-row" data-setting="crossfade"><div class="settings-row__text"><div class="settings-row__title">Transisi lagu</div><div class="settings-row__sub">Volume meluncur turun di akhir lagu lalu naik perlahan di awal lagu berikutnya, jadi perpindahan antar lagu terasa mulus. Bekerja di semua sumber, termasuk FLAC dan YouTube.</div></div>' +
      '<div class="settings-row__action"><div class="segmented">' +
      [0, 2, 4, 8].map(function (value) {
        return (
          '<button class="segmented__btn' +
          (cf === value ? " is-active" : "") +
          '" type="button" data-action="set-crossfade" data-value="' +
          value +
          '">' +
          (value ? value + " dtk" : "Mati") +
          "</button>"
        );
      }).join("") +
      "</div></div></div>" +
      '<div class="settings-row" data-setting="eq"><div class="settings-row__text"><div class="settings-row__title">Equalizer</div><div class="settings-row__sub">Koreksi sepuluh pita frekuensi (31 Hz - 16 kHz) lewat Web Audio. Berlaku untuk lagu yang diputar lewat server Vinyl atau file lokal; sumber lintas-origin dan pemutar YouTube iframe diputar langsung tanpa pemrosesan.</div></div>' +
      '<div class="settings-row__action"><div class="segmented">' +
      '<button class="segmented__btn' + (eqEnabled ? "" : " is-active") + '" type="button" data-action="set-eq" data-value="false">Mati</button>' +
      '<button class="segmented__btn' + (eqEnabled ? " is-active" : "") + '" type="button" data-action="set-eq" data-value="true">Aktif</button>' +
      "</div></div></div>" +
      '<div class="settings-row" data-setting="eqpreset"><div class="settings-row__text"><div class="settings-row__title">Preset equalizer</div><div class="settings-row__sub">Titik awal kurva; kamu bisa menyetel tiap pita lewat slider di bawah.</div></div>' +
      '<div class="settings-row__action"><div class="segmented">' +
      Object.keys(EQ_PRESET_LABELS).map(function (key) {
        return (
          '<button class="segmented__btn' +
          (eqPreset === key ? " is-active" : "") +
          '" type="button" data-action="set-eq-preset" data-value="' +
          key +
          '"' +
          (eqEnabled ? "" : " disabled") +
          ">" +
          EQ_PRESET_LABELS[key] +
          "</button>"
        );
      }).join("") +
      "</div></div></div>" +
      '<div class="settings-row settings-row--stack" data-setting="eqband"><div class="settings-row__text"><div class="settings-row__title">Kurva equalizer</div><div class="settings-row__sub">Geser tiap pita dari −12 hingga +12 dB. Perubahan terdengar langsung.</div></div>' +
      '<div class="eq-bands">' +
      bands +
      "</div></div>" +
      '<div class="settings-row" data-setting="mono"><div class="settings-row__text"><div class="settings-row__title">Mono audio</div><div class="settings-row__sub">Gabungkan kanal kiri dan kanan menjadi satu — berguna dengan satu speaker atau headset tengah.</div></div>' +
      '<div class="settings-row__action"><div class="segmented">' +
      '<button class="segmented__btn' + (!L.getSetting("monoAudio", false) ? " is-active" : "") + '" type="button" data-action="set-mono" data-value="false">Mati</button>' +
      '<button class="segmented__btn' + (L.getSetting("monoAudio", false) ? " is-active" : "") + '" type="button" data-action="set-mono" data-value="true">Aktif</button>' +
      "</div></div></div>" +
      '<div class="settings-row" data-setting="comp"><div class="settings-row__text"><div class="settings-row__title">Kompresor dinamis</div><div class="settings-row__sub">Meratakan bagian paling keras dan paling pelan, nyaman untuk dengarkan di lingkungan bising.</div></div>' +
      '<div class="settings-row__action"><div class="segmented">' +
      '<button class="segmented__btn' + (!L.getSetting("compressor", false) ? " is-active" : "") + '" type="button" data-action="set-comp" data-value="false">Mati</button>' +
      '<button class="segmented__btn' + (L.getSetting("compressor", false) ? " is-active" : "") + '" type="button" data-action="set-comp" data-value="true">Aktif</button>' +
      "</div></div></div>" +
      '<div class="settings-row" data-setting="speed"><div class="settings-row__text"><div class="settings-row__title">Kecepatan putar</div><div class="settings-row__sub">Ubah tempo pemutaran; pilihan tersimpan untuk semua lagu berikutnya.</div></div>' +
      '<div class="settings-row__action"><div class="segmented">' +
      [0.75, 1, 1.25, 1.5, 2].map(function (value) {
        const label = value === 1 ? "Normal" : String(value).replace(".", ",") + "×";
        return (
          '<button class="segmented__btn' +
          (speed === value ? " is-active" : "") +
          '" type="button" data-action="set-speed" data-value="' +
          value +
          '">' +
          label +
          "</button>"
        );
      }).join("") +
      "</div></div></div>" +
      '<div class="settings-row" data-setting="pitch"><div class="settings-row__text"><div class="settings-row__title">Pertahankan nada</div><div class="settings-row__sub">Saat kecepatan diubah, nada tetap seperti aslinya. Berlaku di pemutar elemen audio; pemutar YouTube IFrame selalu mempertahankan nada.</div></div>' +
      '<div class="settings-row__action"><div class="segmented">' +
      '<button class="segmented__btn' + (!pitch ? " is-active" : "") + '" type="button" data-action="set-pitch" data-value="false">Mati</button>' +
      '<button class="segmented__btn' + (pitch ? " is-active" : "") + '" type="button" data-action="set-pitch" data-value="true">Aktif</button>' +
      "</div></div></div>" +
      '<div class="settings-row" data-setting="graphstatus"><div class="settings-row__text"><div class="settings-row__title">Status pemrosesan</div><div class="settings-row__sub" id="audioLabStatus">' +
      (AM.AudioLab ? AM.AudioLab.statusText() : "") +
      "</div></div></div>"
    );
  }

  function settingsInstallRow() {
    if (isDesktopApp()) return settingsDesktopUpdateRow();

    if (isStandaloneApp()) {
      return (
        '<div class="settings-row" data-setting="install"><div class="settings-row__text"><div class="settings-row__title">Vinyl sudah terpasang</div><div class="settings-row__sub">Aplikasi berjalan di layar penuh. Buka lagi lewat ikon Vinyl di layar utama.</div></div>' +
        '<div class="settings-row__action"><span class="settings-row__note">' +
        icon("check") +
        "Terpasang</span></div></div>"
      );
    }

    if (isIosDevice()) {
      return (
        '<div class="settings-row" data-setting="install"><div class="settings-row__text"><div class="settings-row__title">Pasang aplikasi</div><div class="settings-row__sub">Di Safari, ketuk tombol Bagikan lalu pilih “Tambah ke Layar Utama”. Vinyl terbuka seperti aplikasi biasa.</div></div></div>'
      );
    }

    if (!installPrompt) {
      return (
        '<div class="settings-row" data-setting="install"><div class="settings-row__text"><div class="settings-row__title">Pasang aplikasi</div><div class="settings-row__sub">Buka menu browser lalu pilih “Pasang aplikasi”. Vinyl bisa dibuka dari layar utama tanpa address bar.</div></div></div>'
      );
    }

    return (
      '<div class="settings-row" data-setting="install"><div class="settings-row__text"><div class="settings-row__title">Pasang aplikasi</div><div class="settings-row__sub">Tambahkan Vinyl ke layar utama. Terbuka layar penuh dan tetap ringan dipakai di ponsel.</div></div>' +
      '<div class="settings-row__action"><button class="btn btn--ghost btn--small" type="button" data-action="install-app">Pasang</button></div></div>'
    );
  }

  function settingsAboutHTML() {
    const version = isDesktopApp() && window.vinylDesktop.version ? window.vinylDesktop.version : "1.4.2";
    return (
      '<div class="settings-row" data-setting="shortcuts"><div class="settings-row__text"><div class="settings-row__title">Vinyl</div><div class="settings-row__sub">Pemutar musik streaming bergaya Material 3 Expressive di browser. Tanpa akun, lengkap dengan FLAC lossless dan unduhan langsung dari browser.</div></div>' +
      '<div class="settings-row__action"><button class="text-btn" type="button" data-action="settings-shortcuts">Pintasan</button></div></div>' +
      settingsInstallRow() +
      '<p class="about-line">Dibuat dengan HTML, CSS, dan JavaScript murni, ditambah fungsi serverless untuk pencarian dan streaming. <strong>Space</strong> putar/jeda · <strong>←/→</strong> geser 5 detik · <strong>⌘K/Ctrl K</strong> cari · <strong>M</strong> bisukan · <strong>Q</strong> antrean.</p>' +
      '<p class="about-line">Versi ' +
      U.esc(version) +
      ' · Lisensi: GPL-3.0-or-later · <a href="https://github.com/ZakiMisuchaAndefi/Vinyl" target="_blank" rel="noopener noreferrer">Kode sumber</a> · <a href="https://github.com/ZakiMisuchaAndefi/Vinyl/blob/main/THIRD_PARTY_NOTICES.md" target="_blank" rel="noopener noreferrer">Pemberitahuan pihak ketiga</a>.</p>' +
      '<p class="about-line">Terima kasih untuk proyek open source dan layanan yang membuat Vinyl mungkin. <a href="https://github.com/ZakiMisuchaAndefi/Vinyl#terima-kasih--" target="_blank" rel="noopener noreferrer">Lihat kredit lengkap</a>.</p>' +
      '<div class="settings-profile" data-setting="social">' +
      '<img class="settings-profile__avatar" src="/assets/dev-avatar.jpg" alt="Foto profil Instagram @zzkyand__" width="64" height="64">' +
      '<div class="settings-profile__body">' +
      '<span class="settings-profile__name">@zzkyand__</span>' +
      '<span class="settings-profile__role">Pengembang Vinyl</span>' +
      '<div class="settings-profile__links">' +
      '<a class="text-btn settings-social__link" href="https://www.instagram.com/zzkyand__/" target="_blank" rel="noopener noreferrer" aria-label="Instagram pengembang: zzkyand__">' +
      icon("instagram") +
      "Instagram</a>" +
      '<a class="text-btn settings-social__link" href="https://github.com/ZakiMisuchaAndefi" target="_blank" rel="noopener noreferrer" aria-label="GitHub pengembang: ZakiMisuchaAndefi">' +
      icon("github") +
      "GitHub</a>" +
      "</div>" +
      "</div>" +
      "</div>"
    );
  }

  function settingsDiscordRows() {
    const on = !!L.getSetting("discordPresence", true);
    return (
      '<div class="settings-row" data-setting="discord"><div class="settings-row__text"><div class="settings-row__title">Status Discord</div><div class="settings-row__sub">Tampilkan lagu yang sedang diputar di status Discord (Rich Presence) selama aplikasi desktop terbuka. Judul, artis, sampul, dan progres muncul di profilmu. Application ID Vinyl sudah tertanam, jadi cukup aktifkan.</div>' +
      '<div class="settings-row__sub" id="settingsDiscordStatus">' +
      U.esc(discordStatusLine()) +
      "</div></div>" +
      '<div class="settings-row__action"><div class="segmented">' +
      '<button class="segmented__btn' +
      (!on ? " is-active" : "") +
      '" type="button" data-action="set-discord-presence" data-value="false">Mati</button>' +
      '<button class="segmented__btn' +
      (on ? " is-active" : "") +
      '" type="button" data-action="set-discord-presence" data-value="true">Aktif</button>' +
      "</div></div></div>"
    );
  }

  function discordStatusLine() {
    return AM.Presence && typeof AM.Presence.describeStatus === "function"
      ? AM.Presence.describeStatus()
      : T("Nonaktif");
  }

  function settingsRowsFor(section) {
    switch (section) {
      case "tampilan":
        return settingsThemeRow() + settingsLanguageRow();
      case "pemutaran":
        return settingsShuffleRow() + settingsRepeatRow() + settingsSleepRow();
      case "audio":
        return settingsStreamRow() + settingsStatsRow() + settingsDownloadRow();
      case "discord":
        return settingsDiscordRows();
      case "audiolab":
        return settingsAudioLabRows();
      case "akun":
        return settingsAccountSectionHTML();
      case "data":
        return settingsNameRow() + settingsImportRow() + settingsDemoRow() + settingsStorageRow() + settingsBackupRow() + settingsRestoreRow() + settingsClearRow();
      case "tentang":
        return settingsAboutHTML();
      default:
        return "";
    }
  }

  function settingsHTML(section) {
    if (settingsSectionMeta(section)) {
      return (
        '<div class="settings-detail" id="settingsRoot">' +
        '<section class="settings-group">' +
        settingsRowsFor(section) +
        "</section></div>"
      );
    }
    return settingsHubHTML();
  }

  function settingsHubHTML() {
    return (
      '<div class="settings-hub" id="settingsRoot">' +
      '<div class="search-box" role="search">' +
      icon("search") +
      '<input class="search-box__input" type="search" data-role="settings-search" autocomplete="off" spellcheck="false" placeholder="Cari pengaturan" aria-label="Cari pengaturan">' +
      "</div>" +
      settingsSuggestHTML() +
      '<div class="settings-search-results" id="settingsSearchResults" hidden></div>' +
      '<div class="settings-grid" id="settingsGrid">' +
      availableSettingsSections()
        .map(function (meta) {
        return (
          '<button class="settings-card" type="button" data-action="settings-open" data-section="' +
          meta.id +
          '" aria-label="Buka pengaturan ' +
          meta.title +
          '">' +
          '<span class="settings-card__icon" aria-hidden="true">' +
          icon(meta.icon) +
          "</span>" +
          '<span class="settings-card__body">' +
          '<span class="settings-card__name">' +
          meta.title +
          "</span>" +
          '<span class="settings-card__desc">' +
          meta.desc +
          "</span>" +
          '<span class="settings-card__summary">' +
          meta.summary() +
          "</span>" +
          "</span>" +
          '<span class="settings-card__chev" aria-hidden="true">' +
          icon("chevron-right") +
          "</span>" +
          "</button>"
        );
      }).join("") +
      "</div></div>"
    );
  }

  function suggestedSetting() {
    const timer = P.getSleepTimer ? P.getSleepTimer() : null;
    if (timer && timer.mode !== "off") {
      // Timer sedang aktif — arahkan pengguna ke kualitas lossless.
      return { icon: "speaker", label: "Aktifkan FLAC lossless", section: "audio", focus: "stream" };
    }
    return { icon: "clock", label: "Atur Timer tidur", section: "pemutaran", focus: "sleep" };
  }

  function settingsSuggestHTML() {
    const item = suggestedSetting();
    const meta = settingsSectionMeta(item.section);
    return (
      '<button class="settings-suggest" type="button" data-action="settings-open" data-section="' +
      item.section +
      '" data-focus="' +
      item.focus +
      '">' +
      '<span class="settings-suggest__icon" aria-hidden="true">' +
      icon(item.icon) +
      "</span>" +
      '<span class="settings-suggest__text">' +
      '<span class="settings-suggest__eyebrow">Disarankan</span>' +
      '<span class="settings-suggest__title">' +
      item.label +
      "</span>" +
      '<span class="settings-suggest__crumb">Pengaturan › ' +
      (meta ? meta.title : "") +
      "</span>" +
      "</span>" +
      '<span class="settings-suggest__chev" aria-hidden="true">' +
      icon("chevron-right") +
      "</span>" +
      "</button>"
    );
  }

  function settingsSearchItemHTML(item) {
    const meta = settingsSectionMeta(item.section);
    return (
      '<button class="settings-search-item" type="button" data-action="settings-open" data-section="' +
      item.section +
      '" data-focus="' +
      item.id +
      '">' +
      '<span class="settings-search-item__label">' +
      item.label +
      "</span>" +
      '<span class="settings-search-item__crumb">Pengaturan › ' +
      (meta ? meta.title : "") +
      "</span>" +
      "</button>"
    );
  }

  function updateSettingsSearch(root, rawQuery) {
    if (!root) return;
    const results = root.querySelector("#settingsSearchResults");
    const grid = root.querySelector("#settingsGrid");
    const suggest = root.querySelector(".settings-suggest");
    if (!results) return;
    const query = String(rawQuery || "").trim().toLowerCase();
    if (!query) {
      results.hidden = true;
      results.innerHTML = "";
      if (grid) grid.hidden = false;
      if (suggest) suggest.hidden = false;
      return;
    }
    const items = SETTINGS_INDEX.filter(function (item) {
      const meta = settingsSectionMeta(item.section);
      if (!meta) return false;
      return (item.label + " " + item.keywords + " " + meta.title).toLowerCase().includes(query);
    });
    results.hidden = false;
    if (grid) grid.hidden = true;
    if (suggest) suggest.hidden = true;
    results.innerHTML = items.length
      ? items.map(settingsSearchItemHTML).join("")
      : '<p class="settings-search-empty">Tidak ada pengaturan yang cocok.</p>';
  }

  function bindSettingsPage(root) {
    if (!root) return;
    const input = root.querySelector('[data-role="settings-search"]');
    if (input) {
      input.addEventListener("input", function () {
        updateSettingsSearch(root, input.value);
      });
    }
    // Slider kurva equalizer: terapkan langsung ke graf + simpan.
    $$(".eq-band__range", root).forEach(function (slider) {
      slider.addEventListener("input", function () {
        const index = Number(slider.dataset.band) || 0;
        const value = Number(slider.value) || 0;
        const label = slider.parentElement.querySelector(".eq-band__value");
        if (label) label.textContent = fmtDb(value);
        const gains = AM.AudioLab ? AM.AudioLab.eqGains() : [0, 0, 0, 0, 0];
        gains[index] = value;
        L.setSetting("eqGains", gains);
        if (AM.AudioLab) AM.AudioLab.setBand(index, value);
      });
    });
    if (root.querySelector('[data-setting="youtube-account"]')) {
      hydrateAccountSettings(root);
    }
  }

  /* ------------------------------------------------------------------------
     Profil kanan atas & Impor playlist eksternal / Akun YouTube
     ------------------------------------------------------------------------ */

  function renderTopbarProfile() {
    const btn = els.topbarProfile;
    if (!btn) return;
    const status = AM.Account ? AM.Account.getStatus() : { connected: false };
    btn.classList.toggle("is-connected", Boolean(status.connected));
    if (status.connected) {
      const name = String(status.accountName || "Akun YouTube").trim();
      btn.title = "Akun YouTube: " + name;
      btn.setAttribute("aria-label", "Profil akun YouTube: " + name);
      if (status.accountAvatar) {
        const img = document.createElement("img");
        img.className = "topbar__profile-img";
        img.src = status.accountAvatar;
        img.alt = "";
        img.referrerPolicy = "no-referrer";
        img.draggable = false;
        img.addEventListener("error", function () {
          const initial = name.charAt(0).toUpperCase() || "Y";
          btn.innerHTML = '<span class="topbar__profile-initial" aria-hidden="true">' + U.esc(initial) + "</span>";
        });
        btn.innerHTML = "";
        btn.appendChild(img);
        return;
      }
      const initial = name.charAt(0).toUpperCase() || "Y";
      btn.innerHTML = '<span class="topbar__profile-initial" aria-hidden="true">' + U.esc(initial) + "</span>";
      return;
    }
    btn.title = "Profil & Akun";
    btn.setAttribute("aria-label", "Profil & Akun");
    btn.innerHTML = icon("user");
  }

  function updateYouTubeHeaderButton() {
    if (!els.sidebarPickYouTube) return;
    const status = AM.Account ? AM.Account.getStatus() : { connected: false };
    els.sidebarPickYouTube.hidden = !status.connected;
  }

  async function openYouTubePlaylistPicker() {
    if (!AM.Account || !AM.Account.getStatus().connected) {
      toast("Hubungkan akun YouTube terlebih dahulu.", { icon: "info" });
      return;
    }

    const body = document.createElement("div");
    body.className = "yt-picker";
    body.innerHTML = '<div class="playlist-import__status">Memuat daftar playlist akun YouTube…</div>';

    const initialIds = new Set(AM.Account.getSelectedPlaylistIds() || []);
    let playlists = [];
    let saving = false;

    function syncInitialFromLibrary(list) {
      (list || []).forEach(function (item) {
        if (
          item &&
          item.id &&
          typeof AM.Account.findLocalPlaylistForYouTube === "function" &&
          AM.Account.findLocalPlaylistForYouTube(item.id)
        ) {
          initialIds.add(item.id);
        }
      });
    }

    const footer = document.createElement("div");
    footer.className = "inline-actions";
    const cancelBtn = UI.makeButton("Batal", {
      onClick: () => {
        if (!saving) modal.close();
      }
    });
    const saveBtn = UI.makeButton("Impor ke Playlist", {
      primary: true,
      icon: "check",
      disabled: true,
      onClick: async () => {
        if (saving) return;
        saving = true;
        saveBtn.disabled = true;
        cancelBtn.disabled = true;
        body.querySelectorAll("input, button").forEach((el) => {
          el.disabled = true;
        });
        let statusEl = body.querySelector('[data-role="sync-status"]');
        if (!statusEl) {
          statusEl = document.createElement("div");
          statusEl.className = "playlist-import__status";
          statusEl.setAttribute("data-role", "sync-status");
          body.appendChild(statusEl);
        }
        statusEl.textContent = "Menyinkronkan playlist pilihan ke daftar Playlist…";
        try {
          const summary = await AM.Account.applyPlaylistSelection(Array.from(initialIds), function (prog) {
            statusEl.textContent =
              "Mengimpor (" + prog.current + "/" + prog.total + "): " + prog.title + "…";
          });
          modal.close();
          if (summary.selected === 0) {
            toast("Playlist akun YouTube dihapus dari daftar Playlist.");
          } else {
            toast(
              summary.selected + " playlist YouTube siap di daftar Playlist.",
              { type: "success" }
            );
          }
        } catch (error) {
          saving = false;
          saveBtn.disabled = false;
          cancelBtn.disabled = false;
          body.querySelectorAll("input, button").forEach((el) => {
            el.disabled = false;
          });
          statusEl.classList.add("playlist-import__status--error");
          statusEl.textContent = (error && error.message) || "Gagal menyinkronkan playlist YouTube.";
        }
      }
    });
    footer.appendChild(cancelBtn);
    footer.appendChild(saveBtn);

    const modal = UI.openModal({
      eyebrow: "Akun YouTube",
      title: "Pilih playlist YouTube",
      sub: "Playlist yang dicentang langsung masuk ke daftar Playlist utama beserta lagunya.",
      body,
      footer
    });

    function renderList() {
      if (!playlists.length) {
        body.innerHTML = '<div class="playlist-import__status">Belum ada playlist di akun YouTube ini.</div>';
        saveBtn.disabled = true;
        return;
      }
      saveBtn.disabled = false;
      body.innerHTML =
        '<div class="yt-picker__bar">' +
        '<span class="yt-picker__count" data-role="count">' +
        initialIds.size +
        " dari " +
        playlists.length +
        " dipilih</span>" +
        '<div class="inline-actions">' +
        '<button class="btn btn--secondary btn--small" type="button" data-role="select-all">Pilih semua</button>' +
        '<button class="btn btn--secondary btn--small" type="button" data-role="clear-all">Kosongkan</button>' +
        "</div>" +
        "</div>" +
        '<div class="yt-picker__list">' +
        playlists
          .map(function (item) {
            const checked = initialIds.has(item.id);
            return (
              '<label class="yt-picker__item' +
              (checked ? " is-selected" : "") +
              '">' +
              '<input class="yt-picker__check" type="checkbox" value="' +
              U.esc(item.id) +
              '"' +
              (checked ? " checked" : "") +
              ">" +
              (item.cover
                ? '<img class="account-playlist-row__art" src="' + U.esc(item.cover) + '" alt="" loading="lazy">'
                : '<span class="account-playlist-row__art account-playlist-row__art--placeholder" aria-hidden="true">' +
                  icon(item.auto ? "heart-fill" : "playlist") +
                  "</span>") +
              '<div class="account-playlist-row__info">' +
              '<div class="account-playlist-row__title">' +
              U.esc(item.title || "Playlist YouTube") +
              "</div>" +
              '<div class="account-playlist-row__meta">' +
              (item.auto ? "Playlist otomatis · " : "") +
              Number(item.trackCount || 0) +
              " lagu</div>" +
              "</div>" +
              "</label>"
            );
          })
          .join("") +
        "</div>";

      const countEl = body.querySelector('[data-role="count"]');
      const updateCount = () => {
        if (countEl) countEl.textContent = initialIds.size + " dari " + playlists.length + " dipilih";
      };

      body.querySelectorAll(".yt-picker__check").forEach(function (input) {
        input.addEventListener("change", function () {
          const id = input.value;
          if (input.checked) initialIds.add(id);
          else initialIds.delete(id);
          const row = input.closest(".yt-picker__item");
          if (row) row.classList.toggle("is-selected", input.checked);
          updateCount();
        });
      });

      const selectAll = body.querySelector('[data-role="select-all"]');
      const clearAll = body.querySelector('[data-role="clear-all"]');
      if (selectAll) {
        selectAll.addEventListener("click", function () {
          playlists.forEach((item) => initialIds.add(item.id));
          renderList();
        });
      }
      if (clearAll) {
        clearAll.addEventListener("click", function () {
          initialIds.clear();
          renderList();
        });
      }
    }

    try {
      const cached = AM.Account.getCachedPlaylists();
      if (cached.length) {
        playlists = cached;
        syncInitialFromLibrary(playlists);
        renderList();
      }
      playlists = await AM.Account.syncPlaylists();
      syncInitialFromLibrary(playlists);
      if (!saving) renderList();
    } catch (error) {
      if (!playlists.length) {
        body.innerHTML =
          '<div class="playlist-import__status playlist-import__status--error">' +
          U.esc((error && error.message) || "Gagal memuat daftar playlist YouTube.") +
          "</div>";
      }
    }
  }

  async function syncYouTubePlaylistsInteractive() {
    if (!AM.Account || !AM.Account.getStatus().connected) return;
    try {
      const list = await AM.Account.syncPlaylists();
      toast(list.length + " playlist YouTube disinkronkan.", { type: "success" });
    } catch (error) {
      toast((error && error.message) || "Gagal menyinkronkan playlist YouTube.", { type: "error" });
    }
  }

  async function openYouTubeSidebarPlaylist(ytPlaylistId, triggerEl) {
    if (!AM.Account || !ytPlaylistId) return;
    if (triggerEl) triggerEl.disabled = true;
    try {
      const result = await AM.Account.openAccountPlaylist(ytPlaylistId);
      closeSidebar();
      if (result && result.playlist && result.playlist.id) {
        navigate("/playlist/" + encodeURIComponent(result.playlist.id));
        if (!result.fromCache && result.imported) {
          toast(result.imported + " lagu dimuat dari YouTube.", { type: "success" });
        }
      }
    } catch (error) {
      toast((error && error.message) || "Gagal membuka playlist YouTube.", { type: "error" });
    } finally {
      if (triggerEl) triggerEl.disabled = false;
    }
  }

  async function openProfileMenu(anchor) {
    if (!anchor) return;
    if (AM.Account && !AM.Account.getStatus().checked) {
      await AM.Account.checkAvailability();
    }
    const status = AM.Account ? AM.Account.getStatus() : { connected: false, configured: false };
    const items = [];
    if (status.connected) {
      items.push(
        {
          label: "Pilih playlist YouTube…",
          icon: "playlist",
          onSelect: () => openYouTubePlaylistPicker()
        },
        {
          label: "Sinkronkan playlist YouTube",
          icon: "repeat",
          onSelect: () => syncYouTubePlaylistsInteractive()
        },
        {
          label: "Impor playlist dari link…",
          icon: "download",
          onSelect: () => openImportPlaylistDialog()
        },
        {
          label: "Pengaturan akun",
          icon: "settings",
          onSelect: () => navigate("/settings/akun")
        },
        "divider",
        {
          label: "Putuskan akun YouTube",
          icon: "x",
          danger: true,
          onSelect: () => disconnectYouTubeAccount()
        }
      );
    } else {
      if (status.configured) {
        items.push({
          label: "Hubungkan akun YouTube",
          icon: "user",
          onSelect: () => openAccountConnectDialog()
        });
      }
      items.push(
        {
          label: "Impor playlist dari link…",
          icon: "download",
          onSelect: () => openImportPlaylistDialog()
        },
        {
          label: "Pengaturan akun",
          icon: "settings",
          onSelect: () => navigate("/settings/akun")
        }
      );
    }
    UI.contextMenu({ anchor, items });
  }

  function openImportPlaylistDialog(options) {
    const opts = options || {};
    if (!AM.Account) {
      toast("Fitur impor playlist belum siap.", { type: "error" });
      return;
    }
    const targetPlaylist = opts.playlistId ? L.getPlaylist(opts.playlistId) : null;
    const ytConnected = Boolean(AM.Account.getStatus && AM.Account.getStatus().connected);
    const body = document.createElement("form");
    body.className = "form-grid";
    body.innerHTML =
      '<div class="playlist-import__platforms" aria-label="Platform didukung">' +
      '<span class="playlist-import__chip">YouTube / YT Music</span>' +
      '<span class="playlist-import__chip">Spotify (Publik)</span>' +
      '<span class="playlist-import__chip">Apple Music (Publik)</span>' +
      (ytConnected && !targetPlaylist
        ? '<button class="btn btn--secondary btn--small" type="button" data-role="open-yt-picker" style="margin-left:auto">' +
          icon("user") +
          "<span>Pilih dari Akun YouTube</span></button>"
        : "") +
      "</div>" +
      '<label class="field">' +
      '<span class="field__label">Tautan atau ID playlist</span>' +
      '<input class="input" type="text" name="url" autocomplete="off" spellcheck="false" autofocus placeholder="https://open.spotify.com/playlist/... atau tautan YouTube / Apple Music" required>' +
      "</label>" +
      (targetPlaylist
        ? '<p class="playlist-import__hint">Lagu akan ditambahkan ke playlist <strong>' +
          U.esc(targetPlaylist.name) +
          "</strong>.</p>"
        : '<label class="field">' +
          '<span class="field__label">Nama playlist (opsional)</span>' +
          '<input class="input" type="text" name="name" autocomplete="off" maxlength="120" placeholder="Kosongkan untuk memakai judul asli playlist">' +
          "</label>") +
      '<p class="playlist-import__hint">Playlist publik YouTube mendukung hingga 200 lagu. Playlist publik Spotify dan Apple Music mendukung hingga 100 lagu dan dicocokkan otomatis ke YouTube Music.</p>' +
      '<div class="playlist-import__status" data-role="status" hidden></div>';

    const urlInput = body.querySelector('input[name="url"]');
    const nameInput = body.querySelector('input[name="name"]');
    const statusBox = body.querySelector('[data-role="status"]');
    const ytPickerBtn = body.querySelector('[data-role="open-yt-picker"]');
    if (ytPickerBtn) {
      ytPickerBtn.addEventListener("click", function () {
        modal.close();
        openYouTubePlaylistPicker();
      });
    }
    let controller = null;
    let busy = false;

    const footer = document.createElement("div");
    footer.className = "inline-actions";
    const cancelBtn = UI.makeButton("Batal", {
      onClick: () => modal.close()
    });
    const submitBtn = UI.makeButton("Impor playlist", {
      primary: true,
      icon: "download",
      onClick: () => submit()
    });
    footer.appendChild(cancelBtn);
    footer.appendChild(submitBtn);

    function setStatus(message, isError) {
      if (!message) {
        statusBox.hidden = true;
        statusBox.textContent = "";
        statusBox.classList.remove("playlist-import__status--error");
        return;
      }
      statusBox.hidden = false;
      statusBox.textContent = message;
      statusBox.classList.toggle("playlist-import__status--error", Boolean(isError));
    }

    async function submit() {
      if (busy) return;
      const rawUrl = String((urlInput && urlInput.value) || "").trim();
      if (!rawUrl) {
        setStatus("Tempel tautan playlist YouTube, Spotify, atau Apple Music terlebih dahulu.", true);
        if (urlInput) urlInput.focus();
        return;
      }
      busy = true;
      submitBtn.disabled = true;
      urlInput.disabled = true;
      if (nameInput) nameInput.disabled = true;
      setStatus("Mengambil daftar lagu dan mencocokkan ke YouTube…", false);
      controller = typeof AbortController === "function" ? new AbortController() : null;
      try {
        const payload = await AM.Account.fetchExternalPlaylist(rawUrl, {
          signal: controller ? controller.signal : undefined
        });
        const saved = await AM.Account.saveImportedPlaylist(payload, {
          playlistId: targetPlaylist ? targetPlaylist.id : "",
          name: nameInput ? nameInput.value.trim() : ""
        });
        modal.close();
        const origin = AM.Account.sourceLabel(payload.source);
        const detail =
          saved.failed > 0
            ? saved.imported + " dari " + saved.total + " lagu diimpor dari " + origin + " (" + saved.failed + " tidak ditemukan di YouTube)."
            : saved.imported + " lagu berhasil diimpor dari " + origin + ".";
        toast(detail, { type: "success" });
        if (saved.playlist && saved.playlist.id) {
          navigate("/playlist/" + encodeURIComponent(saved.playlist.id));
        }
      } catch (error) {
        if (error && error.name === "AbortError") return;
        setStatus(
          (error && error.message) || "Gagal mengimpor playlist. Periksa tautan lalu coba lagi.",
          true
        );
      } finally {
        busy = false;
        controller = null;
        submitBtn.disabled = false;
        urlInput.disabled = false;
        if (nameInput) nameInput.disabled = false;
      }
    }

    body.addEventListener("submit", function (event) {
      event.preventDefault();
      submit();
    });

    const modal = UI.openModal({
      eyebrow: "Impor playlist",
      title: targetPlaylist ? "Impor lagu dari tautan" : "Impor playlist dari platform lain",
      sub: "Tempel tautan playlist YouTube, Spotify, atau Apple Music.",
      body,
      footer,
      onClose: function () {
        if (controller) controller.abort();
      }
    });
  }

  function settingsAccountSectionHTML() {
    const status = AM.Account ? AM.Account.getStatus() : { checked: false, configured: false, connected: false };
    const importRow =
      '<div class="settings-row" data-setting="playlist-import">' +
      '<div class="settings-row__text">' +
      '<div class="settings-row__title">Impor playlist eksternal</div>' +
      '<div class="settings-row__sub">Impor playlist publik dari YouTube / YouTube Music, Spotify, atau Apple Music tanpa perlu login.</div>' +
      "</div>" +
      '<div class="settings-row__action">' +
      '<button class="btn btn--secondary btn--small" type="button" data-action="settings-import-playlist">' +
      icon("download") +
      "Impor tautan</button>" +
      "</div></div>";

    let accountSub = "Memeriksa ketersediaan integrasi akun YouTube…";
    let accountAction = "";
    if (status.connected) {
      accountSub =
        "Terhubung sebagai " +
        U.esc(status.accountName || "Akun YouTube") +
        " (izin baca-saja, token hanya disimpan di perangkat ini).";
      accountAction =
        '<button class="btn btn--secondary btn--small" type="button" data-action="account-refresh-playlists">Segarkan</button>' +
        '<button class="btn btn--secondary btn--small" type="button" data-action="account-disconnect">Putuskan</button>';
    } else if (status.checked && !status.configured) {
      accountSub =
        "Opsional. Integrasi akun YouTube belum diaktifkan di server ini (memerlukan YOUTUBE_OAUTH_CLIENT_ID & YOUTUBE_OAUTH_CLIENT_SECRET). Kamu tetap bisa mengimpor playlist publik lewat tautan di atas.";
      accountAction =
        '<button class="btn btn--secondary btn--small" type="button" disabled>Belum aktif</button>';
    } else {
      accountSub =
        "Hubungkan akun YouTube secara opsional (izin baca-saja) untuk melihat dan mengimpor playlist milik akunmu langsung di Vinyl.";
      accountAction =
        '<button class="btn btn--primary btn--small" type="button" data-action="account-connect">' +
        icon("user") +
        "Hubungkan</button>";
    }

    const accountRow =
      '<div class="settings-row" data-setting="youtube-account">' +
      '<div class="settings-row__text">' +
      '<div class="settings-row__title">Akun YouTube (Opsional)</div>' +
      '<div class="settings-row__sub" data-role="account-sub">' +
      accountSub +
      "</div>" +
      '<div class="account-playlists" id="accountPlaylistsRoot" hidden></div>' +
      "</div>" +
      '<div class="settings-row__action" data-role="account-actions">' +
      accountAction +
      "</div></div>";

    return importRow + accountRow;
  }

  async function hydrateAccountSettings(root) {
    if (!AM.Account || !root) return;
    const prev = AM.Account.getStatus();
    if (!prev.checked) {
      await AM.Account.checkAvailability();
      if (state.currentRoute && state.currentRoute.name === "settings" && state.currentRoute.params.section === "akun") {
        renderRoute({ preserveScroll: true });
        return;
      }
    }
    const status = AM.Account.getStatus();
    if (status.connected) {
      loadYouTubeAccountPlaylists(root);
    }
  }

  async function loadYouTubeAccountPlaylists(root) {
    if (!AM.Account) return;
    const host = (root || document).querySelector("#accountPlaylistsRoot");
    if (!host) return;
    host.hidden = false;
    host.innerHTML = '<div class="playlist-import__status">Memuat playlist akun YouTube…</div>';
    try {
      const data = await AM.Account.listPlaylists();
      const list = Array.isArray(data.playlists) ? data.playlists : [];
      if (!list.length) {
        host.innerHTML = '<div class="playlist-import__status">Belum ada playlist di akun YouTube ini.</div>';
        return;
      }
      host.innerHTML = list
        .map(function (item) {
          return (
            '<div class="account-playlist-row">' +
            (item.cover
              ? '<img class="account-playlist-row__art" src="' + U.esc(item.cover) + '" alt="" loading="lazy">'
              : '<span class="account-playlist-row__art account-playlist-row__art--placeholder" aria-hidden="true">' +
                icon(item.auto ? "heart-fill" : "playlist") +
                "</span>") +
            '<div class="account-playlist-row__info">' +
            '<div class="account-playlist-row__title">' +
            U.esc(item.title || "Playlist YouTube") +
            "</div>" +
            '<div class="account-playlist-row__meta">' +
            (item.auto ? "Playlist otomatis · " : "") +
            Number(item.trackCount || 0) +
            " lagu</div>" +
            "</div>" +
            '<button class="btn btn--secondary btn--small" type="button" data-action="account-import-playlist" data-id="' +
            U.esc(item.id) +
            '">Impor</button>' +
            "</div>"
          );
        })
        .join("");
    } catch (error) {
      host.innerHTML =
        '<div class="playlist-import__status playlist-import__status--error">' +
        U.esc((error && error.message) || "Gagal memuat playlist akun YouTube.") +
        "</div>";
      if (error && (error.status === 401 || error.expired)) {
        renderRoute({ preserveScroll: true });
      }
    }
  }

  function refreshYouTubeAccountPlaylists() {
    loadYouTubeAccountPlaylists(document.getElementById("settingsRoot"));
  }

  async function importYouTubeAccountPlaylist(playlistId, button) {
    if (!AM.Account || !playlistId) return;
    if (button) button.disabled = true;
    try {
      const payload = await AM.Account.fetchAccountPlaylist(playlistId);
      const saved = await AM.Account.saveImportedPlaylist(payload);
      toast(saved.imported + " lagu diimpor dari playlist akun YouTube.", { type: "success" });
      if (saved.playlist && saved.playlist.id) {
        navigate("/playlist/" + encodeURIComponent(saved.playlist.id));
      }
    } catch (error) {
      toast((error && error.message) || "Gagal mengimpor playlist dari akun YouTube.", { type: "error" });
    } finally {
      if (button) button.disabled = false;
    }
  }

  async function disconnectYouTubeAccount() {
    if (!AM.Account) return;
    const ok = await UI.confirm({
      title: "Putuskan akun YouTube?",
      message: "Token akun YouTube akan dihapus dari perangkat ini. Playlist yang sudah kamu impor tetap tersimpan.",
      confirmLabel: "Putuskan",
      danger: true,
      icon: "user"
    });
    if (!ok) return;
    AM.Account.disconnect();
    toast("Akun YouTube diputuskan.");
    renderRoute({ preserveScroll: true });
  }

  async function openAccountConnectDialog() {
    if (!AM.Account) return;
    const avail = await AM.Account.checkAvailability();
    if (!avail.configured) {
      toast("Integrasi akun YouTube belum dikonfigurasi di server.", { type: "error" });
      return;
    }

    // Alur utama 1-klik: langsung buka popup pilih akun Google tanpa ketik kode.
    if (avail.webConfigured && typeof AM.Account.connectPopup === "function") {
      try {
        const result = await AM.Account.connectPopup();
        toast(
          "Akun YouTube terhubung" + (result && result.accountName ? " (" + result.accountName + ")" : "") + ".",
          { type: "success" }
        );
        AM.Account.syncPlaylists()
          .then(() => {
            if (!AM.Account.hasPlaylistSelection()) openYouTubePlaylistPicker();
          })
          .catch(() => null);
        renderRoute({ preserveScroll: true });
      } catch (error) {
        if (error && error.message && !/dibatalkan|ditutup/i.test(error.message)) {
          toast(error.message, { type: "error" });
        }
      }
      return;
    }

    const body = document.createElement("div");
    body.className = "account-device";
    body.innerHTML = '<div class="playlist-import__status">Menyiapkan kode verifikasi Google…</div>';

    let stopped = false;
    let pollTimer = 0;

    const footer = document.createElement("div");
    footer.className = "inline-actions";
    footer.appendChild(UI.makeButton("Tutup", { onClick: () => modal.close() }));

    const modal = UI.openModal({
      eyebrow: "Akun YouTube (Opsional)",
      title: "Hubungkan akun YouTube",
      sub: "Izin baca-saja untuk melihat dan mengimpor playlist milik akunmu.",
      body,
      footer,
      onClose: function () {
        stopped = true;
        window.clearTimeout(pollTimer);
      }
    });

    try {
      const start = await AM.Account.startConnect();
      if (stopped) return;
      const safeUrl = /^https?:\/\//i.test(start.verificationUrl)
        ? start.verificationUrl
        : "https://www.google.com/device";
      body.innerHTML =
        '<p class="playlist-import__hint" style="margin-top:0">1. Buka halaman verifikasi Google, lalu masukkan kode di bawah:</p>' +
        '<div class="account-device__code">' +
        U.esc(start.userCode) +
        "</div>" +
        '<div class="account-device__actions">' +
        '<a class="btn btn--primary btn--small" href="' +
        U.esc(safeUrl) +
        '" target="_blank" rel="noopener noreferrer">' +
        icon("external") +
        "Buka google.com/device</a>" +
        '<button class="btn btn--secondary btn--small" type="button" data-role="copy-code">Salin kode</button>' +
        "</div>" +
        '<div class="playlist-import__status" data-role="poll-status">Menunggu persetujuan di halaman Google…</div>';

      const copyBtn = body.querySelector('[data-role="copy-code"]');
      const pollStatus = body.querySelector('[data-role="poll-status"]');
      if (copyBtn) {
        copyBtn.addEventListener("click", function () {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(start.userCode).then(
              () => toast("Kode disalin.", { type: "success" }),
              () => toast("Gagal menyalin kode.", { type: "error" })
            );
          }
        });
      }

      let intervalMs = Math.max(3, Number(start.interval) || 5) * 1000;
      const deadline = Date.now() + Math.max(60, Number(start.expiresIn) || 600) * 1000;

      async function pollOnce() {
        if (stopped) return;
        if (Date.now() >= deadline) {
          if (pollStatus) {
            pollStatus.textContent = "Kode verifikasi kedaluwarsa. Tutup lalu coba hubungkan lagi.";
            pollStatus.classList.add("playlist-import__status--error");
          }
          return;
        }
        try {
          const result = await AM.Account.pollConnect(start.deviceCode);
          if (stopped) return;
          if (result && result.status === "connected") {
            modal.close();
            toast(
              "Akun YouTube terhubung" + (result.accountName ? " (" + result.accountName + ")" : "") + ".",
              { type: "success" }
            );
            AM.Account.syncPlaylists()
              .then(() => {
                if (!AM.Account.hasPlaylistSelection()) openYouTubePlaylistPicker();
              })
              .catch(() => null);
            renderRoute({ preserveScroll: true });
            return;
          }
          if (result && result.status === "denied") {
            if (pollStatus) {
              pollStatus.textContent = "Akses ditolak di halaman Google.";
              pollStatus.classList.add("playlist-import__status--error");
            }
            return;
          }
          if (result && result.status === "expired") {
            if (pollStatus) {
              pollStatus.textContent = "Kode verifikasi kedaluwarsa. Coba lagi.";
              pollStatus.classList.add("playlist-import__status--error");
            }
            return;
          }
          if (result && result.slowDown) intervalMs += 5000;
          pollTimer = window.setTimeout(pollOnce, intervalMs);
        } catch (error) {
          if (stopped) return;
          if (pollStatus) {
            pollStatus.textContent = (error && error.message) || "Gagal memeriksa status koneksi.";
            pollStatus.classList.add("playlist-import__status--error");
          }
        }
      }

      pollTimer = window.setTimeout(pollOnce, intervalMs);
    } catch (error) {
      if (stopped) return;
      body.innerHTML =
        '<div class="playlist-import__status playlist-import__status--error">' +
        U.esc((error && error.message) || "Tidak dapat memulai koneksi akun YouTube.") +
        "</div>";
    }
  }

  function openSettingsSection(actionEl) {
    const section = actionEl.dataset.section || "";
    state.settingsFocusTarget = actionEl.dataset.focus || "";
    navigate("/settings" + (section ? "/" + section : ""));
  }

  // Scroll ke pengaturan tujuan dan sorot sebentar. Dijeda agar tidak
  // tertimpa scrollTop = 0 di akhir renderRoute.
  function applySettingsFocusTarget() {
    const id = state.settingsFocusTarget;
    if (!id) return;
    state.settingsFocusTarget = "";
    const root = document.getElementById("settingsRoot");
    if (!root) return;
    const row = root.querySelector('[data-setting="' + cssEscape(id) + '"]');
    if (!row) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.setTimeout(function () {
      row.scrollIntoView({ block: "center", behavior: reduced ? "auto" : "smooth" });
      row.classList.add("is-highlight");
      window.setTimeout(function () {
        row.classList.remove("is-highlight");
      }, 1900);
    }, 60);
  }

  function storageSummaryText() {
    const count = L.state.tracks.length;
    const size = L.totalSize();
    if (!count) return "Belum ada data musik tersimpan.";
    return (
      count +
      " lagu · " +
      U.fmtBytes(size) +
      (L.state.storage === "indexeddb" ? " tersimpan di browser." : " (hanya di memori tab ini).")
    );
  }

  function settingsRoot() {
    return document.getElementById("settingsRoot");
  }

  function syncSettingsControls() {
    const root = settingsRoot();
    if (!root) return;
    const theme = document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark";
    $$('[data-action="set-theme"]', root).forEach((button) => {
      button.classList.toggle("is-active", button.dataset.theme === theme);
    });
    $$('[data-action="set-language"]', root).forEach((button) => {
      const lang = AM.I18n && typeof AM.I18n.language === "function" ? AM.I18n.language() : "en";
      button.classList.toggle("is-active", (button.dataset.value || "en") === lang);
    });
    $$('[data-action="set-shuffle"]', root).forEach((button) => {
      button.classList.toggle("is-active", (button.dataset.value === "true") === !!P.state.shuffle);
    });
    $$('[data-action="set-repeat"]', root).forEach((button) => {
      button.classList.toggle("is-active", (button.dataset.value || "off") === P.state.repeat);
    });
    const storedStream = L.getSetting("streamQuality", "high");
    const streamQuality = STREAM_FORMATS.some((item) => item.id === storedStream) ? storedStream : "high";
    $$('[data-action="set-stream-quality"]', root).forEach((button) => {
      button.classList.toggle("is-active", (button.dataset.value || "high") === streamQuality);
    });
    const downloadQuality = L.getSetting("downloadQuality", "best");
    $$('[data-action="set-download-quality"]', root).forEach((button) => {
      button.classList.toggle("is-active", (button.dataset.value || "best") === downloadQuality);
    });
    const statsForNerds = !!L.getSetting("statsForNerds", false);
    $$('[data-action="set-stats"]', root).forEach((button) => {
      button.classList.toggle("is-active", (button.dataset.value === "true") === statsForNerds);
    });
    // Audio Lab: transisi, equalizer, efek, kecepatan.
    const crossfade = Number(L.getSetting("crossfadeSeconds", 0)) || 0;
    $$('[data-action="set-crossfade"]', root).forEach((button) => {
      button.classList.toggle("is-active", Number(button.dataset.value) === crossfade);
    });
    const eqEnabled = !!L.getSetting("eqEnabled", false);
    $$('[data-action="set-eq"]', root).forEach((button) => {
      button.classList.toggle("is-active", (button.dataset.value === "true") === eqEnabled);
    });
    const eqPreset = String(L.getSetting("eqPreset", "datar"));
    $$('[data-action="set-eq-preset"]', root).forEach((button) => {
      button.classList.toggle("is-active", (button.dataset.value || "datar") === eqPreset);
      button.disabled = !eqEnabled;
    });
    // Posisi fader kurva ikut preset terbaru (misal setelah klik preset).
    const gains = AM.AudioLab ? AM.AudioLab.eqGains() : [];
    $$(".eq-band__range", root).forEach((input) => {
      const index = Number(input.dataset.band) || 0;
      const value = gains[index] || 0;
      input.value = value;
      const label = input.parentElement.querySelector(".eq-band__value");
      if (label) label.textContent = fmtDb(value);
      input.disabled = !eqEnabled;
    });
    $$('[data-action="set-mono"]', root).forEach((button) => {
      button.classList.toggle("is-active", (button.dataset.value === "true") === !!L.getSetting("monoAudio", false));
    });
    $$('[data-action="set-comp"]', root).forEach((button) => {
      button.classList.toggle("is-active", (button.dataset.value === "true") === !!L.getSetting("compressor", false));
    });
    const speed = Number(L.getSetting("playbackSpeed", 1)) || 1;
    $$('[data-action="set-speed"]', root).forEach((button) => {
      button.classList.toggle("is-active", Number(button.dataset.value) === speed);
    });
    const pitch = L.getSetting("preservePitch", true) !== false;
    $$('[data-action="set-pitch"]', root).forEach((button) => {
      button.classList.toggle("is-active", (button.dataset.value === "true") === pitch);
    });
    const discordOn = !!L.getSetting("discordPresence", true);
    $$('[data-action="set-discord-presence"]', root).forEach(function (button) {
      button.classList.toggle("is-active", (button.dataset.value === "true") === discordOn);
    });
    const discordStatus = document.getElementById("settingsDiscordStatus");
    if (discordStatus) discordStatus.textContent = discordStatusLine();
    const statusEl = document.getElementById("audioLabStatus");
    if (statusEl && AM.AudioLab) statusEl.textContent = AM.AudioLab.statusText();
  }

  function qualityLabel(id) {
    const quality =
      STREAM_FORMATS.find((item) => item.id === id) ||
      DOWNLOAD_QUALITIES.find((item) => item.id === id);
    return quality ? quality.label + " (" + T(quality.hint) + ")" : "Tinggi (audio sumber)";
  }

  async function applyStreamQuality(value) {
    const quality = STREAM_FORMATS.some((item) => item.id === value) ? value : "high";
    const previous = L.getSetting("streamQuality", "high");
    if (previous === quality) {
      syncSettingsControls();
      return;
    }
    await L.setSetting("streamQuality", quality);
    if (AM.Youtube && typeof AM.Youtube.clearAudioCache === "function") {
      AM.Youtube.clearAudioCache();
    }
    if (AM.Lossless && typeof AM.Lossless.clearCache === "function") {
      AM.Lossless.clearCache();
      if (quality === "flac" && typeof AM.Lossless.warm === "function") {
        AM.Lossless.warm(true);
      }
    }
    syncSettingsControls();

    const track = P.currentTrack();
    if (track) track.losslessUnavailable = false;
    if (track && track.provider === "youtube" && P.state.isPlaying) {
      const position = P.state.currentTime || 0;
      try {
        await P.loadCurrent(true);
        if (position > 1) P.seekTo(position);
      } catch (error) {
        console.warn("[app] gagal memuat ulang kualitas audio:", error);
      }
      toast("Kualitas streaming: " + qualityLabel(quality) + ". Lagu dimuat ulang.", {
        type: "success"
      });
      return;
    }
    toast("Kualitas streaming: " + qualityLabel(quality) + ". Berlaku untuk lagu berikutnya.");
  }

  async function applyDownloadQuality(value) {
    const quality = DOWNLOAD_QUALITIES.some((item) => item.id === value) ? value : "best";
    await L.setSetting("downloadQuality", quality);
    syncSettingsControls();
    toast("Kualitas unduhan: " + qualityLabel(quality) + ".");
  }

  function closeSettingsForAction(callback) {
    if (typeof callback === "function") callback();
  }

  async function fillStorageEstimate(root) {
    const container = root && root.el ? root.el : root;
    if (!container || typeof container.querySelector !== "function") return;
    const text = container.querySelector("#settingsStorageText");
    const bar = container.querySelector("#settingsStorageBar");
    if (!text) return;
    try {
      if (navigator.storage && typeof navigator.storage.estimate === "function") {
        const estimate = await navigator.storage.estimate();
        const usage = Number(estimate.usage) || 0;
        const quota = Number(estimate.quota) || 0;
        if (quota > 0) {
          text.textContent =
            L.state.tracks.length +
            " lagu · " +
            U.fmtBytes(L.totalSize()) +
            " data musik · " +
            U.fmtBytes(usage) +
            " dari " +
            U.fmtBytes(quota) +
            " kuota browser.";
          if (bar) bar.style.width = U.clamp((usage / quota) * 100, 0.5, 100).toFixed(2) + "%";
        }
      }
    } catch (error) {
      /* Perkiraan penyimpanan tidak wajib. */
    }
  }

  async function showShortcuts() {
    const body = document.createElement("div");
    body.innerHTML =
      '<div class="settings">' +
      '<section class="settings-group">' +
      '<div class="settings-row"><div class="settings-row__text"><div class="settings-row__title">Putar / jeda</div></div><div class="settings-row__action"><kbd class="settings-kbd">Space</kbd></div></div>' +
      '<div class="settings-row"><div class="settings-row__text"><div class="settings-row__title">Geser 5 detik</div></div><div class="settings-row__action"><kbd class="settings-kbd">← / →</kbd></div></div>' +
      '<div class="settings-row"><div class="settings-row__text"><div class="settings-row__title">Lagu sebelumnya / berikutnya</div></div><div class="settings-row__action"><kbd class="settings-kbd">Klik tombol</kbd></div></div>' +
      '<div class="settings-row"><div class="settings-row__text"><div class="settings-row__title">Cari</div></div><div class="settings-row__action"><kbd class="settings-kbd">⌘K / Ctrl K</kbd></div></div>' +
      '<div class="settings-row"><div class="settings-row__text"><div class="settings-row__title">Bisukan</div></div><div class="settings-row__action"><kbd class="settings-kbd">M</kbd></div></div>' +
      '<div class="settings-row"><div class="settings-row__text"><div class="settings-row__title">Acak</div></div><div class="settings-row__action"><kbd class="settings-kbd">S</kbd></div></div>' +
      '<div class="settings-row"><div class="settings-row__text"><div class="settings-row__title">Ulangi</div></div><div class="settings-row__action"><kbd class="settings-kbd">R</kbd></div></div>' +
      '<div class="settings-row"><div class="settings-row__text"><div class="settings-row__title">Suka lagu saat ini</div></div><div class="settings-row__action"><kbd class="settings-kbd">L</kbd></div></div>' +
      '<div class="settings-row"><div class="settings-row__text"><div class="settings-row__title">Antrean</div></div><div class="settings-row__action"><kbd class="settings-kbd">Q</kbd></div></div>' +
      "</section></div>";
    const modal = UI.openModal({
      title: "Pintasan keyboard",
      eyebrow: "Bantuan",
      width: "narrow",
      body,
      footer: UI.makeButton("Tutup", { primary: true, onClick: () => modal.close() })
    });
  }

  function downloadJSON(data, fileName) {
    const blob = new Blob([JSON.stringify(data, null, 2)], {
      type: "application/json"
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    link.rel = "noopener";
    link.style.display = "none";
    document.body.appendChild(link);
    try {
      link.click();
    } finally {
      window.setTimeout(() => link.remove(), 0);
    }
    window.setTimeout(() => URL.revokeObjectURL(url), 60 * 1000);
  }

  function exportBackup() {
    const library = L.exportData();
    const online =
      O && typeof O.exportData === "function"
        ? O.exportData()
        : { likes: [], plays: [] };
    const activity =
      AM.Activity && typeof AM.Activity.exportData === "function"
        ? AM.Activity.exportData()
        : null;
    const wrapped =
      AM.Wrapped && typeof AM.Wrapped.exportData === "function"
        ? AM.Wrapped.exportData()
        : null;
    const backup = {
      format: "vinyl-backup",
      version: 1,
      exportedAt: new Date().toISOString(),
      library,
      online,
      activity,
      wrapped
    };
    const stamp = new Date().toISOString().slice(0, 10);
    downloadJSON(backup, "vinyl-backup-" + stamp + ".json");
    toast(
      "Cadangan JSON diunduh: " +
        library.tracks.length +
        " lagu · " +
        library.playlists.length +
        " playlist · " +
        online.likes.length +
        " lagu suka.",
      { type: "success" }
    );
  }

  function pickBackupFile() {
    const input = els.backupInput;
    if (!input) {
      // Fallback bila elemen statis tidak ada (mis. HTML lama di cache).
      const fallback = document.createElement("input");
      fallback.type = "file";
      fallback.accept = "application/json,.json";
      fallback.style.display = "none";
      document.body.appendChild(fallback);
      fallback.addEventListener(
        "change",
        () => {
          const file = fallback.files && fallback.files[0];
          window.setTimeout(() => fallback.remove(), 0);
          if (file) readBackupFile(file);
        },
        { once: true }
      );
      fallback.click();
      return;
    }
    // Reset nilai agar memilih berkas yang sama dua kali tetap memicu change.
    input.value = "";
    input.click();
  }

  function handleBackupInputChange() {
    if (!els.backupInput) return;
    const file = els.backupInput.files && els.backupInput.files[0];
    els.backupInput.value = "";
    if (file) readBackupFile(file);
  }

  function validateBackup(data) {
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      return "File ini bukan cadangan Vinyl.";
    }
    if (data.format !== "vinyl-backup") return "File ini bukan cadangan Vinyl.";
    if (data.version !== 1) return "Versi cadangan ini belum didukung.";
    const library = data.library;
    if (!library || typeof library !== "object" || !Array.isArray(library.tracks)) {
      return "Isi cadangan tidak lengkap.";
    }
    return "";
  }

  function chooseBackupMode(counts) {
    return new Promise((resolve) => {
      let mode = null;
      const body = document.createElement("div");
      body.innerHTML =
        "<p>Cadangan ini berisi:</p>" +
        "<ul>" +
        "<li><strong>" + counts.tracks + " lagu</strong></li>" +
        "<li><strong>" + counts.playlists + " playlist</strong></li>" +
        "<li><strong>" + counts.history + " entri riwayat</strong></li>" +
        "<li><strong>" + counts.likes + " lagu suka</strong></li>" +
        "<li><strong>" + counts.plays + " statistik putar</strong></li>" +
        "</ul>" +
        "<p>Gabungkan menambahkan data baru tanpa menghapus koleksi saat ini. Ganti data menghapus koleksi, playlist, dan riwayat yang ada lebih dulu.</p>" +
        '<p class="settings-row__sub">Lagu lokal di cadangan tidak membawa file audio. Setelah dipulihkan, impor ulang file musiknya agar bisa diputar.</p>';

      const footer = document.createElement("div");
      footer.className = "inline-actions";
      footer.appendChild(
        UI.makeButton("Batal", {
          onClick: () => modal.close()
        })
      );
      footer.appendChild(
        UI.makeButton("Gabungkan", {
          onClick: () => {
            mode = "merge";
            modal.close();
          }
        })
      );
      footer.appendChild(
        UI.makeButton("Ganti data", {
          danger: true,
          onClick: () => {
            mode = "replace";
            modal.close();
          }
        })
      );

      const modal = UI.openModal({
        title: "Pulihkan cadangan",
        eyebrow: "Data",
        sub: "Pilih cara memulihkan file cadangan.",
        body,
        footer,
        width: "narrow",
        onClose: () => resolve(mode)
      });
    });
  }

  function applyImportedSettings() {
    if (AM.I18n && typeof AM.I18n.hydrate === "function") {
      AM.I18n.hydrate(L.getSetting("language", null));
    }
    applyTheme(L.getSetting("theme", "dark"), false);
    P.setVolume(Number(L.getSetting("volume", 0.8)), { persist: false });
    P.setMuted(!!L.getSetting("muted", false));
    P.setPlaybackSpeed(L.getSetting("playbackSpeed", 1));
    P.setPreservePitch(L.getSetting("preservePitch", true) !== false);
    P.setShuffle(!!L.getSetting("shuffle", false));
    P.setRepeat(L.getSetting("repeat", "off"));
  }

  async function restoreBackup(data, mode) {
    const replace = mode === "replace";
    state.suppressRefresh = true;
    try {
      if (replace) P.clearQueue();
      const librarySummary = await L.importData(data.library, { mode });
      const onlineSummary =
        O && typeof O.importData === "function"
          ? O.importData(data.online, { mode })
          : { likes: 0, plays: 0 };
      if (AM.Activity && typeof AM.Activity.importData === "function") {
        AM.Activity.importData(data.activity, { mode });
      }
      if (AM.Wrapped && typeof AM.Wrapped.importData === "function") {
        AM.Wrapped.importData(data.wrapped, { mode });
      }
      if (replace) applyImportedSettings();
      updateStorageInfo();
      renderSidebarPlaylists();
      refreshView({ keepScroll: true });
      toast(
        (replace ? "Cadangan dipulihkan: " : "Cadangan digabungkan: ") +
          librarySummary.addedTracks +
          " lagu baru · " +
          librarySummary.mergedTracks +
          " lagu diperbarui · " +
          librarySummary.addedPlaylists +
          " playlist baru · " +
          onlineSummary.likes +
          " lagu suka · " +
          onlineSummary.plays +
          " statistik putar.",
        { type: "success", duration: 6500 }
      );
      if (librarySummary.missingTracks) {
        toast(
          librarySummary.missingTracks +
            " lagu lokal belum punya file audio. Impor ulang file musiknya untuk memutar.",
          { icon: "info", duration: 9000 }
        );
      }
    } catch (error) {
      console.error("[app] gagal memulihkan cadangan:", error);
      toast("Gagal memulihkan cadangan.", { type: "error", duration: 8000 });
    } finally {
      state.suppressRefresh = false;
    }
  }

  async function readBackupFile(file) {
    if (file.size > 25 * 1024 * 1024) {
      toast("Berkas cadangan terlalu besar (maksimal 25 MB).", { type: "error" });
      return;
    }
    let data;
    try {
      data = JSON.parse(await file.text());
    } catch (error) {
      toast("File cadangan tidak bisa dibaca.", { type: "error" });
      return;
    }
    const invalid = validateBackup(data);
    if (invalid) {
      toast(invalid, { type: "error" });
      return;
    }
    const counts = {
      tracks: data.library.tracks.length,
      playlists: Array.isArray(data.library.playlists) ? data.library.playlists.length : 0,
      history: Array.isArray(data.library.history) ? data.library.history.length : 0,
      likes:
        data.online && Array.isArray(data.online.likes) ? data.online.likes.length : 0,
      plays:
        data.online && Array.isArray(data.online.plays) ? data.online.plays.length : 0
    };
    const mode = await chooseBackupMode(counts);
    if (!mode) return;
    if (mode === "replace") {
      const ok = await UI.confirm({
        title: "Ganti semua data?",
        message:
          "Koleksi, playlist, riwayat, dan statistik saat ini akan diganti dengan isi cadangan. File audio asli di perangkatmu tidak terhapus, tetapi lagu perlu diimpor ulang untuk diputar.",
        confirmLabel: "Ganti data",
        danger: true,
        icon: "alert"
      });
      if (!ok) return;
    }
    await restoreBackup(data, mode);
  }

  async function clearLibraryInteractive() {
    const ok = await UI.confirm({
      title: "Hapus semua data?",
      message:
        "Seluruh lagu, sampul, playlist, dan riwayat di aplikasi ini akan dihapus. File asli di perangkatmu tetap aman. Tindakan ini tidak bisa dibatalkan.",
      confirmLabel: "Hapus semua",
      danger: true,
      icon: "trash"
    });
    if (!ok) return;
    state.suppressRefresh = true;
    try {
      P.clearQueue();
      await L.clearLibrary();
      if (AM.Activity && typeof AM.Activity.clear === "function") AM.Activity.clear();
      if (AM.Wrapped && typeof AM.Wrapped.clear === "function") AM.Wrapped.clear();
    } catch (error) {
      console.error("[app] gagal menghapus data:", error);
      toast("Gagal menghapus semua data.", { type: "error" });
    } finally {
      state.suppressRefresh = false;
    }
    updateStorageInfo();
    renderSidebarPlaylists();
    navigate("/home", { replace: true });
    toast("Semua data perpustakaan dihapus.", { type: "success" });
  }

  /* ------------------------------------------------------------------------
     Event perpustakaan
     ------------------------------------------------------------------------ */

  function bindLibraryEvents() {
    // Penyimpanan penuh: beri tahu sekali agar pengguna tidak merasa data
    // (lagu/playlist/pengaturan) hilang diam-diam setelah memuat ulang.
    let storageFullNotified = false;
    L.on("storagefull", () => {
      if (storageFullNotified) return;
      storageFullNotified = true;
      toast(
        "Penyimpanan browser hampir penuh. Perubahan terbaru mungkin tidak tersimpan. Cadangkan data lalu kosongkan sebagian ruang, misalnya dengan menghapus lagu yang tidak dipakai.",
        { icon: "alert", duration: 14000 }
      );
    });

    L.on("change", (detail) => {
      const reason = detail && detail.reason;
      updateStorageInfo();

      if (state.suppressRefresh) return;

      if (reason === "favorite") {
        if (detail.trackId) updateLikeUI(detail.trackId);
        if (state.currentRoute && state.currentRoute.name === "favorites") {
          refreshView({ keepScroll: true });
        }
        return;
      }

      if (reason === "import" || reason === "remove" || reason === "durations" || reason === "update") {
        refreshView({ keepScroll: true });
        return;
      }

      if (reason === "clear") {
        renderSidebarPlaylists();
        navigate("/home", { replace: true });
        return;
      }

      if (reason === "playlist" || reason === "playlist-tracks" || reason === "playlist-order") {
        renderSidebarPlaylists();
        if (
          state.currentRoute &&
          state.currentRoute.name === "playlist" &&
          state.currentRoute.params.key === detail.playlistId
        ) {
          refreshView({ keepScroll: true });
        }
        return;
      }

      if (reason === "playlist-delete") {
        renderSidebarPlaylists();
        if (
          state.currentRoute &&
          state.currentRoute.name === "playlist" &&
          state.currentRoute.params.key === detail.playlistId
        ) {
          navigate("/home", { replace: true });
        }
      }
    });

    L.on("historychange", () => {
      if (state.suppressRefresh) return;
      if (state.currentRoute && state.currentRoute.name === "recent") {
        refreshView({ keepScroll: true });
      }
    });

    L.on("playlistschange", () => {
      renderSidebarPlaylists();
    });

    L.on("trackupdate", (detail) => {
      const track = detail && detail.track;
      if (!track) return;
      updateLikeUI(track.id);
      $$('.track-row[data-track-id="' + cssEscape(track.id) + '"] .track-row__time').forEach((node) => {
        node.textContent = track.duration ? U.fmtTime(track.duration) : "--:--";
      });
      if (P.state.currentId === track.id) {
        syncPlayerBar(P.getState());
        if (state.nowPlayingOpen) syncNowPlaying(P.getState());
      }
    });

    L.on("tracksremoved", () => {
      if (state.suppressRefresh) return;
      refreshView({ keepScroll: true });
    });
  }

  function cssEscape(value) {
    if (window.CSS && typeof window.CSS.escape === "function") return window.CSS.escape(String(value));
    return String(value).replace(/["\\]/g, "\\$&");
  }

  // Hub Pengaturan: render(section) untuk halaman detail/hub dan meta(id)
  // untuk mencari judul + deskripsi kategori.
  AM.SettingsPage = {
    render: settingsHTML,
    meta: settingsSectionMeta
  };

  // Hubungkan event perpustakaan setelah modul dimuat.
  bindLibraryEvents();

  /* ------------------------------------------------------------------------
     Jalankan
     ------------------------------------------------------------------------ */

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot, { once: true });
  } else {
    boot();
  }
})(window.AM = window.AM || {});
