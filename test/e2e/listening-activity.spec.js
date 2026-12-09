// SPDX-License-Identifier: GPL-3.0-or-later
/* ==========================================================================
   listening-activity.spec.js — E2E statistik aktivitas mendengarkan.

   Skenario:
   1. Impor dua WAV lokal (8 detik dan 2 detik).
   2. Putar lagu pertama, lompat ke detik 6, lalu pindah lagu → skip.
   3. Biarkan lagu pendek selesai → play + completion.
   4. Pastikan halaman Sering Diputar menampilkan 1/1/1 dan 50%.
   5. Muat ulang halaman dan pastikan angka bertahan.
   ========================================================================== */

"use strict";

const { test, expect } = require("@playwright/test");

function makeWav(seconds, sampleRate) {
  const duration = Number(seconds) || 0.25;
  const rate = Number(sampleRate) || 8000;
  const samples = Math.max(1, Math.floor(duration * rate));
  const dataSize = samples * 2;
  const buffer = Buffer.alloc(44 + dataSize);

  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(rate, 24);
  buffer.writeUInt32LE(rate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(dataSize, 40);

  for (let index = 0; index < samples; index += 1) {
    const value = Math.round(Math.sin((index / rate) * 2 * Math.PI * 440) * 1200);
    buffer.writeInt16LE(value, 44 + index * 2);
  }

  return buffer;
}

const LONG_WAV = makeWav(8, 8000).toString("base64");
const SHORT_WAV = makeWav(2, 8000).toString("base64");

async function waitForApp(page) {
  await page.waitForFunction(
    () => !!(window.AM && window.AM.Library && window.AM.Library.state && window.AM.Library.state.ready),
    null,
    { timeout: 30 * 1000 }
  );
}

async function dismissOnboarding(page) {
  await waitForApp(page);
  const done = await page.evaluate(() => !!window.AM.Library.getSetting("onboardingDone", false));
  if (done) return;
  await page.evaluate(() => window.AM.Library.setSetting("onboardingDone", true));
  await page.reload();
  await waitForApp(page);
}

async function seedTrack(page, payload) {
  return page.evaluate(
    async (data) => {
      const bytes = Uint8Array.from(atob(data.base64), (char) => char.charCodeAt(0));
      const file = new File([bytes], data.fileName, {
        type: "audio/wav",
        lastModified: 1700000000000
      });
      const summary = await window.AM.Library.importFiles([
        {
          file,
          meta: {
            title: data.title,
            artist: "E2E Artist",
            album: "E2E Album",
            durationHint: data.duration
          }
        }
      ]);
      if (!summary.addedIds || !summary.addedIds.length) {
        throw new Error("Gagal menyiapkan lagu uji: " + JSON.stringify(summary));
      }
      return summary.addedIds[0];
    },
    payload
  );
}

test.beforeEach(async ({ page }) => {
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (
      url.startsWith("http://127.0.0.1:4173/") ||
      url.startsWith("data:") ||
      url.startsWith("blob:")
    ) {
      return route.continue();
    }
    return route.abort();
  });

  await page.goto("/");
  await dismissOnboarding(page);
  await page.evaluate(() => {
    window.AM.Activity.clear();
    if (window.AM.Wrapped) window.AM.Wrapped.clear();
  });
});

