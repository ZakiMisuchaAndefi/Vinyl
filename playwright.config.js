// SPDX-License-Identifier: GPL-3.0-or-later
/* ==========================================================================
   playwright.config.js — konfigurasi test E2E Vinyl.
   ========================================================================== */

"use strict";

const { defineConfig, devices } = require("@playwright/test");

const PORT = 4173;
const BASE_URL = "http://127.0.0.1:" + PORT;

module.exports = defineConfig({
  testDir: "./test/e2e",
  testMatch: "**/*.spec.js",
  timeout: 60 * 1000,
  expect: {
    timeout: 10 * 1000
  },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI
    ? [["github"], ["html", { open: "never" }]]
    : [["list"]],
  use: {
    baseURL: BASE_URL,
    serviceWorkers: "block",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "off"
  },
  webServer: {
    command: "node test/e2e/server.js",
    url: BASE_URL + "/",
    reuseExistingServer: !process.env.CI,
    timeout: 30 * 1000,
    env: {
      HOST: "127.0.0.1",
      PORT: String(PORT)
    }
  },
  projects: [
    {
      name: "chromium",
      use: Object.assign({}, devices["Desktop Chrome"])
    }
  ]
});
