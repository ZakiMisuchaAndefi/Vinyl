// SPDX-License-Identifier: GPL-3.0-or-later
/*
 * Smoke test desktop (manual, bukan CI):
 *   npm run smoke:desktop
 *
 * Memvalidasi bahwa aplikasi Electron benar-benar membuka jendela, memuat
 * halaman dari server lokal, mengekspos preload yang aman, dan API health
 * memakai engine proxy. Tidak memutar audio dan tidak membutuhkan internet.
 */

"use strict";

const http = require("node:http");
const path = require("node:path");
const { _electron: electron } = require("playwright");

const ROOT = path.join(__dirname, "..");
const PORT = 41730;
const BASE = "http://127.0.0.1:" + PORT;

function requestHost(host) {
  return new Promise(function (resolve, reject) {
    const req = http.request(
      BASE + "/api/health",
      { method: "GET", headers: { Host: host } },
      function (res) {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", function (chunk) {
          body += chunk;
        });
        res.on("end", function () {
          resolve({ status: res.statusCode, body });
        });
      }
    );
    req.on("error", reject);
    req.setTimeout(5000, function () {
      req.destroy(new Error("timeout"));
    });
    req.end();
  });
}

// Playwright kadang tidak menangkap jendela pertama bila BrowserWindow dibuat
// sebelum instrumentasinya terpasang. Itu race di harness, bukan kegagalan
// aplikasi: jendela tetap ada dan memuat halaman (terverifikasi lewat judul
// jendela proses). Bila terjadi, minta main process memuat ulang jendela yang
// sudah ada supaya Playwright menangkapnya, lalu lanjutkan pemeriksaan normal.
async function firstPage(app) {
  try {
    return await app.firstWindow({ timeout: 15000 });
  } catch (error) {
    const triggered = await app
      .evaluate(
        function ({ BrowserWindow }, url) {
          const windows = BrowserWindow.getAllWindows();
          if (!windows.length) return false;
          windows[0].loadURL(url);
          return true;
        },
        BASE + "/"
      )
      .catch(function () {
        return false;
      });
    if (!triggered) throw error;
    return app.firstWindow({ timeout: 30000 });
  }
}

async function main() {
  let app = null;
  try {
    app = await electron.launch({
      args: ["."],
      cwd: ROOT,
      env: Object.assign({}, process.env, {
        ELECTRON_DISABLE_SECURITY_WARNINGS: "true"
      })
    });

    const page = await firstPage(app);
    await page.waitForLoadState("domcontentloaded");
    await page.waitForFunction(
      function () {
        return !!(window.AM && window.AM.Player);
      },
      null,
      { timeout: 30000 }
    );

    const info = await page.evaluate(function () {
      return {
        url: location.href,
        title: document.title,
        hasDesktopBridge: !!(
          window.vinylDesktop && window.vinylDesktop.isDesktop === true
        ),
        version: window.vinylDesktop ? window.vinylDesktop.version : "",
        hasNodeRequire: typeof window.require === "function",
        hasProcess: typeof window.process !== "undefined",
        hasPlayer: !!(window.AM && window.AM.Player),
        hasViews: !!(window.AM && window.AM.Views)
      };
    });

    if (!/^http:\/\/127\.0\.0\.1:41730\//.test(info.url)) {
      throw new Error("URL jendela bukan server lokal: " + info.url);
    }
    if (!info.hasDesktopBridge) throw new Error("preload vinylDesktop tidak tersedia");
    if (info.hasNodeRequire || info.hasProcess) {
      throw new Error("jendela masih mengekspos Node ke halaman");
    }
    if (!info.hasPlayer || !info.hasViews) {
      throw new Error("modul AM.Player/AM.Views tidak termuat");
    }

    const health = await fetch(BASE + "/api/health");
    const healthBody = await health.json();
    if (health.status !== 200 || healthBody.engine !== "proxy") {
      throw new Error(
        "health tidak memakai proxy: " + health.status + " " + JSON.stringify(healthBody)
      );
    }

    const index = await fetch(BASE + "/index.html");
    const csp = index.headers.get("content-security-policy") || "";
    if (index.status !== 200) throw new Error("index.html tidak tersedia");
    if (index.headers.get("x-frame-options") !== "DENY") {
      throw new Error("X-Frame-Options bukan DENY");
    }
    if (!/default-src 'self'/.test(csp) || !/frame-src https:\/\/www\.youtube\.com/.test(csp)) {
      throw new Error("CSP tidak sesuai: " + csp);
    }

    const rejected = await requestHost("evil.example");
    if (rejected.status !== 421) {
      throw new Error("Host asing tidak ditolak: " + rejected.status);
    }

    console.log("smoke desktop: ok");
    console.log("  url        : " + info.url);
    console.log("  title      : " + info.title);
    console.log("  versi      : " + info.version);
    console.log("  health     : " + healthBody.engine);
    console.log("  csp        : ada, XFO DENY");
    console.log("  host asing : 421");
  } finally {
    if (app) {
      await app.close().catch(function () {});
    }
  }
}

main().catch(function (error) {
  console.error("smoke desktop: gagal");
  console.error(error && error.stack ? error.stack : error);
  process.exitCode = 1;
});
