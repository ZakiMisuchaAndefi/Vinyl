// SPDX-License-Identifier: GPL-3.0-or-later
/* ==========================================================================
   electron/main.js — entry aplikasi desktop Vinyl.

   Alur kerjanya:
   1. Nyalakan server lokal (electron/server.js) di port tetap 41730.
   2. Buka jendela Chromium yang menampilkan http://127.0.0.1:41730/.

   Port sengaja tetap supaya origin tidak berubah antar-jalankan aplikasi;
   localStorage, IndexedDB (pengaturan, riwayat, unduhan) tetap awet.
   ========================================================================== */

"use strict";

const path = require("path");
const { app, BrowserWindow, Menu, shell, dialog, session, ipcMain, nativeTheme } = require("electron");
const { autoUpdater } = require("electron-updater");
const { startServer } = require("./server");
const diagnostics = require("./diagnostics");
const { createDiscordPresence } = require("./discord-presence");

const PORT = 41730;
const APP_URL = "http://127.0.0.1:" + PORT + "/";
const APP_ORIGIN = "http://127.0.0.1:" + PORT;
// Sama dengan appId di package.json: menyatukan ikon taskbar dan pintasan.
const APP_ID = "id.vinyl.desktop";
// Application ID aplikasi Vinyl di Discord Developer Portal. Dipakai sebagai
// cadangan bila halaman tidak mengirim ID (mis. renderer lama dari cache).
const DISCORD_CLIENT_ID = "1582732290868379781";
// Beberapa perilaku memang harus berbeda di macOS (menu, tutup jendela).
const isMac = process.platform === "darwin";
const TITLEBAR_HEIGHT = 32;
const TITLEBAR_THEMES = {
  dark: {
    backgroundColor: "#000000",
    overlay: { color: "#000000", symbolColor: "#f4ebf0", height: TITLEBAR_HEIGHT }
  },
  light: {
    backgroundColor: "#fff7fa",
    overlay: { color: "#fff7fa", symbolColor: "#20191c", height: TITLEBAR_HEIGHT }
  }
};

app.setAppUserModelId(APP_ID);

let mainWindow = null;
let localServer = null;
let presence = null;
let quitting = false;
let updateReady = false;
let currentTheme = "dark";

function applyWindowTheme(theme) {
  const mode = theme === "light" ? "light" : "dark";
  currentTheme = mode;
  nativeTheme.themeSource = mode;
  const spec = TITLEBAR_THEMES[mode];
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.setBackgroundColor(spec.backgroundColor);
  if (!isMac && typeof mainWindow.setTitleBarOverlay === "function") {
    try {
      mainWindow.setTitleBarOverlay(spec.overlay);
    } catch (error) {
      /* platform tidak mendukung setTitleBarOverlay */
    }
  }
}

// Versi dibaca preload secara sinkron saat halaman mulai dimuat.
ipcMain.on("vinyl:info", function (event) {
  event.returnValue = { version: app.getVersion(), platform: process.platform };
});

ipcMain.on("vinyl:set-theme", function (event, theme) {
  applyWindowTheme(theme);
});

// Hanya satu jendela aplikasi. Membuka EXE lagi akan memfokuskan jendela lama.
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", function () {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });
}

/* --------------------------------------------------------------------------
   Menu

   Windows memakai menu bawaan yang disembunyikan (Alt masih bisa membukanya).
   macOS selalu menampilkan menu bar aplikasi, jadi menu dibuat minimal namun
   lengkap agar pintasan penting seperti Salin/Tempel dan Keluar tetap ada.
   -------------------------------------------------------------------------- */

