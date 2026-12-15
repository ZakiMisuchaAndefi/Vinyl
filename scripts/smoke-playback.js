// SPDX-License-Identifier: GPL-3.0-or-later
/* ==========================================================================
   smoke-playback.js — uji asap pemutaran desktop lewat server lokal.

   Alur:
   1. Nyalakan electron/server.js dengan root repo.
   2. Buka aplikasi di Chromium Playwright (bukan Electron) dan lewati onboarding.
   3. Cari lagu di YouTube lewat /api/search, klik hasil pertama.
   4. Tunggu elemen <audio> benar-benar berjalan dengan engine "proxy".

   Permintaan keluar dari browser diblokir; audio tetap diputar karena
   resolver dan streaming dilakukan server lokal. Script ini membutuhkan
   internet untuk menghubungi YouTube/Google Video.

   Jalankan manual:
     npm run smoke:playback
     npm run smoke:playback -- --query "daft punk"
   ========================================================================== */

"use strict";

const path = require("node:path");
const { chromium } = require("playwright");
const { startServer } = require("../electron/server");

const ROOT = path.resolve(__dirname, "..");
const DEFAULT_QUERY = "daft punk";
const PLAY_TIMEOUT = 45 * 1000;

function argValue(name, fallback) {
  const index = process.argv.indexOf(name);
  if (index < 0 || index + 1 >= process.argv.length) return fallback;
  return String(process.argv[index + 1] || "").trim() || fallback;
}

async function waitForApp(page) {
  await page.waitForFunction(
    () =>
      !!(window.AM && window.AM.Library && window.AM.Library.state && window.AM.Library.state.ready),
    null,
    { timeout: 30 * 1000 }
  );
}

async function run() {
  const query = argValue("--query", DEFAULT_QUERY);
  const server = await startServer({ root: ROOT, port: 0 });
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const errors = [];

  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error" && !/ERR_FAILED/.test(message.text())) {
      errors.push(message.text());
    }
  });

  // Hanya origin lokal yang boleh diakses browser. Server lokal yang
  // menghubungi YouTube/Google Video.
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith(server.url + "/") || url.startsWith("data:") || url.startsWith("blob:")) {
      return route.continue();
    }
    return route.abort();
  });

  try {
    await page.goto(server.url + "/", { waitUntil: "domcontentloaded" });
    await waitForApp(page);
    await page.evaluate(() => window.AM.Library.setSetting("onboardingDone", true));
    await page.reload({ waitUntil: "domcontentloaded" });
    await waitForApp(page);

    await page.goto(server.url + "/search?q=" + encodeURIComponent(query), {
      waitUntil: "domcontentloaded"
    });
    await page.waitForSelector('.track-row--online [data-action="play-track"]', {
      timeout: 30 * 1000
    });

    const title = (await page.locator(".track-row--online .track-row__name").first().textContent()) || "";
    await page.locator('.track-row--online [data-action="play-track"]').first().click();

    const startedAt = Date.now();
    let state = null;
    while (Date.now() - startedAt < PLAY_TIMEOUT) {
      state = await page.evaluate(() => {
        const snapshot = window.AM.Player.getState();
        return {
          currentId: snapshot.currentId,
          isPlaying: snapshot.isPlaying,
          currentTime: snapshot.currentTime,
          duration: snapshot.duration,
          playError: snapshot.playError,
          engine:
            window.AM.Youtube && typeof window.AM.Youtube.getStreamEngine === "function"
              ? window.AM.Youtube.getStreamEngine()
              : ""
        };
      });
      if (state.playError) break;
      if (state.isPlaying && state.currentTime > 0.2) break;
      await page.waitForTimeout(500);
    }

    const audio = await page.evaluate(() => {
      const element = document.querySelector("audio");
      return element
        ? {
            src: element.getAttribute("src"),
            paused: element.paused,
            currentTime: element.currentTime
          }
        : null;
    });

    const played = !!(state && state.isPlaying && state.currentTime > 0.2 && audio && !audio.paused);

    // Fase 2: buka ulang halaman seperti membuka ulang aplikasi. Lagu harus
    // dipulihkan dalam keadaan jeda, informasi formatnya tetap terisi (bukan
    // "Mendeteksi." selamanya), dan tombol putar harus melanjutkan audio.
    let restore = null;
    if (played) {
      await page.reload({ waitUntil: "domcontentloaded" });
      await waitForApp(page);
      const restoredAt = Date.now();
      while (Date.now() - restoredAt < 20000) {
        restore = await page.evaluate(() => {
          const snapshot = window.AM.Player.getState();
          return {
            currentId: snapshot.currentId,
            loaded: window.AM.Player.state.loadedTrackId,
            isPlaying: snapshot.isPlaying,
            pendingFormat: !!(snapshot.format && snapshot.format.pending),
            codec: (snapshot.format && snapshot.format.codec) || ""
          };
        });
        if (restore.currentId && restore.loaded === restore.currentId && !restore.pendingFormat) break;
        await page.waitForTimeout(500);
      }
      await page.locator("#btnPlay").click();
      const resumedAt = Date.now();
      let resumed = null;
      while (Date.now() - resumedAt < 15000) {
        resumed = await page.evaluate(() => {
          const snapshot = window.AM.Player.getState();
          return {
            isPlaying: snapshot.isPlaying,
            currentTime: snapshot.currentTime,
            playError: snapshot.playError
          };
        });
        if (resumed.isPlaying && resumed.currentTime > 0.2) break;
        await page.waitForTimeout(500);
      }
      restore = Object.assign({}, restore, { resumed });
    }

    const ok = !!(
      played &&
      restore &&
      !restore.pendingFormat &&
      restore.codec &&
      restore.resumed &&
      restore.resumed.isPlaying &&
      restore.resumed.currentTime > 0.2
    );
    console.log(
      JSON.stringify(
        {
          ok,
          query,
          title: String(title).trim(),
          engine: state && state.engine,
          currentId: state && state.currentId,
          currentTime: state && state.currentTime,
          duration: state && state.duration,
          playError: state && state.playError,
          audio,
          restore,
          errors
        },
        null,
        2
      )
    );
    if (!ok) process.exitCode = 1;
  } finally {
    await browser.close();
    server.server.close();
  }
}

run().catch((error) => {
  console.error("[smoke-playback] gagal:", error);
  process.exitCode = 1;
});
