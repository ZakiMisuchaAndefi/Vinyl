// SPDX-License-Identifier: GPL-3.0-or-later
/* ==========================================================================
   module-page.spec.js — E2E halaman modul komunitas (Phase 3).

   Skenario nyata:
   1. Buka /modules dan pasang folder modul lewat input webkitdirectory.
   2. Setujui dialog izin; kartu modul muncul dari registry IndexedDB.
   3. Aktifkan modul (sandbox iframe), lalu nonaktifkan.
   4. Muat ulang halaman dan pastikan modul tetap terdaftar.
   5. Ubah izin, lalu copot modul lewat dialog konfirmasi.
   6. Pasang modul dari berkas ZIP dan pastikan pratinjau isi paket tampil.
   ========================================================================== */

"use strict";

const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");
const vm = require("node:vm");
const nodeCrypto = require("node:crypto");
const { test, expect } = require("@playwright/test");

const FIXTURE = path.join(__dirname, "fixtures", "module-install");
const MODULE_ID = "acme.e2e-page";
const ZIP_ID = "acme.e2e-zip";

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let index = 0; index < buffer.length; index += 1) {
    crc ^= buffer[index];
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildZip(entries) {
  const locals = [];
  const central = [];
  let offset = 0;
  entries.forEach(function (entry) {
    const name = Buffer.from(entry.name, "utf8");
    const data = Buffer.from(entry.data, "utf8");
    const compressed = zlib.deflateRawSync(data);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, name, compressed);

    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02014b50, 0);
    header.writeUInt16LE(0x031e, 4);
    header.writeUInt16LE(20, 6);
    header.writeUInt16LE(0, 8);
    header.writeUInt16LE(8, 10);
    header.writeUInt32LE(crc, 16);
    header.writeUInt32LE(compressed.length, 20);
    header.writeUInt32LE(data.length, 24);
    header.writeUInt16LE(name.length, 28);
    header.writeUInt16LE(0, 30);
    header.writeUInt16LE(0, 32);
    header.writeUInt16LE(0, 34);
    header.writeUInt16LE(0, 36);
    header.writeUInt32LE(0, 38);
    header.writeUInt32LE(offset, 42);
    central.push(header, name);

    offset += local.length + name.length + compressed.length;
  });

  const localPart = Buffer.concat(locals);
  const centralPart = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralPart.length, 12);
  eocd.writeUInt32LE(localPart.length, 16);
  return Buffer.concat([localPart, centralPart, eocd]);
}

function signingTools() {
  const root = path.join(__dirname, "..", "..");
  const window = {};
  const sandbox = { window: window, console: console, crypto: nodeCrypto.webcrypto };
  vm.createContext(sandbox);
  ["js/module-manifest.js", "js/module-signature.js"].forEach(function (file) {
    vm.runInContext(fs.readFileSync(path.join(root, file), "utf8"), sandbox, {
      filename: file
    });
  });
  return window.AM;
}

function signManifest(AM, manifest, source) {
  const normalized = AM.ModuleManifest.validateManifest(manifest);
  if (!normalized.valid) {
    throw new Error("Manifest fixture tidak valid: " + JSON.stringify(normalized.errors));
  }
  const pair = nodeCrypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const publicKey = pair.publicKey
    .export({ type: "spki", format: "der" })
    .toString("base64");
  const payload = AM.ModuleSignature.payloadBytes(normalized.manifest, source);
  const signature = nodeCrypto.sign("sha256", Buffer.from(payload), {
    key: pair.privateKey,
    dsaEncoding: "ieee-p1363"
  });
  return Object.assign({}, normalized.manifest, {
    signature: {
      algorithm: "ecdsa-p256-sha256",
      keyId: "e2e-runtime-2026",
      publicKey: publicKey,
      value: signature.toString("base64"),
      signedAt: "2026-12-14T00:00:00.000Z"
    }
  });
}