function installMenu() {
  if (!isMac) {
    Menu.setApplicationMenu(null);
    return;
  }

  const template = [
    {
      label: "Vinyl",
      submenu: [
        { role: "about", label: "Tentang Vinyl" },
        { type: "separator" },
        { role: "hide", label: "Sembunyikan Vinyl" },
        { role: "hideOthers", label: "Sembunyikan Lainnya" },
        { role: "unhide", label: "Tampilkan Semua" },
        { type: "separator" },
        { role: "quit", label: "Keluar dari Vinyl" }
      ]
    },
    {
      label: "Edit",
      submenu: [
        { role: "undo", label: "Batalkan" },
        { role: "redo", label: "Ulangi" },
        { type: "separator" },
        { role: "cut", label: "Potong" },
        { role: "copy", label: "Salin" },
        { role: "paste", label: "Tempel" },
        { role: "selectAll", label: "Pilih Semua" }
      ]
    },
    {
      label: "Tampilan",
      submenu: [
        { role: "reload", label: "Muat Ulang" },
        { type: "separator" },
        { role: "resetZoom", label: "Ukuran Asli" },
        { role: "zoomIn", label: "Perbesar" },
        { role: "zoomOut", label: "Perkecil" },
        { type: "separator" },
        { role: "togglefullscreen", label: "Layar Penuh" }
      ]
    },
    {
      label: "Jendela",
      submenu: [
        { role: "minimize", label: "Perkecil" },
        { role: "zoom", label: "Perbesar" },
        { type: "separator" },
        { role: "front", label: "Bawa Semua ke Depan" }
      ]
    }
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/* --------------------------------------------------------------------------
   Jendela
   -------------------------------------------------------------------------- */

function createWindow() {
  const themeSpec = TITLEBAR_THEMES[currentTheme] || TITLEBAR_THEMES.dark;
  nativeTheme.themeSource = currentTheme;

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 850,
    minWidth: 960,
    minHeight: 640,
    title: "Vinyl",
    backgroundColor: themeSpec.backgroundColor,
    titleBarStyle: isMac ? "hiddenInset" : "hidden",
    titleBarOverlay: isMac ? undefined : themeSpec.overlay,
    trafficLightPosition: isMac ? { x: 12, y: 10 } : undefined,
    show: false,
    autoHideMenuBar: true,
    // Ikon jendela hanya dipakai Windows/Linux; macOS memakai ikon bundel.
    icon: isMac ? undefined : path.join(__dirname, "..", "build", "icon.ico"),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      backgroundThrottling: false
    }
  });

  installMenu();

  function notifyFullscreen(active) {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.webContents.send("vinyl:fullscreen-change", !!active);
  }

  mainWindow.on("enter-full-screen", function () {
    notifyFullscreen(true);
  });
  mainWindow.on("leave-full-screen", function () {
    notifyFullscreen(false);
  });
  mainWindow.on("enter-html-full-screen", function () {
    notifyFullscreen(true);
  });
  mainWindow.on("leave-html-full-screen", function () {
    notifyFullscreen(false);
  });

  mainWindow.once("ready-to-show", function () {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.show();
  });

  mainWindow.on("closed", function () {
    mainWindow = null;
  });

  // Tautan ke luar aplikasi (mis. sumber lagu) dibuka di browser default.
  mainWindow.webContents.setWindowOpenHandler(function (details) {
    openExternal(details.url);
    return { action: "deny" };
  });

  // Navigasi di dalam jendela hanya boleh ke origin server lokal.
  mainWindow.webContents.on("will-navigate", function (event, url) {
    if (url.startsWith(APP_ORIGIN + "/") || url === APP_ORIGIN) return;
    event.preventDefault();
    openExternal(url);
  });

  // File yang diunduh lewat API tetap memakai dialog normal Windows.
  mainWindow.webContents.session.on("will-download", function (event, item) {
    item.once("done", function (doneEvent, state) {
      if (state !== "completed") return;
      // Beri tahu pengguna tanpa mengganggu pemutaran.
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.flashFrame(true);
      }
    });
  });

  mainWindow.loadURL(APP_URL);

  mainWindow.webContents.on("did-fail-load", function (event, code, description, url) {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (code === -3) return; // navigasi dibatalkan, bukan error
    dialog.showMessageBox(mainWindow, {
      type: "error",
      title: "Vinyl",
      message: "Halaman gagal dimuat.",
      detail: description + "\n" + url
    });
  });

  // Ctrl+/Ctrl- tetap berfungsi lewat menu aplikasi yang minimal.
  mainWindow.webContents.on("before-input-event", function (event, input) {
    if (input.type !== "keyDown") return;
    const ctrl = input.control || input.meta;
    if (!ctrl) return;
    if (input.key === "=" || input.key === "+") {
      setZoom(mainWindow.webContents.getZoomLevel() + 0.5);
      event.preventDefault();
    } else if (input.key === "-") {
      setZoom(mainWindow.webContents.getZoomLevel() - 0.5);
      event.preventDefault();
    } else if (input.key === "0") {
      setZoom(0);
      event.preventDefault();
    } else if (input.key.toLowerCase() === "r" && !input.shift) {
      mainWindow.webContents.reload();
      event.preventDefault();
    }
  });
}

