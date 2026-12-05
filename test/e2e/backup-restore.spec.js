// SPDX-License-Identifier: GPL-3.0-or-later
/* ==========================================================================
   backup-restore.spec.js — E2E alur cadangkan → hapus → pulihkan.

   Skenario:
   1. Siapkan lagu lokal, playlist, pengaturan, lagu suka, dan statistik putar.
   2. Ekspor cadangan lewat tombol di Pengaturan → Data dan unduh JSON-nya.
   3. Hapus semua data lewat UI, lalu tambahkan data "pengganggu".
   4. Impor cadangan dengan mode Ganti data.
   5. Pastikan hanya data cadangan yang tersisa, lagu lokal ditandai
      "file audio belum ada", dan pengaturan ikut dipulihkan.
   ========================================================================== */

"use strict";

const path = require("node:path");
const fs = require("node:fs/promises");
const { test, expect } = require("@playwright/test");

// WAV PCM 16-bit mono 0,25 detik. Cukup untuk membuat berkas audio nyata
// tanpa bergantung pada aset eksternal.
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

const WAV_BASE64 = makeWav(0.25, 8000).toString("base64");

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

async function seedLocalTrack(page, fileName, title) {
  return page.evaluate(
    async (payload) => {
      const bytes = Uint8Array.from(atob(payload.base64), (char) => char.charCodeAt(0));
      const file = new File([bytes], payload.fileName, {
        type: "audio/wav",
        lastModified: 1700000000000
      });
      const summary = await window.AM.Library.importFiles([
        {
          file,
          meta: {
            title: payload.title,
            artist: "E2E Artist",
            album: "E2E Album",
            durationHint: 0.25
          }
        }
      ]);
      if (!summary.addedIds || !summary.addedIds.length) {
        throw new Error("Gagal menyiapkan lagu uji: " + JSON.stringify(summary));
      }
      return summary.addedIds[0];
    },
    { base64: WAV_BASE64, fileName, title }
  );
}

async function readModalTitle(page) {
  return page.locator(".modal-layer .modal").last().locator(".modal__title").textContent();
}

async function exportBackup(page, testInfo, fileName) {
  await page.goto("/settings/data");
  await waitForApp(page);
  await expect(page.locator('[data-action="settings-export"]')).toBeVisible();

  const downloadPromise = page.waitForEvent("download");
  await page.locator('[data-action="settings-export"]').click();
  const download = await downloadPromise;

  const backupPath = testInfo.outputPath(fileName);
  await fs.mkdir(path.dirname(backupPath), { recursive: true });
  await download.saveAs(backupPath);

  const backup = JSON.parse(await fs.readFile(backupPath, "utf8"));
  return { backupPath, backup };
}

test.beforeEach(async ({ page }) => {
  // Jangan bergantung pada jaringan eksternal saat test.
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
});