function zipFixture() {
  const source = 'export default "zip";';
  const AM = signingTools();
  const manifest = signManifest(
    AM,
    {
      schemaVersion: 1,
      id: ZIP_ID,
      name: "Modul E2E ZIP",
      version: "1.0.0",
      apiVersion: "^1.0.0",
      publisher: { id: "acme", name: "Acme Records", trust: "community" },
      type: ["integration"],
      entry: "dist/index.js",
      capabilities: ["ui.panel"],
      permissions: [
        { name: "library.read", scopes: [], reason: "Menampilkan rekomendasi." }
      ],
      platforms: ["web", "desktop"],
      license: "MIT",
      checksum: {
        algorithm: "sha256",
        value: nodeCrypto.createHash("sha256").update(source, "utf8").digest("hex")
      }
    },
    source
  );
  const buffer = buildZip([
    { name: "modul-e2e/manifest.json", data: JSON.stringify(manifest) },
    { name: "modul-e2e/dist/index.js", data: source }
  ]);
  const file = path.join(__dirname, "..", "..", "test-results", "module-e2e.zip");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, buffer);
  return file;
}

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
  await expect(dialog).toContainText("Tanda tangan paket");
  await dialog.locator("[data-signature-trust]").check();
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

  // Detail: kesehatan runtime, penyimpanan, dan log sesi terlihat.
  await card.getByRole("button", { name: "Detail" }).click();
  const detail = card.locator('[data-module-detail="' + MODULE_ID + '"]');
  await expect(detail).toBeVisible();
  await expect(detail).toContainText("Sehat");
  await expect(detail).toContainText("Modul siap.");
  await expect(detail).toContainText("0 kunci");
  await expect(detail).toContainText("Riwayat");
  await expect(detail).toContainText("dist/index.js");
  const downloadPromise = page.waitForEvent("download");
  await card.getByRole("button", { name: "Ekspor diagnosis" }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(
    /^vinyl-diagnosis-acme\.e2e-page-\d{8}-\d{6}\.txt$/
  );
  const exported = fs.readFileSync(await download.path(), "utf8");
  expect(exported).toContain("acme.e2e-page");
  expect(exported).toContain("Riwayat");
  await card.getByRole("button", { name: "Tutup" }).click();
  await expect(detail).toHaveCount(0);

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

test("halaman modul memasang modul dari berkas ZIP", async function ({ page }) {
  await openApp(page);
  await dismissOnboarding(page);
  await page.goto("/modules");
  await expect(page.getByText("Belum ada modul")).toBeVisible();

  // Tombol GitHub membuka dialog URL tanpa menyentuh jaringan saat dibatalkan.
  await page.getByRole("button", { name: "Pasang GitHub" }).click();
  const githubDialog = page.getByRole("dialog", { name: "Pasang dari GitHub" });
  await expect(githubDialog).toBeVisible();
  await expect(githubDialog).toContainText("URL repositori");
  await githubDialog.getByRole("button", { name: "Batal" }).click();
  await expect(githubDialog).toHaveCount(0);

  const zip = zipFixture();
  await page.locator("[data-module-zip]").setInputFiles(zip);

  const dialog = page.getByRole("dialog", { name: "Setujui izin modul" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("Modul E2E ZIP");
  await expect(dialog).toContainText("Isi paket");
  await expect(dialog).toContainText("ZIP · module-e2e.zip");
  await expect(dialog).toContainText("2 berkas");
  await expect(dialog).toContainText("Tanda tangan paket");
  await dialog.locator("[data-signature-trust]").check();
  await dialog.getByRole("button", { name: "Setujui & pasang" }).click();
  await expect(dialog).toHaveCount(0);

  const card = page.locator('[data-module-card="' + ZIP_ID + '"]');
  await expect(card).toBeVisible();
  await expect(card).toContainText("Modul E2E ZIP");
  await card.getByRole("button", { name: "Aktifkan" }).click();
  await expect(card.locator(".module-status")).toHaveText("Aktif");
  await expect(page.locator('iframe[sandbox="allow-scripts"]')).toHaveCount(1);

  await card.getByRole("button", { name: "Hapus" }).click();
  const confirm = page.getByRole("dialog", { name: "Hapus modul?" });
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: "Hapus modul" }).click();
  await expect(page.locator('[data-module-card="' + ZIP_ID + '"]')).toHaveCount(0);
});