function setZoom(level) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const clamped = Math.max(-3, Math.min(5, level));
  mainWindow.webContents.setZoomLevel(clamped);
}

function openExternal(url) {
  if (!/^https?:/i.test(String(url || ""))) return;
  shell.openExternal(url).catch(function () {
    /* tidak ada aksi: tautan gagal dibuka bukan error fatal */
  });
}

/* --------------------------------------------------------------------------
   Pembaruan aplikasi

   Pembaruan diambil dari GitHub Releases (lihat "publish" di package.json).
   Alurnya sengaja bertahap: periksa -> unduh -> pasang, agar pengguna tidak
   kehilangan pemutaran yang sedang berjalan tanpa persetujuan.
   -------------------------------------------------------------------------- */

function sendUpdateEvent(payload) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send("vinyl:update-event", payload);
}

function sendPresenceEvent(payload) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send("vinyl:presence-event", payload);
}

// Status Discord Rich Presence. Halaman hanya mengirim data lagu; proses utama
// yang berbicara ke Discord lewat IPC lokal. Tidak ada data yang keluar ke
// internet dan tidak ada token yang disimpan.
function setupPresence(diag) {
  presence = createDiscordPresence({
    defaultClientId: DISCORD_CLIENT_ID,
    log: function (level, message, detail) {
      if (diag) diag.log(level, "discord-presence: " + message, detail);
    }
  });
  presence.onStatus(function (status) {
    sendPresenceEvent(status);
  });

  ipcMain.handle("vinyl:presence-update", function (event, payload) {
    return presence ? presence.update(payload) : { state: "disabled" };
  });

  ipcMain.handle("vinyl:presence-status", function () {
    return presence ? presence.status() : { state: "disabled" };
  });
}

function updateErrorMessage(error) {
  const text = String((error && error.message) || error || "");
  if (/404|latest\.ya?ml|not found|cannot find|no published|no releases?|latest version/i.test(text)) {
    return "Belum ada pembaruan yang tersedia.";
  }
  if (/net::|ENOTFOUND|EAI_AGAIN|ECONN|network|internet|timeout|socket/i.test(text)) {
    return "Tidak bisa memeriksa pembaruan. Periksa koneksi internet.";
  }
  // macOS hanya mengizinkan pembaruan otomatis untuk aplikasi yang
  // ditandatangani (code signature). Build tanpa sertifikat tetap bisa
  // dipakai, tetapi pembaruan harus diunduh manual.
  if (/code signature|not signed|code signing|signature/i.test(text)) {
    return "Pembaruan otomatis belum tersedia untuk versi ini. Unduh versi terbaru secara manual.";
  }
  return "Gagal memeriksa pembaruan. Coba lagi nanti.";
}

