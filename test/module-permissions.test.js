// SPDX-License-Identifier: GPL-3.0-or-later
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const SOURCE = fs.readFileSync(
  path.join(ROOT, "js", "module-permissions.js"),
  "utf8"
);

function boot() {
  const window = {};
  const sandbox = { window, console };
  vm.createContext(sandbox);
  vm.runInContext(SOURCE, sandbox, { filename: "js/module-permissions.js" });
  return window.AM.ModulePermissions;
}

function manifest(overrides) {
  return Object.assign(
    {
      id: "acme.source",
      permissions: [
        { name: "network", scopes: ["api.example.com", "cdn.example.com"], reason: "Cari lagu." },
        { name: "player.read", reason: "Baca status pemutar." }
      ]
    },
    overrides || {}
  );
}

function grantAll(perms, moduleManifest) {
  const base = moduleManifest || manifest();
  let grants = perms.emptyGrants(base);
  const network = perms.grant(base, grants, "network", [
    "api.example.com",
    "cdn.example.com"
  ]);
  assert.equal(network.ok, true);
  grants = network.grants;
  grants = perms.grant(base, grants, "player.read").grants;
  return grants;
}

test("emptyGrants menyimpan id modul dan belum memberi permission", function () {
  const perms = boot();
  const grants = perms.emptyGrants(manifest());
  assert.equal(grants.moduleId, "acme.source");
  assert.deepEqual(Object.keys(grants.permissions), []);
});

test("normalizeGrants membuang permission asing dan scope di luar manifest", function () {
  const perms = boot();
  const result = perms.normalizeGrants(manifest(), {
    moduleId: "acme.source",
    permissions: {
      network: { scopes: ["API.Example.com", "evil.example.net", "api.example.com"] },
      "player.read": { scopes: ["ignored"] },
      "library.read": { scopes: [] },
      unknown: { scopes: [] }
    }
  });
  assert.deepEqual(Array.from(result.permissions.network.scopes), ["api.example.com"]);
  assert.deepEqual(Array.from(result.permissions["player.read"].scopes), []);
  assert.equal("library.read" in result.permissions, false);
  assert.equal("unknown" in result.permissions, false);
});

test("normalizeGrants menolak grant dari modul lain dan data rusak", function () {
  const perms = boot();
  const other = perms.normalizeGrants(manifest(), {
    moduleId: "other.module",
    permissions: { "player.read": {} }
  });
  assert.deepEqual(Object.keys(other.permissions), []);
  for (const value of [null, undefined, [], "x", 3]) {
    assert.deepEqual(Object.keys(perms.normalizeGrants(manifest(), value).permissions), []);
  }
});

test("grant network menambah scope dan menggabungkan grant lama", function () {
  const perms = boot();
  const base = perms.emptyGrants(manifest());
  const first = perms.grant(manifest(), base, "network", ["api.example.com"]);
  assert.equal(first.ok, true);
  assert.deepEqual(Array.from(first.grants.permissions.network.scopes), ["api.example.com"]);
  assert.equal(Object.keys(base.permissions).length, 0, "input tidak dimutasi");

  const second = perms.grant(manifest(), first.grants, "network", ["cdn.example.com"]);
  assert.deepEqual(
    Array.from(second.grants.permissions.network.scopes),
    ["api.example.com", "cdn.example.com"]
  );
});

test("grant network menolak scope yang tidak dideklarasikan atau kosong", function () {
  const perms = boot();
  const base = perms.emptyGrants(manifest());
  const unknown = perms.grant(base, undefined, "network", ["evil.example.net"]);
  assert.equal(unknown.ok, false);
  assert.equal(unknown.errors.length, 1);
  assert.deepEqual(Object.keys(unknown.grants.permissions), []);

  const empty = perms.grant(base, undefined, "network", []);
  assert.equal(empty.ok, false);

  const missing = perms.grant(base, undefined, "root.access", []);
  assert.equal(missing.ok, false);
});

test("grant non-jaringan tidak menerima scope", function () {
  const perms = boot();
  const base = perms.emptyGrants(manifest());
  const scoped = perms.grant(manifest(), base, "player.read", ["api.example.com"]);
  assert.equal(scoped.ok, false);
  assert.match(scoped.errors[0], /tidak memakai domain/);

  const ok = perms.grant(manifest(), base, "player.read");
  assert.equal(ok.ok, true);
  assert.deepEqual(Array.from(ok.grants.permissions["player.read"].scopes), []);
});

test("revoke menghapus satu permission tanpa mengubah input", function () {
  const perms = boot();
  const grants = grantAll(perms);
  const next = perms.revoke(manifest(), grants, "network");
  assert.equal("network" in next.permissions, false);
  assert.equal("player.read" in next.permissions, true);
  assert.equal("network" in grants.permissions, true);
});

test("check menolak permission yang tidak dideklarasikan", function () {
  const perms = boot();
  const result = perms.check(manifest(), perms.emptyGrants(manifest()), {
    name: "root.access"
  });
  assert.equal(result.allowed, false);
  assert.equal(result.code, perms.CODES.NOT_DECLARED);
});

