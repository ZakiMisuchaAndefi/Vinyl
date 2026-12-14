// SPDX-License-Identifier: GPL-3.0-or-later
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const SOURCES = [
  "js/module-manifest.js",
  "js/module-permissions.js",
  "js/module-prompt.js"
].map(function (file) {
  return { file: file, source: fs.readFileSync(path.join(ROOT, file), "utf8") };
});

function boot() {
  const window = {};
  const sandbox = { window: window, console: console };
  vm.createContext(sandbox);
  SOURCES.forEach(function (entry) {
    vm.runInContext(entry.source, sandbox, { filename: entry.file });
  });
  return window.AM;
}

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

function manifest(overrides) {
  return Object.assign(
    {
      schemaVersion: 1,
      id: "acme.prompt",
      name: "Prompt Uji",
      version: "1.2.3",
      apiVersion: "^1.0.0",
      publisher: { id: "acme", name: "Acme Records", trust: "community" },
      type: ["integration"],
      entry: "dist/index.js",
      capabilities: ["ui.panel"],
      permissions: [
        { name: "library.read", reason: "Menampilkan rekomendasi." },
        { name: "network", scopes: ["api.example.com", "cdn.example.com"], reason: "Mengambil katalog." },
        { name: "storage.module", reason: "Menyimpan preferensi." }
      ],
      platforms: ["web"],
      license: "MIT",
      checksum: { algorithm: "sha256", value: "a".repeat(64) }
    },
    overrides || {}
  );
}

function grantedAll(AM) {
  let grants = AM.ModulePermissions.emptyGrants(manifest());
  [
    ["library.read", []],
    ["network", ["api.example.com", "cdn.example.com"]],
    ["storage.module", []]
  ].forEach(function (entry) {
    const outcome = AM.ModulePermissions.grant(manifest(), grants, entry[0], entry[1]);
    assert.equal(outcome.ok, true, entry[0]);
    grants = outcome.grants;
  });
  return grants;
}

function fakeInput(name, checked) {
  return {
    checked: checked !== false,
    getAttribute: function (attribute) {
      return attribute === "data-permission-name" ? name : null;
    }
  };
}

function fakeModal(inputs) {
  const appended = [];
  const doc = {
    createDocumentFragment: function () {
      return {
        children: appended,
        appendChild: function (item) {
          appended.push(item);
        }
      };
    }
  };
  const modal = {
    el: {
      ownerDocument: doc,
      querySelectorAll: function () {
        return inputs;
      }
    },
    closed: 0,
    footer: null,
    onClose: null,
    setFooter: function (footer) {
      modal.footer = footer;
    },
    close: function () {
      modal.closed += 1;
      if (typeof modal.onClose === "function") modal.onClose();
    }
  };
  return modal;
}

test("describe memakai label, risiko, dan status permission", function () {
  const AM = boot();
  const described = AM.ModulePrompt.describe(manifest(), null);
  assert.ok(described);
  assert.equal(described.module.id, "acme.prompt");
  assert.equal(described.module.name, "Prompt Uji");
  assert.equal(described.module.publisher, "Acme Records");
  assert.equal(described.complete, false);
  assert.deepEqual(plain(described.pending), ["library.read", "network", "storage.module"]);
  assert.deepEqual(plain(described.highRisk), ["network"]);

  const network = described.permissions.find(function (entry) {
    return entry.name === "network";
  });
  assert.equal(network.label, "Akses jaringan");
  assert.equal(network.risk, "high");
  assert.deepEqual(plain(network.scopes), ["api.example.com", "cdn.example.com"]);
  assert.equal(network.grantedScopes.length, 0);

  const storage = described.permissions.find(function (entry) {
    return entry.name === "storage.module";
  });
  assert.equal(storage.risk, "low");
  assert.equal(storage.label, "Simpan data modul");
});

test("describe menandai lengkap saat semua permission sudah diberikan", function () {
  const AM = boot();
  const described = AM.ModulePrompt.describe(manifest(), grantedAll(AM));
  assert.equal(described.complete, true);
  assert.deepEqual(plain(described.pending), []);
  described.permissions.forEach(function (entry) {
    assert.equal(entry.status, "granted", entry.name);
  });
});

test("describe mengembalikan null untuk manifest tanpa id", function () {
  const AM = boot();
  assert.equal(AM.ModulePrompt.describe(null, null), null);
  assert.equal(AM.ModulePrompt.describe({}, null), null);
});

test("grantsFor hanya memberi permission yang dipilih", function () {
  const AM = boot();
  const grants = AM.ModulePrompt.grantsFor(manifest(), ["library.read", "network"]);
  assert.deepEqual(plain(grants.permissions["library.read"]), { scopes: [] });
  assert.deepEqual(plain(grants.permissions.network), {
    scopes: ["api.example.com", "cdn.example.com"]
  });
  assert.equal(grants.permissions["storage.module"], undefined);
  assert.equal(grants.moduleId, "acme.prompt");
});

