// SPDX-License-Identifier: GPL-3.0-or-later
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { startServer } = require("../electron/server");

function writeFile(root, relative, content) {
  const target = path.join(root, relative);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
}

function createRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vinyl-server-"));
  writeFile(root, "index.html", "<!doctype html><title>Vinyl test</title>");
  writeFile(root, "manifest.webmanifest", '{"name":"Vinyl"}');
  writeFile(root, "sw.js", 'self.addEventListener("install", () => {});');
  writeFile(root, "css/base.css", "body{color:#000}");
  writeFile(root, "js/app.js", 'console.log("app");');
  writeFile(root, "assets/icon.svg", "<svg></svg>");

  // Berkas yang tidak boleh disajikan.
  writeFile(root, "package.json", '{"secret":"jangan-bocor"}');
  writeFile(root, "server.ps1", "Write-Host rahasia");
  writeFile(root, "docs/audit.md", "# audit");
  writeFile(root, ".git/config", "[core]");
  return root;
}

async function withServer(t, run) {
  const root = createRoot();
  const { server, url } = await startServer({ root: root, port: 0 });
  t.after(function () {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  await run(url);
}

test("server lokal menyajikan berkas aplikasi dan header keamanan", async (t) => {
  await withServer(t, async function (url) {
    const response = await fetch(url + "/index.html");
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /text\/html/);
    assert.equal(response.headers.get("x-frame-options"), "DENY");
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    const csp = response.headers.get("content-security-policy") || "";
    assert.match(csp, /default-src 'self'/);
    assert.match(csp, /script-src 'self' blob: https:\/\/www\.youtube\.com/);
    assert.match(csp, /frame-src https:\/\/www\.youtube\.com/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.doesNotMatch(csp, /script-src[^;]*'unsafe-inline'/);
    assert.match(await response.text(), /Vinyl test/);

    for (const file of ["/css/base.css", "/js/app.js", "/assets/icon.svg", "/sw.js"]) {
      const asset = await fetch(url + file);
      assert.equal(asset.status, 200, file);
    }

    const manifest = await fetch(url + "/manifest.webmanifest");
    assert.equal(manifest.status, 200);
    assert.match(manifest.headers.get("content-type"), /application\/manifest\+json/);
  });
});

test("server lokal menolak berkas di luar whitelist", async (t) => {
  await withServer(t, async function (url) {
    for (const file of [
      "/package.json",
      "/server.ps1",
      "/docs/audit.md",
      "/node_modules/electron/package.json"
    ]) {
      const response = await fetch(url + file);
      assert.equal(response.status, 404, file);
      const body = await response.text();
      assert.doesNotMatch(body, /jangan-bocor|rahasia/, file);
    }

    // Path tanpa ekstensi tetap mendapat fallback SPA, tetapi isinya tidak
    // boleh membocorkan berkas di luar whitelist.
    const hidden = await fetch(url + "/.git/config");
    assert.doesNotMatch(await hidden.text(), /\[core\]/);
  });
});

test("server lokal melayani fallback SPA untuk path bersih", async (t) => {
  await withServer(t, async function (url) {
    for (const route of ["/", "/home", "/settings/data", "/songs"]) {
      const response = await fetch(url + route);
      assert.equal(response.status, 200, route);
      assert.match(await response.text(), /Vinyl test/, route);
    }
  });
});

test("server lokal menolak Host yang bukan loopback", async (t) => {
  await withServer(t, async function (url) {
    const status = await new Promise(function (resolve, reject) {
      const parsed = new URL(url);
      const request = require("node:http").request(
        {
          host: parsed.hostname,
          port: parsed.port,
          method: "GET",
          path: "/index.html",
          headers: { Host: "evil.example" }
        },
        function (response) {
          response.resume();
          response.on("end", function () {
            resolve(response.statusCode);
          });
        }
      );
      request.on("error", reject);
      request.end();
    });
    assert.equal(status, 421);
  });
});

test("server lokal menolak traversal keluar root", async (t) => {
  await withServer(t, async function (url) {
    // Pakai http.request agar path dikirim apa adanya; fetch menormalkan
    // `%2e%2e` sebelum dikirim.
    const status = await new Promise(function (resolve, reject) {
      const parsed = new URL(url);
      const request = require("node:http").request(
        {
          host: parsed.hostname,
          port: parsed.port,
          method: "GET",
          path: "/%2e%2e%2fpackage.json"
        },
        function (response) {
          response.resume();
          response.on("end", function () {
            resolve(response.statusCode);
          });
        }
      );
      request.on("error", reject);
      request.end();
    });
    assert.equal(status, 403);
  });
});