test("skip dan lagu selesai tercatat, tampil di UI, dan bertahan setelah muat ulang", async ({ page }) => {
  const longId = await seedTrack(page, {
    base64: LONG_WAV,
    fileName: "E2E Long.wav",
    title: "E2E Long",
    duration: 8
  });
  const shortId = await seedTrack(page, {
    base64: SHORT_WAV,
    fileName: "E2E Short.wav",
    title: "E2E Short",
    duration: 2
  });

  await page.evaluate(
    async (ids) => {
      await window.AM.Player.playQueue(ids, ids[0]);
    },
    [longId, shortId]
  );

  await page.waitForFunction(
    (id) => {
      const state = window.AM.Player.getState();
      return state.isPlaying && state.currentId === id && state.currentTime > 0.5;
    },
    longId,
    { timeout: 10 * 1000 }
  );

  // Posisi 6 detik > ambang skip 5 detik, lalu pindah ke lagu pendek.
  await page.evaluate(() => window.AM.Player.seekTo(6));
  await page.waitForFunction(
    () => window.AM.Player.getState().currentTime >= 5.5,
    null,
    { timeout: 10 * 1000 }
  );
  await page.evaluate(() => window.AM.Player.next(true));

  await page.waitForFunction(
    (id) => {
      const state = window.AM.Player.getState();
      return state.currentId === id && state.isPlaying;
    },
    shortId,
    { timeout: 10 * 1000 }
  );

  // Lagu 2 detik berakhir sendiri → play + completion.
  await page.waitForFunction(
    () => {
      const totals = window.AM.Activity.summary(1).totals;
      return totals.plays === 1 && totals.completions === 1 && totals.skips === 1;
    },
    null,
    { timeout: 15 * 1000 }
  );

  const summary = await page.evaluate(() => window.AM.Activity.summary(1));
  expect(summary.completionRate).toBe(50);

  const wrapped = await page.evaluate(() => {
    const data = window.AM.Wrapped.exportData();
    const entries = Object.values(data.days).flatMap((day) => Object.values(day));
    return { version: data.version, entries, report: window.AM.Wrapped.report() };
  });
  expect(wrapped.version).toBe(1);
  const longEntry = wrapped.entries.find((item) => item.title === "E2E Long");
  const shortEntry = wrapped.entries.find((item) => item.title === "E2E Short");
  expect(longEntry.skips).toBe(1);
  expect(longEntry.seconds).toBeGreaterThan(0);
  expect(shortEntry.plays).toBe(1);
  expect(shortEntry.completions).toBe(1);
  expect(shortEntry.seconds).toBeGreaterThan(0);
  expect(wrapped.report.totals.plays).toBe(1);
  expect(wrapped.report.totals.completions).toBe(1);
  expect(wrapped.report.totals.skips).toBe(1);

  await page.goto("/top");
  await waitForApp(page);
  await expect(page.locator(".activity-summary")).toContainText("50%");
  await expect(page.locator(".activity-table__row")).toHaveCount(8);

  // Halaman Wrapped membaca agregasi yang sama dan menampilkannya.
  await page.goto("/wrapped");
  await waitForApp(page);
  await expect(page.locator(".wrapped-hero")).toBeVisible();
  await expect(page.locator(".wrapped-compare")).toHaveCount(0);
  await expect(page.locator(".wrapped-hero__year")).toHaveText(
    String(new Date().getFullYear())
  );
  await expect(page.locator(".wrapped-stat")).toHaveCount(5);
  await expect(page.locator(".wrapped-month")).toHaveCount(12);
  const topTracks = page.locator(".wrapped-rank-list").first();
  await expect(topTracks).toContainText("E2E Short");
  await expect(topTracks).toContainText("E2E Long");

  // Kartu Wrapped dibuat di perangkat dan langsung diunduh.
  const downloadPromise = page.waitForEvent("download");
  await page.locator('[data-action="wrapped-card"]').click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(
    /^vinyl-wrapped-\d{4}\.(png|svg)$/
  );
  await expect(page.locator(".toast--success")).toBeVisible();

  await page.goto("/top");
  await waitForApp(page);
  await expect(page.locator(".activity-summary")).toContainText("50%");

  const storedBefore = await page.evaluate(() =>
    window.localStorage.getItem("musik.activity.v1")
  );
  expect(storedBefore).toContain('"plays":1');
  const wrappedStored = await page.evaluate(() =>
    window.localStorage.getItem("musik.wrapped.v1")
  );
  expect(wrappedStored).toContain('"plays":1');

  await page.reload();
  await waitForApp(page);
  await expect(page.locator(".activity-summary")).toContainText("50%");

  const afterReload = await page.evaluate(() => window.AM.Activity.summary(1).totals);
  expect(afterReload).toEqual({ plays: 1, completions: 1, skips: 1 });
  const wrappedAfterReload = await page.evaluate(() =>
    window.AM.Wrapped.report().totals
  );
  expect(wrappedAfterReload.plays).toBe(1);
  expect(wrappedAfterReload.completions).toBe(1);
  expect(wrappedAfterReload.skips).toBe(1);

  // Peringkat trek bisa diklik untuk memutar ulang lagu yang masih tersedia.
  await page.goto("/wrapped");
  await waitForApp(page);
  const playRow = page.locator('.wrapped-rank[data-track-id="' + longId + '"]');
  await expect(playRow).toHaveClass(/is-playable/);
  await playRow.click();
  await page.waitForFunction(
    (id) => {
      const state = window.AM.Player.getState();
      return state.currentId === id && state.isPlaying;
    },
    longId,
    { timeout: 10 * 1000 }
  );
});