test("grantsFor memakai domain deklarasi, bukan masukan pemanggil", function () {
  const AM = boot();
  const grants = AM.ModulePrompt.grantsFor(manifest(), ["network", "evil.example.net"]);
  assert.deepEqual(plain(grants.permissions.network), {
    scopes: ["api.example.com", "cdn.example.com"]
  });
  assert.equal(grants.permissions["evil.example.net"], undefined);
});

test("grantsFor tanpa pilihan menghasilkan grant kosong", function () {
  const AM = boot();
  const grants = AM.ModulePrompt.grantsFor(manifest(), []);
  assert.equal(grants.moduleId, "acme.prompt");
  assert.deepEqual(plain(grants.permissions), {});
});

test("grantsFor menolak manifest tanpa id dan API permission", function () {
  const AM = boot();
  assert.equal(AM.ModulePrompt.grantsFor({}, ["network"]), null);
  const saved = AM.ModulePermissions;
  delete AM.ModulePermissions;
  try {
    assert.equal(AM.ModulePrompt.grantsFor(manifest(), ["network"]), null);
  } finally {
    AM.ModulePermissions = saved;
  }
});

test("open tanpa UI langsung mengembalikan batal", async function () {
  const AM = boot();
  const result = await AM.ModulePrompt.open({ manifest: manifest() });
  assert.equal(result.confirmed, false);
  assert.equal(result.grants, null);
});

test("open menyetujui permission tercentang", async function () {
  const AM = boot();
  const inputs = [fakeInput("library.read"), fakeInput("network")];
  const modal = fakeModal(inputs);
  const captured = [];
  const UI = {
    openModal: function (options) {
      captured.push(options);
      modal.onClose = options.onClose;
      return modal;
    },
    makeButton: function (label, options) {
      return { label: label, options: options };
    }
  };
  const result = AM.ModulePrompt.open({
    manifest: manifest(),
    grants: AM.ModulePermissions.emptyGrants(manifest()),
    UI: UI
  });
  assert.equal(captured.length, 1);
  assert.match(captured[0].body, /Akses jaringan/);
  assert.match(captured[0].body, /api\.example\.com/);
  assert.equal(modal.footer.children.length, 2);

  // Tombol utama adalah elemen kedua pada footer.
  const confirmButton = modal.footer.children[1];
  assert.equal(confirmButton.label, "Setujui & pasang");
  confirmButton.options.onClick();
  const outcome = await result;
  assert.equal(outcome.confirmed, true);
  assert.deepEqual(plain(outcome.permissions), ["library.read", "network"]);
  assert.deepEqual(plain(outcome.grants.permissions.network.scopes), [
    "api.example.com",
    "cdn.example.com"
  ]);
  assert.equal(outcome.grants.permissions["storage.module"], undefined);
  assert.equal(modal.closed, 1);
});

test("open menolak tombol pasang bila kunci penanda tangan belum dicentang", async function () {
  const AM = boot();
  const modal = fakeModal([]);
  const trustBox = {
    checked: false,
    focused: false,
    focus: function () {
      trustBox.focused = true;
    }
  };
  const error = { hidden: true };
  modal.el.querySelector = function (selector) {
    if (selector === "[data-signature-trust]") return trustBox;
    if (selector === "[data-signature-error]") return error;
    return null;
  };
  const UI = {
    openModal: function (options) {
      modal.onClose = options.onClose;
      return modal;
    },
    makeButton: function (label, options) {
      return { label: label, options: options };
    }
  };
  const result = AM.ModulePrompt.open({
    manifest: manifest(),
    grants: AM.ModulePermissions.emptyGrants(manifest()),
    UI: UI,
    signature: {
      algorithmLabel: "ECDSA P-256",
      keyId: "test-key",
      fingerprint: "a".repeat(64),
      trusted: false
    }
  });

  const confirmButton = modal.footer.children[1];
  confirmButton.options.onClick();
  await Promise.resolve();
  assert.equal(error.hidden, false);
  assert.equal(trustBox.focused, true);
  assert.equal(modal.closed, 0);

  trustBox.checked = true;
  confirmButton.options.onClick();
  const outcome = await result;
  assert.equal(outcome.confirmed, true);
  assert.equal(outcome.trustKey, true);
  assert.equal(modal.closed, 1);
});

test("open membatalkan tanpa mengubah grant", async function () {
  const AM = boot();
  const modal = fakeModal([]);
  const existing = AM.ModulePermissions.emptyGrants(manifest());
  const UI = {
    openModal: function (options) {
      modal.onClose = options.onClose;
      return modal;
    },
    makeButton: function (label, options) {
      return { label: label, options: options };
    }
  };
  const result = AM.ModulePrompt.open({
    manifest: manifest(),
    grants: existing,
    UI: UI
  });
  const cancelButton = modal.footer.children[0];
  assert.equal(cancelButton.label, "Batal");
  cancelButton.options.onClick();
  const outcome = await result;
  assert.equal(outcome.confirmed, false);
  assert.equal(outcome.grants, existing);
  assert.deepEqual(plain(outcome.permissions), ["library.read", "network", "storage.module"]);
});