test("check network menolak scope yang tidak dideklarasikan, belum disetujui, lalu mengizinkan", function () {
  const perms = boot();
  const base = perms.emptyGrants(manifest());

  const undeclared = perms.check(manifest(), base, {
    name: "network",
    scope: "evil.example.net"
  });
  assert.equal(undeclared.code, perms.CODES.SCOPE_NOT_DECLARED);

  const notGranted = perms.check(manifest(), base, {
    name: "network",
    scope: "api.example.com"
  });
  assert.equal(notGranted.code, perms.CODES.SCOPE_NOT_GRANTED);

  const grants = perms.grant(manifest(), base, "network", ["api.example.com"]).grants;
  const allowed = perms.check(manifest(), grants, {
    name: "network",
    scope: "api.example.com"
  });
  assert.equal(allowed.allowed, true);
  assert.equal(allowed.code, perms.CODES.ALLOWED);
  assert.equal(allowed.scope, "api.example.com");

  const otherScope = perms.check(manifest(), grants, {
    name: "network",
    scope: "cdn.example.com"
  });
  assert.equal(otherScope.code, perms.CODES.SCOPE_NOT_GRANTED);
});

test("check network menerima URL penuh dan menormalkan host", function () {
  const perms = boot();
  const grants = perms.grant(manifest(), undefined, "network", ["api.example.com"]).grants;
  const result = perms.check(manifest(), grants, {
    name: "network",
    scope: "https://user:pass@API.Example.com:8443/path?q=1"
  });
  assert.equal(result.allowed, false, "port berbeda tidak otomatis cocok");
  assert.equal(result.code, perms.CODES.SCOPE_NOT_DECLARED);

  const plain = perms.check(manifest(), grants, {
    name: "network",
    scope: "https://API.Example.com/music"
  });
  assert.equal(plain.allowed, true);
  assert.equal(plain.scope, "api.example.com");
});

test("check non-jaringan butuh grant dan menolak scope", function () {
  const perms = boot();
  const base = perms.emptyGrants(manifest());
  const denied = perms.check(manifest(), base, { name: "player.read" });
  assert.equal(denied.code, perms.CODES.NOT_GRANTED);

  const scoped = perms.check(manifest(), base, {
    name: "player.read",
    scope: "api.example.com"
  });
  assert.equal(scoped.code, perms.CODES.INVALID);

  const grants = perms.grant(manifest(), base, "player.read").grants;
  assert.equal(perms.check(manifest(), grants, { name: "player.read" }).allowed, true);
});

test("check menolak permintaan rusak dan grant yang dimanipulasi", function () {
  const perms = boot();
  for (const request of [null, undefined, {}, { name: "" }, "network"]) {
    assert.equal(perms.check(manifest(), undefined, request).code, perms.CODES.INVALID);
  }
  const tampered = {
    moduleId: "acme.source",
    permissions: {
      network: { scopes: ["evil.example.net"] },
      "player.read": {}
    }
  };
  const result = perms.check(manifest(), tampered, {
    name: "network",
    scope: "evil.example.net"
  });
  assert.equal(result.code, perms.CODES.SCOPE_NOT_DECLARED);
});

test("summary melaporkan pending, partial, dan granted", function () {
  const perms = boot();
  const base = perms.emptyGrants(manifest());
  assert.deepEqual(
    Array.from(perms.summary(manifest(), base)).map(function (entry) {
      return entry.status;
    }),
    ["pending", "pending"]
  );

  const partial = perms.grant(manifest(), base, "network", ["api.example.com"]).grants;
  const statuses = Array.from(perms.summary(manifest(), partial)).map(function (entry) {
    return entry.status;
  });
  assert.deepEqual(statuses, ["partial", "pending"]);

  const full = grantAll(perms);
  assert.deepEqual(
    Array.from(perms.summary(manifest(), full)).map(function (entry) {
      return entry.status;
    }),
    ["granted", "granted"]
  );
  assert.equal(perms.isComplete(manifest(), full), true);
  assert.deepEqual(Array.from(perms.pendingPermissions(manifest(), full)), []);
});

test("isComplete menangani modul tanpa permission dan permission belum lengkap", function () {
  const perms = boot();
  assert.equal(perms.isComplete({ id: "x", permissions: [] }, undefined), true);
  const partial = perms.grant(manifest(), undefined, "network", ["api.example.com"]).grants;
  assert.equal(perms.isComplete(manifest(), partial), false);
  const pending = Array.from(perms.pendingPermissions(manifest(), partial));
  assert.deepEqual(pending, ["network", "player.read"]);
});

test("hostOf menormalkan skema, userinfo, port, path, dan titik akhir", function () {
  const perms = boot();
  assert.equal(perms.hostOf("https://API.Example.com:8443/a?b=1"), "api.example.com:8443");
  assert.equal(perms.hostOf("//cdn.example.com/x"), "cdn.example.com");
  assert.equal(perms.hostOf("user@api.example.com"), "api.example.com");
  assert.equal(perms.hostOf("api.example.com."), "api.example.com");
  assert.equal(perms.hostOf(""), "");
  assert.equal(perms.hostOf("  API.EXAMPLE.COM/path  "), "api.example.com");
});
