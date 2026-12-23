// SPDX-License-Identifier: GPL-3.0-or-later
/* ==========================================================================
   electron/preload.js — jembatan aman antara halaman dan proses utama.

   Halaman web tidak mendapat akses Node. Hanya beberapa fungsi pembaruan
   aplikasi yang dibuka lewat contextBridge, dan semuanya menuju IPC yang
   ditangani electron/main.js.
   ========================================================================== */

"use strict";

const { contextBridge, ipcRenderer } = require("electron");

// Info versi diambil sinkron saat preload dimuat agar halaman bisa langsung
// menampilkan "Vinyl 1.0" tanpa menunggu permintaan jaringan.
let info = { version: "", platform: "" };
try {
  info = ipcRenderer.sendSync("vinyl:info") || info;
} catch (error) {
  /* biarkan kosong; halaman tetap berjalan */
}

contextBridge.exposeInMainWorld("vinylDesktop", {
  isDesktop: true,
  version: String(info.version || ""),
  platform: String(info.platform || ""),

  setTheme: function (theme) {
    ipcRenderer.send("vinyl:set-theme", theme === "light" ? "light" : "dark");
  },
  onFullscreenChange: function (callback) {
    if (typeof callback !== "function") return function () {};
    const listener = function (event, active) {
      callback(!!active);
    };
    ipcRenderer.on("vinyl:fullscreen-change", listener);
    return function () {
      ipcRenderer.removeListener("vinyl:fullscreen-change", listener);
    };
  },

  checkForUpdates: function () {
    return ipcRenderer.invoke("vinyl:update-check");
  },
  downloadUpdate: function () {
    return ipcRenderer.invoke("vinyl:update-download");
  },
  installUpdate: function () {
    return ipcRenderer.invoke("vinyl:update-install");
  },

  // Mengembalikan fungsi untuk berhenti mendengarkan, berguna bila halaman
  // dimuat ulang tanpa memulai proses baru.
  onUpdateEvent: function (callback) {
    if (typeof callback !== "function") return function () {};
    const listener = function (event, payload) {
      callback(payload);
    };
    ipcRenderer.on("vinyl:update-event", listener);
    return function () {
      ipcRenderer.removeListener("vinyl:update-event", listener);
    };
  },

  // Status Discord Rich Presence. Data lagu dikirim ke proses utama yang
  // berbicara ke Discord lewat IPC lokal.
  updatePresence: function (payload) {
    return ipcRenderer.invoke("vinyl:presence-update", payload);
  },
  presenceStatus: function () {
    return ipcRenderer.invoke("vinyl:presence-status");
  },
  onPresenceEvent: function (callback) {
    if (typeof callback !== "function") return function () {};
    const listener = function (event, payload) {
      callback(payload);
    };
    ipcRenderer.on("vinyl:presence-event", listener);
    return function () {
      ipcRenderer.removeListener("vinyl:presence-event", listener);
    };
  }
});
