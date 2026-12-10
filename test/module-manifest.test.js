// SPDX-License-Identifier: GPL-3.0-or-later
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const SOURCE = fs.readFileSync(
  path.join(ROOT, "js", "module-manifest.js"),
  "utf8"
);

function boot() {
  const window = {};
  const sandbox = { window, console };
  vm.createContext(sandbox);
  vm.runInContext(SOURCE, sandbox, { filename: "js/module-manifest.js" });
  return window.AM.ModuleManifest;
}

function base(overrides) {
  return Object.assign(
    {
      schemaVersion: 1,
      id: "acme.source",
      name: "Acme Source",
      version: "1.2.3",
      apiVersion: "^1.0.0",
      publisher: { id: "acme", name: "Acme", trust: "verified" },
      type: ["source"],
      entry: "dist/index.js",
      capabilities: ["search.online"],
      permissions: [
        { name: "network", scopes: ["api.example.com"], reason: "Cari lagu." },
        { name: "player.read", reason: "Baca status pemutar." }
      ],
      platforms: ["web", "desktop"],
      license: "MIT",
      repository: "https://example.com/acme/source",
      checksum: { algorithm: "sha256", value: "a".repeat(64) }
    },
    overrides || {}
  );
}

function fields(result) {
  return Array.from(result.errors, function (error) {
    return error.field;
  });
}

test("manifest valid diterima dan field asing dibuang", function () {
  const manifest = boot();
  const raw = base();
  raw.unexpected = "ignore me";
  const result = manifest.validateManifest(raw);
  assert.equal(result.valid, true);
  assert.equal(result.errors.length, 0);
  assert.equal(result.manifest.id, "acme.source");
  assert.equal("unexpected" in result.manifest, false);
  assert.deepEqual(Array.from(result.manifest.type), ["source"]);
  assert.equal(result.manifest.permissions[0].scopes[0], "api.example.com");
});

test("manifest bukan objek ditolak", function () {
  const manifest = boot();
  for (const value of [null, undefined, [], "text", 3]) {
    const result = manifest.validateManifest(value);
    assert.equal(result.valid, false);
    assert.equal(result.manifest, null);
    assert.equal(result.errors.length, 1);
    assert.equal(result.errors[0].field, "");
  }
});

test("field wajib yang kosong dilaporkan sekaligus", function () {
  const manifest = boot();
  const result = manifest.validateManifest({});
  assert.equal(result.valid, false);
  const found = fields(result);
  [
    "schemaVersion",
    "id",
    "name",
    "version",
    "apiVersion",
    "publisher",
    "type",
    "platforms",
    "entry",
    "license"
  ].forEach(function (field) {
    assert.ok(found.indexOf(field) >= 0, "field " + field + " harus dilaporkan");
  });
});

test("schemaVersion harus angka skema saat ini", function () {
  const manifest = boot();
  const result = manifest.validateManifest(base({ schemaVersion: 2 }));
  assert.equal(result.valid, false);
  assert.deepEqual(fields(result), ["schemaVersion"]);
});

test("id menolak huruf besar, path traversal, dan panjang berlebih", function () {
  const manifest = boot();
  for (const id of ["Acme.Source", "acme..source", "../source", "a", "-acme", "acme/"]) {
    const result = manifest.validateManifest(base({ id: id }));
    assert.equal(result.valid, false, id + " seharusnya ditolak");
  }
  const tooLong = "a".repeat(66);
  assert.equal(manifest.validateManifest(base({ id: tooLong })).valid, false);
});

test("entry harus path relatif yang aman", function () {
  const manifest = boot();
  for (const entry of [
    "/dist/index.js",
    "\\dist\\index.js",
    "../index.js",
    "dist/../index.js",
    "dist//index.js",
    "dist/index.js\0",
    ""
  ]) {
    const result = manifest.validateManifest(base({ entry: entry }));
    assert.equal(result.valid, false, entry + " seharusnya ditolak");
  }
  assert.equal(manifest.validateManifest(base({ entry: "lib/a-b_c.js" })).valid, true);
});

