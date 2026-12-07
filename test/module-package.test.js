// SPDX-License-Identifier: GPL-3.0-or-later
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const MANIFEST_SOURCE = fs.readFileSync(
  path.join(ROOT, "js", "module-manifest.js"),
  "utf8"
);
const PACKAGE_SOURCE = fs.readFileSync(
  path.join(ROOT, "js", "module-package.js"),
  "utf8"
);

function boot() {
  const window = {};
  const sandbox = { window, console };
  vm.createContext(sandbox);
  vm.runInContext(MANIFEST_SOURCE, sandbox, { filename: "js/module-manifest.js" });
  vm.runInContext(PACKAGE_SOURCE, sandbox, { filename: "js/module-package.js" });
  return { manifest: window.AM.ModuleManifest, pkg: window.AM.ModulePackage };
}

function manifest(overrides) {
  return Object.assign(
    {
      schemaVersion: 1,
      id: "acme.source",
      name: "Acme Source",
      version: "1.0.0",
      apiVersion: "^1.0.0",
      publisher: { id: "acme", name: "Acme", trust: "community" },
      type: ["source"],
      entry: "dist/index.js",
      capabilities: ["search.online"],
      permissions: [{ name: "network", scopes: ["api.example.com"], reason: "Cari lagu." }],
      platforms: ["web"],
      license: "MIT",
      checksum: { algorithm: "sha256", value: "a".repeat(64) }
    },
    overrides || {}
  );
}

function files(overrides) {
  return [
    { path: "dist/index.js", size: 100, compressedSize: 50 },
    { path: "dist/helper.js", size: 200, compressedSize: 80 },
    { path: "assets/icon.png", size: 1024, compressedSize: 900 }
  ].concat(overrides || []);
}

function base(overrides) {
  return Object.assign({ manifest: manifest(), files: files() }, overrides || {});
}

function fields(result) {
  return Array.from(result.errors, function (error) {
    return error.field;
  });
}

test("paket valid mengembalikan ringkasan berkas dan manifest", function () {
  const { pkg } = boot();
  const result = pkg.validatePackage(
    base({
      files: files([{ path: "dist/", kind: "directory", size: 0 }])
    })
  );
  assert.equal(result.valid, true);
  assert.equal(result.errors.length, 0);
  assert.equal(result.package.entry, "dist/index.js");
  assert.equal(result.package.fileCount, 3);
  assert.equal(result.package.directoryCount, 1);
  assert.equal(result.package.totalBytes, 1324);
  assert.equal(result.package.manifest.id, "acme.source");
});

test("input bukan objek atau daftar kosong ditolak", function () {
  const { pkg } = boot();
  for (const value of [null, undefined, [], "paket"]) {
    const result = pkg.validatePackage(value);
    assert.equal(result.valid, false);
    assert.equal(result.package, null);
    assert.deepEqual(fields(result), [""]);
  }
  const empty = pkg.validatePackage(base({ files: [] }));
  assert.deepEqual(fields(empty), ["files"]);
});

test("path tidak aman ditolak satu per satu", function () {
  const { pkg } = boot();
  const unsafe = [
    "/etc/passwd",
    "C:/Windows/system32",
    "dist\\index.js",
    "dist/../secret.js",
    "../secret.js",
    "dist//index.js",
    "./dist/index.js",
    "dist/index.js\0",
    "dist/na\u0001me.js",
    "dist/index.js.",
    "dist/index.js ",
    "dist/file:stream",
    "dist/na?me.js",
    "dist/na*me.js"
  ];
  for (const value of unsafe) {
    const result = pkg.validatePackage(
      base({ files: [{ path: value, size: 1, compressedSize: 1 }] })
    );
    assert.equal(result.valid, false, value + " seharusnya ditolak");
  }
});

test("path terlalu panjang dan terlalu dalam ditolak", function () {
  const { pkg } = boot();
  const long = "d/" + "a".repeat(220) + ".js";
  const deep = Array.from({ length: 20 }, function (_, index) {
    return "d" + index;
  }).join("/") + "/index.js";
  for (const value of [long, deep]) {
    const result = pkg.validatePackage(
      base({ files: [{ path: value, size: 1, compressedSize: 1 }] })
    );
    assert.equal(result.valid, false, value.slice(0, 20));
  }
});

test("path ganda dan benturan huruf besar/kecil ditolak", function () {
  const { pkg } = boot();
  const exact = pkg.validatePackage(
    base({
      files: [
        { path: "dist/index.js", size: 1, compressedSize: 1 },
        { path: "dist/index.js", size: 2, compressedSize: 1 }
      ]
    })
  );
  assert.equal(exact.valid, false);
  assert.ok(fields(exact).indexOf("files[1].path") >= 0);

  const folded = pkg.validatePackage(
    base({
      files: [
        { path: "dist/Index.js", size: 1, compressedSize: 1 },
        { path: "dist/index.js", size: 2, compressedSize: 1 }
      ]
    })
  );
  assert.equal(folded.valid, false);
  assert.ok(fields(folded).indexOf("files[1].path") >= 0);
});

