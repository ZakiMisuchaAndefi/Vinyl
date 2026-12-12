// SPDX-License-Identifier: GPL-3.0-or-later
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const zlib = require("node:zlib");

const ROOT = path.join(__dirname, "..");
const SOURCE = fs.readFileSync(path.join(ROOT, "js", "module-archive.js"), "utf8");

function boot() {
  const window = {};
  const sandbox = {
    window: window,
    console: console,
    TextDecoder: TextDecoder,
    TextEncoder: TextEncoder,
    DecompressionStream: DecompressionStream,
    URL: URL,
    AbortController: AbortController,
    Response: Response,
    setTimeout: setTimeout,
    clearTimeout: clearTimeout
  };
  vm.createContext(sandbox);
  vm.runInContext(SOURCE, sandbox, { filename: "js/module-archive.js" });
  return window.AM;
}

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

// Penulis ZIP minimal untuk pengujian: local header + central directory + EOCD.
function makeZip(entries) {
  const locals = [];
  const central = [];
  let offset = 0;
  entries.forEach(function (entry) {
    const name = Buffer.from(entry.name, "utf8");
    const data = Buffer.isBuffer(entry.data)
      ? entry.data
      : Buffer.from(entry.data == null ? "" : entry.data, "utf8");
    const method = entry.method == null ? 8 : entry.method;
    const compressed = method === 8 ? zlib.deflateRawSync(data) : data;
    const crc = crc32(data);
    const flags = entry.flags || 0;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(method, 8);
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
    header.writeUInt16LE(flags, 8);
    header.writeUInt16LE(method, 10);
    header.writeUInt32LE(crc, 16);
    header.writeUInt32LE(compressed.length, 20);
    header.writeUInt32LE(data.length, 24);
    header.writeUInt16LE(name.length, 28);
    header.writeUInt16LE(0, 30);
    header.writeUInt16LE(0, 32);
    header.writeUInt16LE(0, 34);
    header.writeUInt16LE(0, 36);
    header.writeUInt32LE(entry.externalAttributes || 0, 38);
    header.writeUInt32LE(offset, 42);
    central.push(header, name);

    offset += local.length + name.length + compressed.length;
  });

  const localPart = Buffer.concat(locals);
  const centralPart = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralPart.length, 12);
  eocd.writeUInt32LE(localPart.length, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([localPart, centralPart, eocd]);
}

const MANIFEST = JSON.stringify({
  schemaVersion: 1,
  id: "acme.zip",
  name: "Modul ZIP",
  version: "1.0.0",
  apiVersion: "^1.0.0",
  publisher: { id: "acme", name: "Acme", trust: "community" },
  type: ["integration"],
  entry: "dist/index.js",
  platforms: ["web", "desktop"],
  license: "MIT",
  checksum: { algorithm: "sha256", value: "0".repeat(64) }
});

function json(payload, status, headers) {
  return new Response(JSON.stringify(payload), {
    status: status || 200,
    headers: Object.assign({ "content-type": "application/json" }, headers || {})
  });
}

test("readZip mengekstrak manifest dan entry point dari deflate", async function () {
  const AM = boot();
  const zip = makeZip([
    { name: "mod/manifest.json", data: MANIFEST },
    { name: "mod/dist/index.js", data: "export default 42;" },
    { name: "mod/", data: "", method: 0, externalAttributes: 0x10 }
  ]);
  const result = await AM.ModuleArchive.readZip(zip, { name: "contoh.zip" });

  assert.equal(result.ok, true);
  assert.equal(result.files.length, 3);
  assert.equal(result.files.filter(function (entry) {
    return entry.kind === "file";
  }).length, 2);
  assert.equal(result.origin.label, "ZIP · contoh.zip");
  assert.equal(await result.readText("mod/manifest.json"), MANIFEST);
  assert.equal(await result.readText("mod/dist/index.js"), "export default 42;");
});

test("readZip mendukung entry tersimpan tanpa kompresi", async function () {
  const AM = boot();
  const zip = makeZip([
    { name: "manifest.json", data: MANIFEST, method: 0 },
    { name: "index.js", data: "export default 1;", method: 0 }
  ]);
  const result = await AM.ModuleArchive.readZip(zip);
  assert.equal(result.ok, true);
  assert.equal(await result.readText("index.js"), "export default 1;");
});