test("cadangkan, hapus, lalu pulihkan seluruh data", async ({ page }, testInfo) => {
  // --- 1. Siapkan data awal -------------------------------------------------
  const trackId = await seedLocalTrack(page, "E2E Track.wav", "E2E Track");
  const seeded = await page.evaluate(
    async (id) => {
      const playlist = window.AM.Library.createPlaylist("E2E Playlist", [id]);
      await window.AM.Library.setSetting("theme", "light");
      await window.AM.Library.setSetting("volume", 0.42);
      await window.AM.Library.setSetting("shuffle", true);
      await window.AM.Library.setSetting("repeat", "all");
      window.AM.Online.importData(
        {
          likes: [
            {
              id: "youtube:e2eLiked",
              title: "E2E Liked",
              artist: "E2E Artist",
              provider: "youtube",
              sourceId: "e2eLiked",
              duration: 123
            }
          ],
          plays: [
            {
              id: "youtube:e2ePlayed",
              title: "E2E Played",
              artist: "E2E Artist",
              provider: "youtube",
              sourceId: "e2ePlayed",
              duration: 234,
              playCount: 7,
              lastPlayedAt: 1700000000000
            }
          ]
        },
        { mode: "replace" }
      );
      return { trackId: id, playlistId: playlist.id };
    },
    trackId
  );

  expect(seeded.trackId).toBeTruthy();
  expect(seeded.playlistId).toBeTruthy();

  // --- 2. Ekspor lewat UI ---------------------------------------------------
  const { backupPath, backup } = await exportBackup(page, testInfo, "vinyl-backup.json");

  expect(backup.format).toBe("vinyl-backup");
  expect(backup.version).toBe(1);
  expect(typeof backup.exportedAt).toBe("string");
  expect(backup.library.tracks).toHaveLength(1);
  expect(backup.library.tracks[0]).toMatchObject({
    id: seeded.trackId,
    title: "E2E Track",
    artist: "E2E Artist"
  });
  expect(backup.library.playlists).toHaveLength(1);
  expect(backup.library.playlists[0]).toMatchObject({
    id: seeded.playlistId,
    name: "E2E Playlist"
  });
  expect(backup.library.playlists[0].trackIds).toEqual([seeded.trackId]);
  expect(backup.library.settings.theme).toBe("light");
  expect(backup.library.settings.volume).toBe(0.42);
  expect(backup.library.settings.shuffle).toBe(true);
  expect(backup.library.settings.repeat).toBe("all");
  expect(backup.online.likes.map((item) => item.id)).toContain("youtube:e2eLiked");
  expect(backup.online.plays.find((item) => item.id === "youtube:e2ePlayed")).toMatchObject({
    playCount: 7
  });

  // --- 3. Hapus data lewat UI ----------------------------------------------
  await page.locator('[data-action="settings-clear"]').click();
  await expect(page.locator(".modal-layer .modal").last().locator(".modal__title")).toHaveText(
    /Hapus semua data|Delete all data/
  );
  await page.locator(".modal-layer .modal").last().locator(".modal__foot .btn").last().click();

  await expect
    .poll(() => page.evaluate(() => window.AM.Library.state.tracks.length))
    .toBe(0);
  await expect
    .poll(() => page.evaluate(() => window.AM.Library.state.playlists.length))
    .toBe(0);

  // Tambahkan data pengganggu supaya mode Ganti data benar-benar teruji.
  const staleTrackId = await seedLocalTrack(page, "Stale Track.wav", "Stale Track");
  await page.evaluate(async (id) => {
    window.AM.Library.createPlaylist("Stale Playlist", [id]);
    await window.AM.Library.setSetting("theme", "dark");
    await window.AM.Library.setSetting("volume", 0.9);
    await window.AM.Library.setSetting("shuffle", false);
    await window.AM.Library.setSetting("repeat", "off");
    window.AM.Online.importData(
      {
        likes: [
          {
            id: "youtube:e2eStale",
            title: "Stale Liked",
            artist: "E2E Artist",
            provider: "youtube",
            sourceId: "e2eStale",
            duration: 10
          }
        ],
        plays: [
          {
            id: "youtube:e2eStale",
            title: "Stale Liked",
            artist: "E2E Artist",
            provider: "youtube",
            sourceId: "e2eStale",
            duration: 10,
            playCount: 2,
            lastPlayedAt: 1
          }
        ]
      },
      { mode: "merge" }
    );
  }, staleTrackId);

  await expect
    .poll(() => page.evaluate(() => window.AM.Library.state.tracks.length))
    .toBe(1);
  await expect
    .poll(() => page.evaluate(() => window.AM.Library.state.playlists[0] && window.AM.Library.state.playlists[0].name))
    .toBe("Stale Playlist");

  // --- 4. Impor dan pilih Ganti data ---------------------------------------
  await page.setInputFiles("#backupInput", backupPath);

  await expect
    .poll(() => readModalTitle(page))
    .toMatch(/Pulihkan cadangan|Restore backup/);
  await page.locator(".modal-layer .modal").last().locator(".modal__foot .btn").last().click();

  await expect
    .poll(() => readModalTitle(page))
    .toMatch(/Ganti semua data|Replace all data/);
  await page.locator(".modal-layer .modal").last().locator(".modal__foot .btn").last().click();

  await expect(
    page.locator(".toast", { hasText: /Backup restored|Cadangan dipulihkan/ })
  ).toBeVisible({ timeout: 20 * 1000 });

  // --- 5. Verifikasi hasil --------------------------------------------------
  await expect
    .poll(() =>
      page.evaluate(() => {
        const track = window.AM.Library.state.tracks[0];
        return {
          count: window.AM.Library.state.tracks.length,
          id: track && track.id,
          title: track && track.title,
          missingFile: !!(track && track.missingFile)
        };
      })
    )
    .toEqual({
      count: 1,
      id: seeded.trackId,
      title: "E2E Track",
      missingFile: true
    });

  await expect
    .poll(() =>
      page.evaluate(() => {
        const playlist = window.AM.Library.state.playlists[0];
        return {
          count: window.AM.Library.state.playlists.length,
          name: playlist && playlist.name,
          trackIds: playlist ? playlist.trackIds : []
        };
      })
    )
    .toEqual({
      count: 1,
      name: "E2E Playlist",
      trackIds: [seeded.trackId]
    });

  await expect
    .poll(() =>
      page.evaluate(() => ({
        theme: window.AM.Library.getSetting("theme", null),
        volume: window.AM.Library.getSetting("volume", null),
        shuffle: window.AM.Library.getSetting("shuffle", null),
        repeat: window.AM.Library.getSetting("repeat", null)
      }))
    )
    .toEqual({
      theme: "light",
      volume: 0.42,
      shuffle: true,
      repeat: "all"
    });

  await expect
    .poll(() => page.evaluate(() => document.documentElement.getAttribute("data-theme")))
    .toBe("light");

  await expect
    .poll(() =>
      page.evaluate(() => {
        const data = window.AM.Online.exportData();
        return {
          likes: data.likes.map((item) => item.id),
          plays: data.plays.map((item) => ({ id: item.id, playCount: item.playCount }))
        };
      })
    )
    .toEqual({
      likes: ["youtube:e2eLiked"],
      plays: [{ id: "youtube:e2ePlayed", playCount: 7 }]
    });

  // Muat ulang untuk memastikan data benar-benar tersimpan, lalu cek badge
  // "file audio belum ada" pada daftar lagu.
  await page.goto("/songs");
  await waitForApp(page);
  await expect(page.locator(".track-row")).toHaveCount(1);
  await expect(page.locator(".track-row__badge")).toHaveCount(1);
  await expect(page.locator(".track-row__badge")).toHaveText(/File audio belum ada|Audio file missing/);

  await expect
    .poll(() =>
      page.evaluate(() => {
        const data = window.AM.Online.exportData();
        return {
          likes: data.likes.map((item) => item.id),
          plays: data.plays.map((item) => ({ id: item.id, playCount: item.playCount }))
        };
      })
    )
    .toEqual({
      likes: ["youtube:e2eLiked"],
      plays: [{ id: "youtube:e2ePlayed", playCount: 7 }]
    });
});

