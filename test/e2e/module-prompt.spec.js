// SPDX-License-Identifier: GPL-3.0-or-later
/* ==========================================================================
   module-prompt.spec.js — E2E dialog permission modul (Phase 3).

   Membuka prompt nyata dengan AM.UI, memastikan izin berisiko dan domain
   terlihat, lalu menyetujui hanya sebagian izin dan memeriksa grant hasilnya.
   ========================================================================== */

"use strict";

const { test, expect } = require("@playwright/test");

async function openApp(page) {
  await page.goto("/");
  await page.waitForFunction(function () {
    return (
      window.AM &&
      window.AM.ModulePrompt &&
      window.AM.UI &&
      typeof window.AM.ModulePrompt.open === "function"
    );
  });
}

async function dismissOnboarding(page) {
  const done = await page.evaluate(function () {
    return !!(
      window.AM.Library &&
      typeof window.AM.Library.getSetting === "function" &&
      window.AM.Library.getSetting("onboardingDone", false)
    );
  });
  if (done) return;
  await page.evaluate(function () {
    window.AM.Library.setSetting("onboardingDone", true);
  });
  await page.reload();
  await openApp(page);
}

test("dialog permission menampilkan risiko dan menghormati pilihan pengguna", async function ({ page }) {
  await openApp(page);
  await dismissOnboarding(page);

  await page.evaluate(function () {
    const manifest = {
      id: "acme.prompt",
      name: "Prompt Uji",
      version: "1.2.3",
      publisher: { id: "acme", name: "Acme Records", trust: "community" },
      license: "MIT",
      permissions: [
        { name: "library.read", reason: "Menampilkan rekomendasi." },
        {
          name: "network",
          scopes: ["api.example.com", "cdn.example.com"],
          reason: "Mengambil katalog."
        },
        { name: "storage.module", reason: "Menyimpan preferensi." }
      ]
    };
    window.__prompt = window.AM.ModulePrompt.open({
      manifest: manifest,
      grants: window.AM.ModulePermissions.emptyGrants(manifest)
    }).then(function (result) {
      window.__promptResult = result;
      return result;
    });
  });

  const dialog = page.getByRole("dialog", { name: "Setujui izin modul" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("Prompt Uji");
  await expect(dialog).toContainText("Akses jaringan");
  await expect(dialog).toContainText("api.example.com");
  await expect(dialog).toContainText("Perlu perhatian");

  // Lepas izin penyimpanan; izin lain tetap tercentang.
  const storageRow = dialog.locator('.module-perm[data-permission="storage.module"]');
  await storageRow.locator(".module-perm__check").click();
  await expect(storageRow.locator('input[data-permission-name="storage.module"]')).not.toBeChecked();
  await dialog.getByRole("button", { name: "Setujui & pasang" }).click();

  await page.waitForFunction(function () {
    return !!window.__promptResult;
  });
  await expect(page.locator(".modal-layer")).toHaveCount(0);
  const outcome = await page.evaluate(function () {
    return {
      confirmed: window.__promptResult.confirmed,
      permissions: window.__promptResult.permissions,
      grants: window.__promptResult.grants,
      dialogOpen: !!document.querySelector(".modal-layer")
    };
  });

  expect(outcome.confirmed).toBe(true);
  expect(outcome.permissions.sort()).toEqual(["library.read", "network"]);
  expect(outcome.grants.moduleId).toBe("acme.prompt");
  expect(outcome.grants.permissions["library.read"]).toEqual({ scopes: [] });
  expect(outcome.grants.permissions.network).toEqual({
    scopes: ["api.example.com", "cdn.example.com"]
  });
  expect(outcome.grants.permissions["storage.module"]).toBeUndefined();
  expect(outcome.dialogOpen).toBe(false);
});
