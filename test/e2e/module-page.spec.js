// SPDX-License-Identifier: GPL-3.0-or-later
/* ==========================================================================
   module-page.spec.js — E2E halaman modul komunitas (Phase 3).

   Skenario nyata:
   1. Buka /modules dan pasang folder modul lewat input webkitdirectory.
   2. Setujui dialog izin; kartu modul muncul dari registry IndexedDB.
   3. Aktifkan modul (sandbox iframe), lalu nonaktifkan.
   4. Muat ulang halaman dan pastikan modul tetap terdaftar.
   5. Ubah izin, lalu copot modul lewat dialog konfirmasi.
   ========================================================================== */

"use strict";

const path = require("node:path");
const { test, expect } = require("@playwright/test");

const FIXTURE = path.join(__dirname, "fixtures", "module-install");
const MODULE_ID = "acme.e2e-page";

async function waitApp(page) {
  await page.waitForFunction(function () {
    return (
      window.AM &&
      window.AM.ModulePage &&
      window.AM.ModuleRegistry &&
      typeof window.AM.ModulePage.mount === "function"
    );
  });
}

async function openApp(page) {
  await page.goto("/");
  await waitApp(page);
  // Teks sumber modul berbahasa Indonesia; kunci bahasa agar label stabil.
  await page.evaluate(function () {
    if (window.AM.I18n && typeof window.AM.I18n.setLanguage === "function") {
      window.AM.I18n.setLanguage("id");
    }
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

test("halaman modul memasang, mengaktifkan, mengubah izin, dan mencopot modul", async function ({ page }) {
  await openApp(page);
  await dismissOnboarding(page);

  await page.goto("/modules");
  await expect(page.getByRole("heading", { name: "Modul", exact: true })).toBeVisible();
  await expect(page.getByText("Belum ada modul")).toBeVisible();

  // Pilih folder nyata; input webkitdirectory mengisi webkitRelativePath.
  await page.locator("[data-module-install]").setInputFiles(FIXTURE);

  const dialog = page.getByRole("dialog", { name: "Setujui izin modul" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("Modul E2E Folder");
  await expect(dialog).toContainText("Baca perpustakaan");
  await dialog.getByRole("button", { name: "Setujui & pasang" }).click();
  await expect(dialog).toHaveCount(0);

  const card = page.locator('[data-module-card="' + MODULE_ID + '"]');
  await expect(card).toBeVisible();
  await expect(card).toContainText("Modul E2E Folder");
  await expect(card).toContainText("Acme Records");

  // Aktifkan: runtime membuat satu iframe sandbox dan record menjadi ready.
  await card.getByRole("button", { name: "Aktifkan" }).click();
  await expect(card.locator(".module-status")).toHaveText("Aktif");
  await expect(page.locator('iframe[sandbox="allow-scripts"]')).toHaveCount(1);

  // Nyalakan auto-start, lalu nonaktifkan modul untuk menguji pemulihan.
  const autoButton = card.getByRole("button", { name: "Mulai otomatis" });
  await expect(autoButton).toHaveAttribute("aria-pressed", "false");
  await autoButton.click();
  await expect(card.getByRole("button", { name: "Mulai otomatis" })).toHaveAttribute(
    "aria-pressed",
    "true"
  );

  await card.getByRole("button", { name: "Nonaktifkan" }).click();
  await expect(card.locator(".module-status")).toHaveText("Nonaktif");
  await expect(page.locator('iframe[sandbox="allow-scripts"]')).toHaveCount(0);

  // Muat ulang: modul tetap terdaftar dan auto-start menjalankannya kembali.
  await page.reload();
  await waitApp(page);
  const reloaded = page.locator('[data-module-card="' + MODULE_ID + '"]');
  await expect(reloaded).toBeVisible();
  await expect(reloaded.locator(".module-status")).toHaveText("Aktif");
  await expect(page.locator('iframe[sandbox="allow-scripts"]')).toHaveCount(1);

  // Ubah izin lewat dialog yang sama; runtime aktif dihentikan lebih dulu.
  await reloaded.getByRole("button", { name: "Izin" }).click();
  const editDialog = page.getByRole("dialog", { name: "Setujui izin modul" });
  await expect(editDialog).toBeVisible();
  await editDialog.getByRole("button", { name: "Setujui & pasang" }).click();
  await expect(editDialog).toHaveCount(0);
  await expect(reloaded.locator(".module-status")).toHaveText("Nonaktif");

  // Matikan auto-start agar preferensi ikut teruji.
  await reloaded.getByRole("button", { name: "Mulai otomatis" }).click();
  await expect(reloaded.getByRole("button", { name: "Mulai otomatis" })).toHaveAttribute(
    "aria-pressed",
    "false"
  );

  // Copot modul: dialog konfirmasi lalu kartu dan record hilang.
  await reloaded.getByRole("button", { name: "Hapus" }).click();
  const confirm = page.getByRole("dialog", { name: "Hapus modul?" });
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: "Hapus modul" }).click();
  await expect(page.locator('[data-module-card="' + MODULE_ID + '"]')).toHaveCount(0);
  await expect(page.getByText("Belum ada modul")).toBeVisible();
});