test("readZip menolak path tidak aman, symlink, enkripsi, dan metode asing", async function () {
  const AM = boot();
  const cases = [
    { entry: { name: "../evil.js", data: "x" }, code: "unsafe-path" },
    {
      entry: { name: "link.js", data: "target", externalAttributes: (0o120777 << 16) >>> 0 },
      code: "symlink"
    },
    { entry: { name: "secret.js", data: "x", flags: 1 }, code: "encrypted" },
    { entry: { name: "bzip.js", data: "x", method: 12 }, code: "unsupported-method" }
  ];
  for (let index = 0; index < cases.length; index += 1) {
    const result = await AM.ModuleArchive.readZip(makeZip([cases[index].entry]));
    assert.equal(result.ok, false, cases[index].code);
    assert.equal(result.code, cases[index].code);
  }
});

test("readZip menolak rasio kompresi berlebihan dan jumlah berkas melebihi batas", async function () {
  const AM = boot();
  const bomb = await AM.ModuleArchive.readZip(
    makeZip([{ name: "big.js", data: Buffer.alloc(1024 * 1024) }])
  );
  assert.equal(bomb.ok, false);
  assert.equal(bomb.code, "bad-ratio");

  const many = await AM.ModuleArchive.readZip(
    makeZip([
      { name: "a.js", data: "a" },
      { name: "b.js", data: "b" }
    ]),
    { limits: { maxFiles: 1 } }
  );
  assert.equal(many.ok, false);
  assert.equal(many.code, "too-many-files");
});

test("readZip menolak ZIP64, arsip terpotong, dan CRC yang tidak cocok", async function () {
  const AM = boot();
  const zip = makeZip([{ name: "a.js", data: "hello" }]);
  const zip64 = Buffer.from(zip);
  zip64.writeUInt16LE(0xffff, zip64.length - 14);
  zip64.writeUInt16LE(0xffff, zip64.length - 12);
  const zip64Result = await AM.ModuleArchive.readZip(zip64);
  assert.equal(zip64Result.ok, false);
  assert.equal(zip64Result.code, "zip64");

  const truncated = await AM.ModuleArchive.readZip(zip.subarray(0, zip.length - 5));
  assert.equal(truncated.ok, false);
  assert.equal(truncated.code, "invalid-zip");

  const stored = makeZip([{ name: "a.js", data: "hello", method: 0 }]);
  const corrupt = Buffer.from(stored);
  corrupt[30 + Buffer.byteLength("a.js")] ^= 0xff;
  const parsed = await AM.ModuleArchive.readZip(corrupt);
  assert.equal(parsed.ok, true);
  await assert.rejects(function () {
    return parsed.readText("a.js");
  }, /CRC/);
});

test("parseGitHubInput menerima URL, bentuk owner/repo, dan subfolder", function () {
  const AM = boot();
  assert.deepEqual(
    JSON.parse(JSON.stringify(AM.ModuleArchive.parseGitHubInput("https://github.com/acme/mod"))),
    { ok: true, owner: "acme", repo: "mod", candidates: [] }
  );
  const short = AM.ModuleArchive.parseGitHubInput("acme/mod#v1.2.3");
  assert.equal(short.ok, true);
  assert.deepEqual(JSON.parse(JSON.stringify(short.candidates)), [
    { ref: "v1.2.3", subdir: "" }
  ]);

  const tree = AM.ModuleArchive.parseGitHubInput(
    "https://github.com/acme/mod/tree/main/src/module"
  );
  assert.equal(tree.ok, true);
  assert.deepEqual(JSON.parse(JSON.stringify(tree.candidates)), [
    { ref: "main/src/module", subdir: "" },
    { ref: "main/src", subdir: "module" },
    { ref: "main", subdir: "src/module" }
  ]);

  assert.equal(AM.ModuleArchive.parseGitHubInput("https://gitlab.com/acme/mod").ok, false);
  assert.equal(AM.ModuleArchive.parseGitHubInput("acme/../mod").ok, false);
});