test("publisher wajib lengkap dan trust dibatasi", function () {
  const manifest = boot();
  assert.deepEqual(fields(manifest.validateManifest(base({ publisher: null }))), ["publisher"]);
  assert.deepEqual(
    fields(manifest.validateManifest(base({ publisher: { id: "x", name: "X", trust: "root" } }))),
    ["publisher.trust"]
  );
  for (const trust of ["official", "verified", "community"]) {
    const publisher = { id: "acme", name: "Acme", trust: trust };
    assert.equal(manifest.validateManifest(base({ publisher: publisher })).valid, true, trust);
  }
});

test("type dan platforms memakai whitelist dan membuang duplikat", function () {
  const manifest = boot();
  const ok = manifest.validateManifest(
    base({ type: ["source", "source", "lyrics"], platforms: ["web", "web"] })
  );
  assert.equal(ok.valid, true);
  assert.deepEqual(Array.from(ok.manifest.type), ["source", "lyrics"]);
  assert.deepEqual(Array.from(ok.manifest.platforms), ["web"]);

  const bad = manifest.validateManifest(base({ type: ["source", "malware"], platforms: [] }));
  assert.equal(bad.valid, false);
  assert.deepEqual(fields(bad), ["type[1]", "platforms"]);
});

test("capabilities menolak nama yang tidak berpola", function () {
  const manifest = boot();
  const ok = manifest.validateManifest(base({ capabilities: ["search.online", "lyrics.sync"] }));
  assert.equal(ok.valid, true);
  assert.deepEqual(Array.from(ok.manifest.capabilities), ["search.online", "lyrics.sync"]);

  for (const capability of ["Search.online", "search", "search..online", "search.online!"]) {
    assert.equal(
      manifest.validateManifest(base({ capabilities: [capability] })).valid,
      false,
      capability
    );
  }
});

test("permission network wajib bawa domain valid", function () {
  const manifest = boot();
  const missing = manifest.validateManifest(
    base({ permissions: [{ name: "network", reason: "Cari lagu." }] })
  );
  assert.equal(missing.valid, false);
  assert.deepEqual(fields(missing), ["permissions[0].scopes"]);

  const badHost = manifest.validateManifest(
    base({ permissions: [{ name: "network", scopes: ["https://api.example.com/x"], reason: "Cari." }] })
  );
  assert.equal(badHost.valid, false);
  assert.deepEqual(fields(badHost), ["permissions[0].scopes[0]"]);

  const ok = manifest.validateManifest(
    base({ permissions: [{ name: "network", scopes: ["API.Example.com:8443"], reason: "Cari." }] })
  );
  assert.equal(ok.valid, true);
  assert.equal(ok.manifest.permissions[0].scopes[0], "api.example.com:8443");
});

test("permission non-domain menolak scopes dan wajib alasan", function () {
  const manifest = boot();
  const scoped = manifest.validateManifest(
    base({ permissions: [{ name: "player.read", scopes: ["a.com"], reason: "Baca." }] })
  );
  assert.deepEqual(fields(scoped), ["permissions[0].scopes"]);

  const noReason = manifest.validateManifest(
    base({ permissions: [{ name: "player.read" }] })
  );
  assert.deepEqual(fields(noReason), ["permissions[0].reason"]);

  const unknown = manifest.validateManifest(
    base({ permissions: [{ name: "root.access", reason: "Semua." }] })
  );
  assert.deepEqual(fields(unknown), ["permissions[0].name"]);

  const duplicate = manifest.validateManifest(
    base({
      permissions: [
        { name: "player.read", reason: "Satu." },
        { name: "player.read", reason: "Dua." }
      ]
    })
  );
  assert.deepEqual(fields(duplicate), ["permissions[1].name"]);
});

test("validateManifest idempoten pada hasil normalisasi", function () {
  const manifest = boot();
  const once = manifest.validateManifest(base({ repository: undefined }));
  assert.equal(once.valid, true);
  const twice = manifest.validateManifest(once.manifest);
  assert.equal(twice.valid, true, JSON.stringify(twice.errors));
  assert.deepEqual(twice.manifest, once.manifest);

  const withRepo = manifest.validateManifest(base());
  const again = manifest.validateManifest(withRepo.manifest);
  assert.equal(again.valid, true, JSON.stringify(again.errors));
  assert.deepEqual(again.manifest, withRepo.manifest);

  const emptyScopes = manifest.validateManifest(
    base({ permissions: [{ name: "player.read", scopes: [], reason: "Baca." }] })
  );
  assert.equal(emptyScopes.valid, true, JSON.stringify(emptyScopes.errors));
});