function setupUpdater() {
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.allowPrerelease = false;
  // Jangan menulis log updater ke stdout: saat aplikasi dibuka dari shell yang
  // sudah ditutup, pipe bisa putus dan console.info melempar EPIPE.
  autoUpdater.logger = {
    info: function () {},
    warn: function () {},
    error: function () {},
    debug: function () {}
  };

  autoUpdater.on("update-available", function (info) {
    sendUpdateEvent({ type: "available", version: info && info.version ? info.version : "" });
  });

  autoUpdater.on("update-not-available", function (info) {
    sendUpdateEvent({
      type: "not-available",
      version: info && info.version ? info.version : app.getVersion()
    });
  });

  autoUpdater.on("download-progress", function (progress) {
    const percent = Number(progress && progress.percent);
    sendUpdateEvent({
      type: "progress",
      percent: Math.max(0, Math.min(100, Number.isFinite(percent) ? percent : 0))
    });
  });

  autoUpdater.on("update-downloaded", function (info) {
    updateReady = true;
    sendUpdateEvent({ type: "downloaded", version: info && info.version ? info.version : "" });
  });

  autoUpdater.on("error", function (error) {
    sendUpdateEvent({ type: "error", message: updateErrorMessage(error) });
  });

  ipcMain.handle("vinyl:update-check", async function () {
    if (!app.isPackaged) {
      return { ok: false, error: "Pembaruan hanya tersedia pada aplikasi terpasang." };
    }
    try {
      await autoUpdater.checkForUpdates();
      return { ok: true };
    } catch (error) {
      return { ok: false, error: updateErrorMessage(error) };
    }
  });

  ipcMain.handle("vinyl:update-download", async function () {
    if (!app.isPackaged) {
      return { ok: false, error: "Pembaruan hanya tersedia pada aplikasi terpasang." };
    }
    try {
      await autoUpdater.downloadUpdate();
      return { ok: true };
    } catch (error) {
      return { ok: false, error: updateErrorMessage(error) };
    }
  });

  ipcMain.handle("vinyl:update-install", function () {
    if (!app.isPackaged || !updateReady) {
      return { ok: false, error: "Belum ada pembaruan yang siap dipasang." };
    }
    // Beri waktu balasan IPC terkirim sebelum aplikasi ditutup.
    setTimeout(function () {
      quitting = true;
      autoUpdater.quitAndInstall(true, true);
    }, 250);
    return { ok: true };
  });
}

/* --------------------------------------------------------------------------
   Siklus hidup aplikasi
   -------------------------------------------------------------------------- */

function fail(message, detail) {
  dialog.showErrorBox(message, detail || "");
  app.exit(1);
}

app.whenReady().then(function () {
  // Log lokal untuk mendiagnosis crash. Tidak mengubah perilaku aplikasi.
  const diag = diagnostics.install(app);
  app.setAboutPanelOptions({
    applicationName: "Vinyl",
    applicationVersion: app.getVersion(),
    version: app.getVersion(),
    copyright: "Copyright © 2026 Vinyl"
  });

  // Tolak permintaan izin yang tidak dipakai aplikasi (kamera, mikrofon, dsb).
  session.defaultSession.setPermissionRequestHandler(function (contents, permission, callback) {
    callback(permission === "fullscreen" || permission === "clipboard-sanitized-write");
  });

  setupPresence(diag);

  startServer({ port: PORT, root: path.join(__dirname, "..") })
    .then(function (result) {
      localServer = result.server;
      localServer.on("error", function (error) {
        if (quitting) return;
        dialog.showErrorBox(
          "Vinyl",
          "Server lokal berhenti: " + (error && error.message ? error.message : String(error))
        );
      });
      setupUpdater();
      createWindow();
    })
    .catch(function (error) {
      const taken = error && (error.code === "EADDRINUSE" || error.code === "EACCES");
      if (diag) {
        diag.log("error", "server-gagal", {
          code: error && error.code,
          message: error && error.message
        });
      }
      fail(
        "Vinyl tidak bisa dijalankan",
        taken
          ? "Port " + PORT + " sudah dipakai aplikasi lain. Tutup aplikasi tersebut lalu jalankan Vinyl lagi."
          : "Server lokal gagal dinyalakan.\n\n" + (error && error.message ? error.message : String(error))
      );
    });

  app.on("activate", function () {
    // Di macOS, klik ikon Dock saat semua jendela tertutup membuka lagi.
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", function () {
  // macOS lazim membiarkan aplikasi hidup tanpa jendela.
  if (isMac) return;
  app.quit();
});

app.on("before-quit", function () {
  quitting = true;
  if (presence) {
    try {
      presence.destroy();
    } catch (error) {
      /* koneksi Discord sudah tertutup */
    }
    presence = null;
  }
  if (localServer) {
    try {
      localServer.close();
    } catch (error) {
      /* server sudah tertutup */
    }
    localServer = null;
  }
});