test("readGitHub membaca metadata, pohon berkas, dan isi dari raw", async function () {
  const AM = boot();
  const calls = [];
  const fetcher = function (url) {
    calls.push(url);
    if (url === "https://api.github.com/repos/acme/mod") {
      return Promise.resolve(json({ default_branch: "main" }));
    }
    if (url.indexOf("/commits/main") >= 0) {
      return Promise.resolve(json({ sha: "abc123" }));
    }
    if (url.indexOf("/git/trees/abc123") >= 0) {
      return Promise.resolve(
        json({
          truncated: false,
          tree: [
            { path: "manifest.json", type: "blob", size: 100 },
            { path: "dist/index.js", type: "blob", size: 20 },
            { path: "dist", type: "tree" }
          ]
        })
      );
    }
    if (url.indexOf("raw.githubusercontent.com/acme/mod/abc123/manifest.json") >= 0) {
      return Promise.resolve(new Response(MANIFEST));
    }
    if (url.indexOf("raw.githubusercontent.com/acme/mod/abc123/dist/index.js") >= 0) {
      return Promise.resolve(new Response("export default 7;"));
    }
    return Promise.reject(new Error("URL tak terduga: " + url));
  };

  const result = await AM.ModuleArchive.readGitHub("https://github.com/acme/mod", {
    fetch: fetcher
  });
  assert.equal(result.ok, true);
  assert.equal(result.origin.type, "github");
  assert.match(result.origin.label, /acme\/mod/);
  assert.deepEqual(
    JSON.parse(
      JSON.stringify(
        result.files.map(function (entry) {
          return entry.path;
        })
      )
    ),
    ["manifest.json", "dist/index.js"]
  );
  assert.equal(await result.readText("manifest.json"), MANIFEST);
  assert.equal(await result.readText("dist/index.js"), "export default 7;");
});

test("readGitHub memilih subfolder dari URL /tree", async function () {
  const AM = boot();
  const calls = [];
  const fetcher = function (url) {
    calls.push(url);
    if (url === "https://api.github.com/repos/acme/mod") {
      return Promise.resolve(json({ default_branch: "main" }));
    }
    if (url.indexOf("/commits/main") >= 0) {
      return Promise.resolve(json({ sha: "abc123" }));
    }
    if (url.indexOf("/git/trees/abc123") >= 0) {
      return Promise.resolve(
        json({
          truncated: false,
          tree: [
            { path: "src/manifest.json", type: "blob", size: 100 },
            { path: "src/index.js", type: "blob", size: 20 }
          ]
        })
      );
    }
    if (url.indexOf("raw.githubusercontent.com/acme/mod/abc123/src/index.js") >= 0) {
      return Promise.resolve(new Response("export default 'sub';"));
    }
    return Promise.reject(new Error("URL tak terduga: " + url));
  };

  const result = await AM.ModuleArchive.readGitHub(
    "https://github.com/acme/mod/tree/main/src",
    { fetch: fetcher }
  );
  assert.equal(result.ok, true);
  assert.deepEqual(
    JSON.parse(
      JSON.stringify(
        result.files.map(function (entry) {
          return entry.path;
        })
      )
    ),
    ["manifest.json", "index.js"]
  );
  assert.equal(result.origin.subdir, "src");
  assert.equal(await result.readText("index.js"), "export default 'sub';");
});

test("readGitHub melaporkan batas permintaan dan pohon yang terpotong", async function () {
  const AM = boot();
  const limited = await AM.ModuleArchive.readGitHub("acme/mod", {
    fetch: function () {
      return Promise.resolve(
        json({ message: "rate limit" }, 403, { "x-ratelimit-remaining": "0" })
      );
    }
  });
  assert.equal(limited.ok, false);
  assert.match(limited.errors[0].message, /Batas permintaan GitHub/);

  const truncated = await AM.ModuleArchive.readGitHub("acme/mod", {
    fetch: function (url) {
      if (url === "https://api.github.com/repos/acme/mod") {
        return Promise.resolve(json({ default_branch: "main" }));
      }
      if (url.indexOf("/commits/main") >= 0) {
        return Promise.resolve(json({ sha: "abc123" }));
      }
      return Promise.resolve(json({ truncated: true, tree: [] }));
    }
  });
  assert.equal(truncated.ok, false);
  assert.equal(truncated.code, "too-large");
});

test("readGitHub menolak berkas yang melebihi batas ukuran", async function () {
  const AM = boot();
  const result = await AM.ModuleArchive.readGitHub("acme/mod", {
    limits: { maxFileBytes: 10 },
    fetch: function (url) {
      if (url === "https://api.github.com/repos/acme/mod") {
        return Promise.resolve(json({ default_branch: "main" }));
      }
      if (url.indexOf("/commits/main") >= 0) {
        return Promise.resolve(json({ sha: "abc123" }));
      }
      return Promise.resolve(
        json({
          truncated: false,
          tree: [{ path: "big.js", type: "blob", size: 11 }]
        })
      );
    }
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, "too-large");
});