test("kartu Wrapped dibagikan lewat Web Share saat didukung", async ({ page }) => {
  await page.addInitScript(() => {
    window.__wrappedShare = { count: 0, files: [], title: "" };
    Object.defineProperty(navigator, "canShare", {
      configurable: true,
      value: () => true
    });
    Object.defineProperty(navigator, "share", {
      configurable: true,
      value: (data) => {
        window.__wrappedShare.count += 1;
        window.__wrappedShare.title = (data && data.title) || "";
        window.__wrappedShare.files = Array.from((data && data.files) || []).map(
          (file) => ({ name: file.name, type: file.type, size: file.size })
        );
        return Promise.resolve();
      }
    });
  });

  const trackId = await seedTrack(page, {
    base64: LONG_WAV,
    fileName: "E2E Share.wav",
    title: "E2E Share",
    duration: 8
  });

  // Catat aktivitas lewat API publik agar halaman punya isi tanpa menunggu
  // pemutaran penuh.
  await page.evaluate((id) => {
    const track = window.AM.Library.getTrack(id);
    window.AM.Wrapped.recordPlay(track, { seconds: 180 });
    window.AM.Wrapped.recordCompletion(track, { seconds: 200 });
  }, trackId);

  await page.goto("/wrapped");
  await waitForApp(page);
  await expect(page.locator(".wrapped-hero")).toBeVisible();
  const shareButton = page.locator('[data-action="wrapped-share"]');
  await expect(shareButton).toBeVisible();
  await shareButton.click();
  await expect(page.locator(".toast--success")).toBeVisible();

  const shared = await page.evaluate(() => window.__wrappedShare);
  expect(shared.count).toBe(1);
  expect(shared.files.length).toBe(1);
  expect(shared.files[0].name).toMatch(/^vinyl-wrapped-\d{4}\.png$/);
  expect(shared.files[0].type).toBe("image/png");
  expect(shared.files[0].size).toBeGreaterThan(1000);
  expect(shared.title).toMatch(/Wrapped \d{4}/);
});

test("panel perbandingan tahunan muncul saat tahun sebelumnya punya data", async ({ page }) => {
  const now = new Date();
  const previousDay = new Date(now.getTime() - 364 * 24 * 60 * 60 * 1000);
  test.skip(
    previousDay.getFullYear() !== now.getFullYear() - 1,
    "Retensi 365 hari belum mencakup tahun sebelumnya."
  );

  const trackId = await seedTrack(page, {
    base64: LONG_WAV,
    fileName: "E2E Compare.wav",
    title: "E2E Compare",
    duration: 8
  });

  await page.evaluate(
    (data) => {
      const track = window.AM.Library.getTrack(data.id);
      for (let index = 0; index < 2; index += 1) {
        window.AM.Wrapped.recordPlay(track, {
          at: data.at,
          seconds: 60
        });
      }
      for (let index = 0; index < 3; index += 1) {
        window.AM.Wrapped.recordPlay(track, { seconds: 120 });
      }
    },
    { id: trackId, at: previousDay.getTime() }
  );

  await page.evaluate(() => window.AM.I18n.setLanguage("id"));

  await page.goto("/wrapped");
  await waitForApp(page);
  await expect(page.locator(".wrapped-compare")).toBeVisible();
  await expect(
    page.locator(".section__title", { hasText: "Dibanding tahun lalu" })
  ).toBeVisible();
  await expect(page.locator(".wrapped-compare")).toContainText("+4 menit");
  await expect(page.locator(".wrapped-compare")).toContainText("Tidak berubah");
  const rows = page.locator(".wrapped-compare__track");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("E2E Compare");
  await expect(rows.first()).toContainText("Tetap");
});