test("symlink dan jenis entri asing ditolak", function () {
  const { pkg } = boot();
  const symlink = pkg.validatePackage(
    base({ files: files([{ path: "dist/link.js", kind: "symlink", size: 0 }]) })
  );
  assert.equal(symlink.valid, false);
  assert.deepEqual(fields(symlink), ["files[3].link"]);

  const linkField = pkg.validatePackage(
    base({ files: files([{ path: "dist/link.js", size: 1, link: "C:/Windows" }]) })
  );
  assert.equal(linkField.valid, false);
  assert.deepEqual(fields(linkField), ["files[3].link"]);

  const unknown = pkg.validatePackage(
    base({ files: files([{ path: "dist/x.js", kind: "hardlink", size: 1 }]) })
  );
  assert.equal(unknown.valid, false);
  assert.deepEqual(fields(unknown), ["files[3].kind"]);
});

test("direktori tidak boleh membawa ukuran berkas", function () {
  const { pkg } = boot();
  const result = pkg.validatePackage(
    base({ files: files([{ path: "dist/", kind: "directory", size: 10 }]) })
  );
  assert.equal(result.valid, false);
  assert.deepEqual(fields(result), ["files[3].size"]);
});

test("ukuran berkas harus bilangan bulat dan di bawah batas", function () {
  const { pkg } = boot();
  for (const size of [-1, 1.5, NaN, Infinity, pkg.LIMITS.maxFileBytes + 1]) {
    const result = pkg.validatePackage(
      base({ files: files([{ path: "dist/big.js", size: size, compressedSize: 1 }]) })
    );
    assert.equal(result.valid, false, String(size));
  }
  const ok = pkg.validatePackage(
    base({
      files: files([
        {
          path: "dist/big.js",
          size: pkg.LIMITS.maxFileBytes,
          compressedSize: pkg.LIMITS.maxFileBytes
        }
      ])
    })
  );
  assert.equal(ok.valid, true);
});

test("batas jumlah berkas dan total ukuran bisa diatur", function () {
  const { pkg } = boot();
  const many = pkg.validatePackage(
    base({
      files: [
        { path: "a.js", size: 1, compressedSize: 1 },
        { path: "b.js", size: 1, compressedSize: 1 }
      ],
      limits: { maxFiles: 1 }
    })
  );
  assert.equal(many.valid, false);
  assert.ok(fields(many).indexOf("files") >= 0);

  const total = pkg.validatePackage(
    base({
      files: [
        { path: "dist/index.js", size: 100, compressedSize: 50 },
        { path: "dist/helper.js", size: 200, compressedSize: 80 }
      ],
      limits: { maxTotalBytes: 150 }
    })
  );
  assert.equal(total.valid, false);
  assert.ok(fields(total).indexOf("files") >= 0);

  const invalidLimit = pkg.validatePackage(
    base({ limits: { maxFiles: -5, maxFileBytes: "besar" } })
  );
  assert.equal(invalidLimit.valid, true, "batas tidak valid diabaikan");
});

test("rasio kompresi ekstrem ditolak", function () {
  const { pkg } = boot();
  const result = pkg.validatePackage(
    base({ files: files([{ path: "bomb.bin", size: 1024 * 1024, compressedSize: 10 }]) })
  );
  assert.equal(result.valid, false);
  assert.ok(fields(result).indexOf("files[3].size") >= 0);

  const zero = pkg.validatePackage(
    base({ files: files([{ path: "bomb.bin", size: 10, compressedSize: 0 }]) })
  );
  assert.equal(zero.valid, false);
  assert.deepEqual(fields(zero), ["files[3].compressedSize"]);
});

test("entry point wajib ada dan bukan direktori", function () {
  const { pkg } = boot();
  const missing = pkg.validatePackage(
    base({ files: [{ path: "dist/other.js", size: 1, compressedSize: 1 }] })
  );
  assert.equal(missing.valid, false);
  assert.ok(fields(missing).indexOf("manifest.entry") >= 0);
  assert.ok(fields(missing).indexOf("manifest.checksum") < 0);

  const asDirectory = pkg.validatePackage(
    base({
      files: [
        { path: "dist/index.js", kind: "directory", size: 0 },
        { path: "dist/other.js", size: 1, compressedSize: 1 }
      ]
    })
  );
  assert.equal(asDirectory.valid, false);
  assert.ok(fields(asDirectory).indexOf("manifest.entry") >= 0);
});

test("manifest tidak valid diteruskan sebagai error bersarang", function () {
  const { pkg } = boot();
  const result = pkg.validatePackage(
    base({ manifest: manifest({ schemaVersion: 9, id: "Bad Id" }) })
  );
  assert.equal(result.valid, false);
  assert.equal(result.package, null);
  const found = fields(result);
  assert.ok(found.indexOf("manifest") >= 0);
  assert.ok(found.indexOf("manifest.schemaVersion") >= 0);
  assert.ok(found.indexOf("manifest.id") >= 0);
});

test("paket tanpa checksum ditolak untuk instalasi manual", function () {
  const { pkg } = boot();
  const result = pkg.validatePackage(base({ manifest: manifest({ checksum: undefined }) }));
  assert.equal(result.valid, false);
  assert.deepEqual(fields(result), ["manifest.checksum"]);
});

test("safePath mengekspos pemeriksaan path dengan batas bawaan", function () {
  const { pkg } = boot();
  assert.deepEqual(
    Object.assign({}, pkg.safePath("dist/index.js")),
    { ok: true, path: "dist/index.js", directory: false }
  );
  assert.equal(pkg.safePath("dist/").directory, true);
  assert.equal(pkg.safePath("../x").ok, false);
  assert.equal(pkg.safePath("").ok, false);
});