test("checksum hanya sha256 atau sha512 dengan panjang tepat", function () {
  const manifest = boot();
  assert.equal(
    manifest.validateManifest(base({ checksum: { algorithm: "sha512", value: "b".repeat(128) } })).valid,
    true
  );
  assert.equal(
    manifest.validateManifest(base({ checksum: { algorithm: "md5", value: "c".repeat(32) } })).valid,
    false
  );
  assert.equal(
    manifest.validateManifest(base({ checksum: { algorithm: "sha256", value: "d".repeat(63) } })).valid,
    false
  );
  assert.equal(manifest.validateManifest(base({ checksum: null })).valid, true);
});

test("repository harus URL http atau https", function () {
  const manifest = boot();
  assert.equal(manifest.validateManifest(base({ repository: undefined })).valid, true);
  for (const repository of ["ftp://example.com/x", "example.com/x", "javascript:alert(1)"]) {
    assert.equal(manifest.validateManifest(base({ repository: repository })).valid, false, repository);
  }
});

test("semver membandingkan prerelease sesuai aturan", function () {
  const manifest = boot();
  const parsed = manifest.parseSemver("1.2.3-beta.2+build.5");
  assert.deepEqual(
    Object.assign({}, parsed),
    { major: 1, minor: 2, patch: 3, prerelease: "beta.2" }
  );
  assert.equal(manifest.parseSemver("1.2"), null);
  assert.equal(manifest.parseSemver("01.2.3"), null);

  const asc = [
    "1.0.0-alpha",
    "1.0.0-alpha.1",
    "1.0.0-alpha.beta",
    "1.0.0-beta",
    "1.0.0-beta.2",
    "1.0.0-beta.11",
    "1.0.0-rc.1",
    "1.0.0"
  ];
  for (let index = 1; index < asc.length; index += 1) {
    const prev = manifest.parseSemver(asc[index - 1]);
    const next = manifest.parseSemver(asc[index]);
    assert.equal(manifest.compareSemver(prev, next), -1, asc[index - 1] + " < " + asc[index]);
    assert.equal(manifest.compareSemver(next, prev), 1);
  }
  const same = manifest.parseSemver("1.0.0");
  assert.equal(manifest.compareSemver(same, same), 0);
});

test("rentang semver mendukung caret, tilde, comparator, dan alternatif", function () {
  const manifest = boot();
  assert.equal(manifest.isValidRange("^1.0.0"), true);
  assert.equal(manifest.isValidRange(">=1.2.0 <2.0.0"), true);
  assert.equal(manifest.isValidRange("1.0.0 || ^2.0.0"), true);
  assert.equal(manifest.isValidRange("*"), true);
  assert.equal(manifest.isValidRange("1.x"), false);
  assert.equal(manifest.isValidRange(""), false);

  assert.equal(manifest.satisfies("1.4.0", "^1.2.0"), true);
  assert.equal(manifest.satisfies("2.0.0", "^1.2.0"), false);
  assert.equal(manifest.satisfies("0.2.9", "^0.2.3"), true);
  assert.equal(manifest.satisfies("0.3.0", "^0.2.3"), false);
  assert.equal(manifest.satisfies("1.2.9", "~1.2.3"), true);
  assert.equal(manifest.satisfies("1.3.0", "~1.2.3"), false);
  assert.equal(manifest.satisfies("1.5.0", ">=1.2.0 <2.0.0"), true);
  assert.equal(manifest.satisfies("2.0.0", ">=1.2.0 <2.0.0"), false);
  assert.equal(manifest.satisfies("3.1.0", "1.0.0 || ^3.0.0"), true);
  assert.equal(manifest.satisfies("any", "*"), false);
});

test("isCompatible memakai versi host terhadap apiVersion manifest", function () {
  const manifest = boot();
  assert.equal(manifest.isCompatible({ apiVersion: "^1.0.0" }, "1.9.0"), true);
  assert.equal(manifest.isCompatible({ apiVersion: "^1.0.0" }, "2.0.0"), false);
  assert.equal(manifest.isCompatible({ apiVersion: "^1.0.0" }), true);
  assert.equal(manifest.isCompatible({ apiVersion: "not-a-range" }, "1.0.0"), false);
  assert.equal(manifest.isCompatible(null, "1.0.0"), false);
});