test("mode gabungkan mempertahankan data saat ini", async ({ page }, testInfo) => {
  // Data A yang akan dicadangkan.
  const trackA = await seedLocalTrack(page, "Merge A.wav", "Merge A");
  await page.evaluate(async (id) => {
    window.AM.Library.createPlaylist("Playlist A", [id]);
    await window.AM.Library.setSetting("theme", "light");
    await window.AM.Library.setSetting("volume", 0.42);
    await window.AM.Library.setSetting("shuffle", true);
    await window.AM.Library.setSetting("repeat", "all");
    window.AM.Online.importData(
      {
        likes: [
          {
            id: "youtube:mergeA",
            title: "Merge A Liked",
            artist: "E2E Artist",
            provider: "youtube",
            sourceId: "mergeA",
            duration: 100
          }
        ],
        plays: [
          {
            id: "youtube:mergeAPlay",
            title: "Merge A Played",
            artist: "E2E Artist",
            provider: "youtube",
            sourceId: "mergeAPlay",
            duration: 100,
            playCount: 3,
            lastPlayedAt: 100
          }
        ]
      },
      { mode: "replace" }
    );
  }, trackA);

  const { backupPath, backup } = await exportBackup(page, testInfo, "merge-backup.json");
  expect(backup.library.tracks.map((track) => track.id)).toEqual([trackA]);
  expect(backup.online.likes.map((item) => item.id)).toContain("youtube:mergeA");

  // Ganti isi perangkat dengan data B.
  await page.evaluate(async () => {
    await window.AM.Library.clearLibrary();
    window.AM.Online.importData({ likes: [], plays: [] }, { mode: "replace" });
    await window.AM.Library.setSetting("theme", "dark");
    await window.AM.Library.setSetting("volume", 0.7);
    await window.AM.Library.setSetting("shuffle", false);
    await window.AM.Library.setSetting("repeat", "off");
  });

  const trackB = await seedLocalTrack(page, "Merge B.wav", "Merge B");
  await page.evaluate(async (id) => {
    window.AM.Library.createPlaylist("Playlist B", [id]);
    window.AM.Online.importData(
      {
        likes: [
          {
            id: "youtube:mergeB",
            title: "Merge B Liked",
            artist: "E2E Artist",
            provider: "youtube",
            sourceId: "mergeB",
            duration: 200
          },
          // Duplikat id yang juga ada di cadangan: tidak boleh muncul dua kali.
          {
            id: "youtube:mergeA",
            title: "Merge A Liked",
            artist: "E2E Artist",
            provider: "youtube",
            sourceId: "mergeA",
            duration: 100
          }
        ],
        plays: [
          {
            id: "youtube:mergeBPlay",
            title: "Merge B Played",
            artist: "E2E Artist",
            provider: "youtube",
            sourceId: "mergeBPlay",
            duration: 200,
            playCount: 5,
            lastPlayedAt: 200
          },
          // Statistik lama untuk id yang sama: nilai terbesar yang dipakai.
          {
            id: "youtube:mergeAPlay",
            title: "Merge A Played",
            artist: "E2E Artist",
            provider: "youtube",
            sourceId: "mergeAPlay",
            duration: 100,
            playCount: 1,
            lastPlayedAt: 50
          }
        ]
      },
      { mode: "merge" }
    );
  }, trackB);

  await expect
    .poll(() => page.evaluate(() => window.AM.Library.state.tracks.length))
    .toBe(1);
  await expect
    .poll(() =>
      page.evaluate(() => window.AM.Library.state.playlists[0] && window.AM.Library.state.playlists[0].name)
    )
    .toBe("Playlist B");

  // Impor mode Gabungkan.
  await page.setInputFiles("#backupInput", backupPath);
  await expect
    .poll(() => readModalTitle(page))
    .toMatch(/Pulihkan cadangan|Restore backup/);
  await page.locator(".modal-layer .modal").last().locator(".modal__foot .btn").nth(1).click();

  await expect(
    page.locator(".toast", { hasText: /Backup merged|Cadangan digabungkan/ })
  ).toBeVisible({ timeout: 20 * 1000 });

  // Kedua koleksi tetap ada.
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.AM.Library.state.tracks
          .map((track) => ({
            id: track.id,
            title: track.title,
            missingFile: !!track.missingFile
          }))
          .sort((a, b) => a.title.localeCompare(b.title))
      )
    )
    .toEqual([
      { id: trackA, title: "Merge A", missingFile: true },
      { id: trackB, title: "Merge B", missingFile: false }
    ]);

  await expect
    .poll(() =>
      page.evaluate(() =>
        window.AM.Library.state.playlists
          .map((playlist) => ({ name: playlist.name, trackIds: playlist.trackIds }))
          .sort((a, b) => a.name.localeCompare(b.name))
      )
    )
    .toEqual([
      { name: "Playlist A", trackIds: [trackA] },
      { name: "Playlist B", trackIds: [trackB] }
    ]);

  // Pengaturan saat ini tidak ditimpa oleh mode gabungkan.
  await expect
    .poll(() =>
      page.evaluate(() => ({
        theme: window.AM.Library.getSetting("theme", null),
        volume: window.AM.Library.getSetting("volume", null),
        shuffle: window.AM.Library.getSetting("shuffle", null),
        repeat: window.AM.Library.getSetting("repeat", null)
      }))
    )
    .toEqual({ theme: "dark", volume: 0.7, shuffle: false, repeat: "off" });

  // Lagu suka tidak duplikat; statistik memakai nilai terbesar.
  await expect
    .poll(() =>
      page.evaluate(() => {
        const data = window.AM.Online.exportData();
        return {
          likes: data.likes.map((item) => item.id).sort(),
          plays: data.plays
            .map((item) => ({ id: item.id, playCount: item.playCount }))
            .sort((a, b) => a.id.localeCompare(b.id))
        };
      })
    )
    .toEqual({
      likes: ["youtube:mergeA", "youtube:mergeB"],
      plays: [
        { id: "youtube:mergeAPlay", playCount: 3 },
        { id: "youtube:mergeBPlay", playCount: 5 }
      ]
    });

  // Setelah muat ulang, dua lagu tetap ada dan hanya lagu A yang kehilangan audio.
  await page.goto("/songs");
  await waitForApp(page);
  await expect(page.locator(".track-row")).toHaveCount(2);
  await expect(page.locator(".track-row__badge")).toHaveCount(1);
  await expect(page.locator(".track-row__badge")).toHaveText(/File audio belum ada|Audio file missing/);
});
