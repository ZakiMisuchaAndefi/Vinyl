// SPDX-License-Identifier: GPL-3.0-or-later
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const nodeCrypto = require("node:crypto");

const ROOT = path.join(__dirname, "..");

function sha256(value) {
  return nodeCrypto.createHash("sha256").update(value, "utf8").digest("hex");
}

function sha512(value) {
  return nodeCrypto.createHash("sha512").update(value, "utf8").digest("hex");
}
const SOURCES = [
  "js/module-manifest.js",
  "js/module-signature.js",
  "js/module-package.js",
  "js/module-permissions.js",
  "js/module-lifecycle.js",
  "js/module-storage.js",
  "js/module-log.js",
  "js/module-runtime.js",
  "js/module-installer.js",
  "js/module-runtime-manager.js",
  "js/module-trust.js",
  "js/module-prompt.js",
  "js/module-page.js"
].map(function (file) {
  return { file: file, source: fs.readFileSync(path.join(ROOT, file), "utf8") };
});

function boot() {
  const window = {};
  const sandbox = { window: window, console: console, crypto: nodeCrypto.webcrypto };
  vm.createContext(sandbox);
  SOURCES.forEach(function (entry) {
    vm.runInContext(entry.source, sandbox, { filename: entry.file });
  });
  return window.AM;
}

function baseManifest(overrides) {
  return Object.assign(
    {
      schemaVersion: 1,
      id: "acme.page",
      name: "Halaman Uji",
      version: "1.0.0",
      apiVersion: "^1.0.0",
      publisher: { id: "acme", name: "Acme Records", trust: "community" },
      type: ["integration"],
      entry: "dist/index.js",
      capabilities: ["ui.panel"],
      permissions: [],
      platforms: ["web"],
      license: "MIT",
      checksum: { algorithm: "sha256", value: sha256("export default 1;") }
    },
    overrides || {}
  );
}

function moduleOf(AM, overrides) {
  const opts = overrides || {};
  const manifest = AM.ModuleManifest.validateManifest(
    baseManifest(opts.manifest)
  ).manifest;
  let record = AM.ModuleLifecycle.create(manifest.id, { at: 100 });
  record = AM.ModuleLifecycle.transition(record, "validating", { at: 110 }).record;
  record = AM.ModuleLifecycle.transition(
    record,
    opts.state || "installed",
    { at: 120 }
  ).record;
  return {
    id: manifest.id,
    manifest: manifest,
    grants: AM.ModulePermissions.emptyGrants(manifest),
    record: record,
    autoStart: false,
    installedAt: 1000,
    sourceSize: 1536
  };
}

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

function signManifest(AM, manifest, source) {
  const normalized = AM.ModuleManifest.validateManifest(manifest).manifest;
  const pair = nodeCrypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const publicKey = pair.publicKey
    .export({ type: "spki", format: "der" })
    .toString("base64");
  const payload = AM.ModuleSignature.payloadBytes(normalized, source);
  const signature = nodeCrypto.sign("sha256", Buffer.from(payload), {
    key: pair.privateKey,
    dsaEncoding: "ieee-p1363"
  });
  return Object.assign({}, normalized, {
    signature: {
      algorithm: "ecdsa-p256-sha256",
      keyId: "test-key",
      publicKey: publicKey,
      value: signature.toString("base64")
    }
  });
}

function fileEntry(name, relative, content) {
  return {
    name: name,
    webkitRelativePath: relative,
    size: Buffer.byteLength(content),
    text: function () {
      return Promise.resolve(content);
    }
  };
}

function fakeRegistry(initial) {
  const data = new Map();
  (initial || []).forEach(function (module) {
    data.set(module.id, module);
  });
  const registry = {
    data: data,
    list: function () {
      return Promise.resolve({
        ok: true,
        modules: Array.from(data.values()),
        invalid: 0
      });
    },
    get: function (id) {
      return Promise.resolve(
        data.has(id)
          ? { ok: true, module: data.get(id) }
          : { ok: false, code: "not-found", reason: "Modul tidak ditemukan." }
      );
    },
    save: function (input) {
      const module = {
        id: input.manifest.id,
        manifest: input.manifest,
        grants: input.grants,
        record: input.record,
        source: input.source,
        installedAt: 2000,
        updatedAt: 2000
      };
      data.set(module.id, module);
      return Promise.resolve({ ok: true, module: module });
    },
    setGrants: function (id, grants) {
      const module = data.get(id);
      if (!module) return Promise.resolve({ ok: false, reason: "Modul tidak ditemukan." });
      module.grants = grants;
      return Promise.resolve({ ok: true, module: module });
    },
    setAutoStart: function (id, enabled) {
      const module = data.get(id);
      if (!module) return Promise.resolve({ ok: false, reason: "Modul tidak ditemukan." });
      module.autoStart = enabled === true;
      return Promise.resolve({ ok: true, module: module });
    },
    updateRecord: function (record) {
      const module = data.get(record.moduleId);
      if (!module) return Promise.resolve({ ok: false, reason: "Modul tidak ditemukan." });
      module.record = record;
      return Promise.resolve({ ok: true, module: module });
    },
    remove: function (id) {
      data.delete(id);
      return Promise.resolve({ ok: true, removed: true });
    }
  };
  return registry;
}

test("statusOf memetakan state lifecycle ke label yang ramah", function () {
  const AM = boot();
  assert.equal(AM.ModulePage.statusOf({ state: "permission-pending" }, false).label, "Menunggu izin");
  assert.equal(AM.ModulePage.statusOf({ state: "ready" }, true).label, "Aktif");
  assert.equal(AM.ModulePage.statusOf({ state: "disabled" }, false).label, "Nonaktif");
  const failed = AM.ModulePage.statusOf({ state: "failed", error: "gagal boot" }, false);
  assert.equal(failed.tone, "error");
  assert.equal(failed.detail, "gagal boot");
});

test("kartu modul meng-escape teks manifest dan menandai izin berisiko", function () {
  const AM = boot();
  const module = moduleOf(AM, {
    manifest: {
      id: "acme.escape",
      name: '<img src=x onerror="alert(1)">',
      publisher: { id: "acme", name: '<script>alert("x")</script>', trust: "community" }
    }
  });
  module.manifest.permissions = [{ name: "library.read", scopes: [], reason: "Baca." }];
  module.grants = AM.ModulePermissions.emptyGrants(module.manifest);
  const html = AM.ModulePage.cardHTML(module, { active: false, busy: false });
  assert.equal(html.includes("<img src=x"), false);
  assert.equal(html.includes("<script>"), false);
  assert.match(html, /&lt;img src=x/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /module-status--idle/);
  assert.match(html, /module-chip--/);
  assert.match(html, /data-module-action="enable"/);
  assert.match(html, /data-module-action="autostart"/);
  assert.match(html, /aria-pressed="false"/);
  assert.match(html, /Mulai otomatis/);
});

test("daftar kosong menampilkan ajakan memasang modul", function () {
  const AM = boot();
  const html = AM.ModulePage.listHTML({ modules: [], loading: false }, {});
  assert.match(html, /Belum ada modul/);
  assert.match(html, /data-module-action="install"/);
  assert.match(html, /data-module-action="install-zip"/);
  assert.match(html, /data-module-action="install-github"/);
  assert.match(html, /data-module-zip/);
  assert.equal(html.includes("module-card"), false);
});

test("daftar modul menonaktifkan tombol saat sibuk dan menandai yang aktif", function () {
  const AM = boot();
  const module = moduleOf(AM);
  const html = AM.ModulePage.listHTML(
    { modules: [module], loading: false, invalid: 0 },
    { activeIds: new Set([module.id]), busy: new Set([module.id]) }
  );
  assert.match(html, /data-module-action="disable"/);
  assert.match(html, /disabled/);
  assert.match(html, /module-status--ready/);
});

test("pemasangan folder menyimpan record installed setelah izin disetujui", async function () {
  const AM = boot();
  const registry = fakeRegistry();
  let promptCalls = 0;
  const page = AM.ModulePage.create({
    registry: registry,
    backend: memoryBackend(),
    toast: function () {},
    prompt: {
      open: function (input) {
        promptCalls += 1;
        return Promise.resolve({
          confirmed: true,
          grants: AM.ModulePermissions.emptyGrants(input.manifest),
          trustKey: true
        });
      }
    }
  });
  assert.ok(page);

  const manifestText = JSON.stringify(
    signManifest(AM, baseManifest({ id: "acme.folder" }), "export default 1;")
  );
  await page.handleInstall([
    fileEntry("manifest.json", "acme/manifest.json", manifestText),
    fileEntry("index.js", "acme/dist/index.js", "export default 1;")
  ]);

  assert.equal(promptCalls, 1);
  const saved = registry.data.get("acme.folder");
  assert.ok(saved);
  assert.equal(saved.record.state, "installed");
  assert.equal(saved.source, "export default 1;");
});

test("izin yang tidak dipilih menyimpan modul sebagai permission-pending", async function () {
  const AM = boot();
  const registry = fakeRegistry();
  const page = AM.ModulePage.create({
    registry: registry,
    backend: memoryBackend(),
    toast: function () {},
    prompt: {
      open: function (input) {
        return Promise.resolve({
          confirmed: true,
          grants: AM.ModulePermissions.emptyGrants(input.manifest),
          trustKey: true
        });
      }
    }
  });

  const manifest = signManifest(
    AM,
    baseManifest({
      id: "acme.pending",
      permissions: [{ name: "library.read", scopes: [], reason: "Menampilkan rekomendasi." }],
      checksum: { algorithm: "sha256", value: sha256("export default 2;") }
    }),
    "export default 2;"
  );
  await page.handleInstall([
    fileEntry("manifest.json", "pending/manifest.json", JSON.stringify(manifest)),
    fileEntry("index.js", "pending/dist/index.js", "export default 2;")
  ]);

  const saved = registry.data.get("acme.pending");
  assert.ok(saved);
  assert.equal(saved.record.state, "permission-pending");
  assert.deepEqual(plain(saved.grants.permissions), {});
});

test("folder tanpa manifest ditolak dan tidak menyimpan apa pun", async function () {
  const AM = boot();
  const registry = fakeRegistry();
  const page = AM.ModulePage.create({
    registry: registry,
    backend: null,
    toast: function () {}
  });
  await page.handleInstall([fileEntry("index.js", "x/dist/index.js", "export default 1;")]);
  assert.equal(registry.data.size, 0);
  assert.equal(page.state.error, "");
  assert.match(page.state.message, /manifest\.json/);
});

function archiveSource(files, label) {
  const map = new Map(
    files.map(function (entry) {
      return [entry.path, entry.content];
    })
  );
  return {
    ok: true,
    files: files.map(function (entry) {
      return { path: entry.path, kind: "file", size: Buffer.byteLength(entry.content) };
    }),
    origin: { type: "test", label: label },
    readText: function (path) {
      return Promise.resolve(map.get(path));
    }
  };
}

test("pemasangan ZIP memakai pembaca arsip dan menampilkan isi paket", async function () {
  const AM = boot();
  const registry = fakeRegistry();
  let promptInput = null;
  let received = null;
  const manifestText = JSON.stringify(
    signManifest(
      AM,
      baseManifest({
        id: "acme.zip-page",
        name: "Modul ZIP",
        checksum: { algorithm: "sha256", value: sha256("export default 'zip';") }
      }),
      "export default 'zip';"
    )
  );
  const page = AM.ModulePage.create({
    registry: registry,
    backend: memoryBackend(),
    toast: function () {},
    archive: {
      readZip: function (buffer, options) {
        received = { bytes: buffer.byteLength, name: options.name };
        return Promise.resolve(
          archiveSource(
            [
              { path: "paket/manifest.json", content: manifestText },
              { path: "paket/dist/index.js", content: "export default 'zip';" }
            ],
            "ZIP · " + options.name
          )
        );
      }
    },
    prompt: {
      open: function (input) {
        promptInput = input;
        return Promise.resolve({
          confirmed: true,
          grants: AM.ModulePermissions.emptyGrants(input.manifest),
          trustKey: true
        });
      }
    }
  });

  await page.handleZip({
    name: "modul.zip",
    size: 12,
    arrayBuffer: function () {
      return Promise.resolve(new ArrayBuffer(12));
    }
  });

  assert.deepEqual(received, { bytes: 12, name: "modul.zip" });
  assert.equal(registry.data.get("acme.zip-page").source, "export default 'zip';");
  assert.equal(promptInput.package.origin, "ZIP · modul.zip");
  assert.match(promptInput.package.meta, /2 berkas/);
  assert.deepEqual(plain(promptInput.package.files), ["manifest.json", "dist/index.js"]);
});

test("pemasangan GitHub memakai pembaca arsip dan menyimpan entry point", async function () {
  const AM = boot();
  const registry = fakeRegistry();
  let inputSeen = "";
  const manifestText = JSON.stringify(
    signManifest(
      AM,
      baseManifest({
        id: "acme.gh-page",
        name: "Modul GitHub",
        checksum: { algorithm: "sha256", value: sha256("export default 'github';") }
      }),
      "export default 'github';"
    )
  );
  const page = AM.ModulePage.create({
    registry: registry,
    backend: memoryBackend(),
    toast: function () {},
    archive: {
      readGitHub: function (value) {
        inputSeen = value;
        return Promise.resolve(
          archiveSource(
            [
              { path: "manifest.json", content: manifestText },
              { path: "dist/index.js", content: "export default 'github';" }
            ],
            "GitHub · acme/modul"
          )
        );
      }
    },
    prompt: {
      open: function (input) {
        return Promise.resolve({
          confirmed: true,
          grants: AM.ModulePermissions.emptyGrants(input.manifest),
          trustKey: true
        });
      }
    }
  });

  await page.handleGitHub("https://github.com/acme/modul");
  assert.equal(inputSeen, "https://github.com/acme/modul");
  assert.equal(registry.data.get("acme.gh-page").source, "export default 'github';");
});

test("paket tanpa tanda tangan ditolak sebelum izin diminta", async function () {
  const AM = boot();
  const registry = fakeRegistry();
  let promptCalls = 0;
  const page = AM.ModulePage.create({
    registry: registry,
    backend: memoryBackend(),
    toast: function () {},
    prompt: {
      open: function () {
        promptCalls += 1;
        return Promise.resolve({ confirmed: true, grants: {}, trustKey: true });
      }
    }
  });

  await page.handleInstall([
    fileEntry(
      "manifest.json",
      "unsigned/manifest.json",
      JSON.stringify(baseManifest({ id: "acme.unsigned" }))
    ),
    fileEntry("index.js", "unsigned/dist/index.js", "export default 1;")
  ]);

  assert.equal(promptCalls, 0);
  assert.equal(registry.data.size, 0);
  assert.match(page.state.message, /wajib bertanda tangan/i);
});

test("kunci penanda tangan baru disimpan setelah disetujui dan kunci berbeda ditolak", async function () {
  const AM = boot();
  const registry = fakeRegistry();
  const backend = memoryBackend();
  const trust = AM.ModuleTrust.create({ backend: backend });
  let promptCalls = 0;
  const page = AM.ModulePage.create({
    registry: registry,
    backend: backend,
    trust: trust,
    toast: function () {},
    prompt: {
      open: function (input) {
        promptCalls += 1;
        return Promise.resolve({
          confirmed: true,
          grants: AM.ModulePermissions.emptyGrants(input.manifest),
          trustKey: true
        });
      }
    }
  });

  const first = signManifest(
    AM,
    baseManifest({ id: "acme.signed-one" }),
    "export default 1;"
  );
  await page.handleInstall([
    fileEntry("manifest.json", "satu/manifest.json", JSON.stringify(first)),
    fileEntry("index.js", "satu/dist/index.js", "export default 1;")
  ]);
  assert.equal(promptCalls, 1);
  assert.ok(registry.data.get("acme.signed-one"));
  const pinned = trust.lookup("acme");
  assert.ok(pinned);
  assert.equal(pinned.keyId, "test-key");

  // Publisher sama, kunci berbeda: ditolak tanpa meminta izin lagi.
  const second = signManifest(
    AM,
    baseManifest({
      id: "acme.signed-two",
      checksum: { algorithm: "sha256", value: sha256("export default 2;") }
    }),
    "export default 2;"
  );
  await page.handleInstall([
    fileEntry("manifest.json", "dua/manifest.json", JSON.stringify(second)),
    fileEntry("index.js", "dua/dist/index.js", "export default 2;")
  ]);
  assert.equal(promptCalls, 1);
  assert.equal(registry.data.has("acme.signed-two"), false);
  assert.match(page.state.message, /Kunci penanda tangan berbeda/);
});

test("persetujuan kunci yang tidak dicentang membatalkan pemasangan", async function () {
  const AM = boot();
  const registry = fakeRegistry();
  const backend = memoryBackend();
  const trust = AM.ModuleTrust.create({ backend: backend });
  const page = AM.ModulePage.create({
    registry: registry,
    backend: backend,
    trust: trust,
    toast: function () {},
    prompt: {
      open: function (input) {
        return Promise.resolve({
          confirmed: true,
          grants: AM.ModulePermissions.emptyGrants(input.manifest),
          trustKey: false
        });
      }
    }
  });

  const manifest = signManifest(
    AM,
    baseManifest({ id: "acme.no-trust" }),
    "export default 1;"
  );
  await page.handleInstall([
    fileEntry("manifest.json", "tanpa/manifest.json", JSON.stringify(manifest)),
    fileEntry("index.js", "tanpa/dist/index.js", "export default 1;")
  ]);

  assert.equal(registry.data.size, 0);
  assert.equal(trust.lookup("acme"), null);
  assert.match(page.state.message, /belum dipercaya/i);
});

test("detail menampilkan status kunci dan tombol lupakan", function () {
  const AM = boot();
  const module = moduleOf(AM);
  module.manifest.signature = {
    algorithm: "ecdsa-p256-sha256",
    keyId: "test-key",
    publicKey: "PUBLIC",
    value: "SIGNATURE"
  };
  const html = AM.ModulePage.detailHTML(module, {
    signature: {
      present: true,
      algorithmLabel: "ECDSA P-256",
      keyId: "test-key",
      trusted: true,
      pinned: true,
      mismatch: false
    }
  });
  assert.match(html, /ECDSA P-256/);
  assert.match(html, /kunci dipercaya/);
  assert.match(html, /data-module-action="forget-trust"/);
});

test("melupakan kunci publisher menghapus pin tanpa menyentuh modul", async function () {
  const AM = boot();
  const module = moduleOf(AM);
  const registry = fakeRegistry([module]);
  const backend = memoryBackend();
  const trust = AM.ModuleTrust.create({ backend: backend });
  trust.pin("acme", {
    keyId: "test-key",
    publicKey: "PUBLIC",
    fingerprint: "a".repeat(64)
  });
  const page = AM.ModulePage.create({
    registry: registry,
    backend: backend,
    trust: trust,
    toast: function () {},
    confirm: function () {
      return Promise.resolve(true);
    }
  });

  await page.forgetTrust(module.id);
  assert.equal(trust.lookup("acme"), null);
  assert.ok(registry.data.get(module.id));
});

test("diagnosisText merangkum modul, riwayat, dan log tanpa membocorkan source", function () {
  const AM = boot();
  const module = moduleOf(AM);
  module.record.history = [
    { state: "installed", at: 3000, note: "izin <b>ok</b>" },
    { state: "failed", at: 4000, note: "timeout" }
  ];
  const text = AM.ModulePage.diagnosisText(
    module,
    {
      health: { tone: "error", label: "Bermasalah", detail: "timeout sandbox" },
      storage: { keys: 2, usage: 1024, quota: 5 * 1024 * 1024 },
      logs: {
        available: true,
        total: 2,
        entries: [
          { level: "info", at: 5000, message: "mulai" },
          { level: "error", at: 6000, message: "gagal\n  at foo()" }
        ]
      },
      signature: {
        present: true,
        algorithmLabel: "ECDSA P-256",
        keyId: "test-key",
        trusted: true,
        pinned: true
      }
    },
    1700000000000
  );

  assert.match(text, /Vinyl — Diagnosis Modul/);
  assert.match(text, /Modul\s+:\s+acme\.page/);
  assert.match(text, /Publisher\s+:\s+Acme Records \(acme\)/);
  assert.match(text, /Entry\s+:\s+dist\/index\.js/);
  assert.match(text, /Ukuran\s+:\s+1\.5 KiB/);
  assert.match(text, /Bermasalah/);
  assert.match(text, /2 kunci · 1\.0 KiB/);
  assert.match(text, /Tanda tangan: ECDSA P-256 · kunci test-key · kunci dipercaya/);
  assert.match(text, /Riwayat \(2 transisi/);
  assert.match(text, /Gagal — timeout/);
  // Catatan dan log masuk sebagai teks biasa, bukan HTML.
  assert.match(text, /izin <b>ok<\/b>/);
  assert.match(text, /at foo\(\)/);
  assert.match(text, /tidak diunggah/);
  assert.equal(text.indexOf("export default"), -1);
});

test("diagnosisFilename menyanitasi id modul dan memakai waktu lokal", function () {
  const AM = boot();
  const stamp = new Date(2026, 11, 14, 9, 5, 7).getTime();
  assert.equal(
    AM.ModulePage.diagnosisFilename({ id: "Acme/Modul X" }, stamp),
    "vinyl-diagnosis-acme-modul-x-20261214-090507.txt"
  );
});

test("exportDiagnosis menulis berkas teks dan menolak lingkungan tanpa unduhan", async function () {
  const AM = boot();
  const module = moduleOf(AM);
  const registry = fakeRegistry([module]);
  const saved = [];
  const messages = [];
  function toast(message, settings) {
    messages.push({ message: message, settings: settings });
  }
  const page = AM.ModulePage.create({
    registry: registry,
    backend: memoryBackend(),
    toast: toast,
    saveFile: function (name, content) {
      saved.push({ name: name, content: content });
      return true;
    }
  });
  await page.exportDiagnosis(module.id);
  assert.equal(saved.length, 1);
  assert.match(saved[0].name, /^vinyl-diagnosis-acme\.page-\d{8}-\d{6}\.txt$/);
  assert.match(saved[0].content, /acme\.page/);
  assert.match(messages[messages.length - 1].message, /diekspor/);

  const failing = AM.ModulePage.create({
    registry: registry,
    backend: memoryBackend(),
    toast: toast,
    saveFile: function () {
      return false;
    }
  });
  await failing.exportDiagnosis(module.id);
  const last = messages[messages.length - 1];
  assert.match(last.message, /tidak didukung/);
  assert.equal(last.settings.type, "error");
});

test("pembaca arsip yang gagal menampilkan pesan tanpa menyimpan modul", async function () {
  const AM = boot();
  const registry = fakeRegistry();
  const page = AM.ModulePage.create({
    registry: registry,
    backend: null,
    toast: function () {},
    archive: {
      readZip: function () {
        return Promise.resolve({
          ok: false,
          errors: [{ field: "", message: "ZIP rusak." }],
          files: []
        });
      }
    }
  });

  await page.handleZip({
    name: "rusak.zip",
    size: 4,
    arrayBuffer: function () {
      return Promise.resolve(new ArrayBuffer(4));
    }
  });
  assert.equal(registry.data.size, 0);
  assert.match(page.state.message, /ZIP rusak/);
});

function fakeRuntimeFactory(AM) {
  const lifecycle = AM.ModuleLifecycle;
  return function (input) {
    let record = input.record;
    function move(next) {
      const outcome = lifecycle.transition(record, next, {});
      if (outcome.ok) record = outcome.record;
      return outcome;
    }
    return {
      start: function () {
        move("starting");
        move("ready");
        if (typeof input.onChange === "function") input.onChange(record);
        return Promise.resolve({ ok: true, record: record });
      },
      stop: function () {
        move("disabled");
        if (typeof input.onChange === "function") input.onChange(record);
        return { ok: true, record: record };
      },
      get record() {
        return record;
      }
    };
  };
}

test("mengaktifkan dan menonaktifkan modul lewat manager runtime", async function () {
  const AM = boot();
  const module = moduleOf(AM);
  const registry = fakeRegistry([module]);
  const page = AM.ModulePage.create({
    registry: registry,
    backend: null,
    toast: function () {},
    runtimeFactory: fakeRuntimeFactory(AM)
  });
  assert.ok(page);

  await page.enable(module.id);
  assert.equal(page.manager.isActive(module.id), true);
  assert.equal(registry.data.get(module.id).record.state, "ready");
  assert.match(page.state.message, /aktif/);

  await page.disable(module.id);
  assert.equal(page.manager.isActive(module.id), false);
  assert.equal(registry.data.get(module.id).record.state, "disabled");
});

test("tombol mulai otomatis menyimpan preferensi ke registry", async function () {
  const AM = boot();
  const module = moduleOf(AM);
  const registry = fakeRegistry([module]);
  const page = AM.ModulePage.create({
    registry: registry,
    backend: null,
    toast: function () {}
  });

  await page.toggleAutoStart(module.id);
  assert.equal(registry.data.get(module.id).autoStart, true);
  assert.match(page.state.message, /otomatis/);

  await page.toggleAutoStart(module.id);
  assert.equal(registry.data.get(module.id).autoStart, false);
});

test("checksum byte entry point diverifikasi untuk sha256 dan sha512", async function () {
  const AM = boot();
  const source = "export default 'halo';";
  const sha256Result = await AM.ModulePage.verifySourceChecksum(
    { checksum: { algorithm: "sha256", value: sha256(source) } },
    source
  );
  assert.equal(sha256Result.ok, true);
  const sha512Result = await AM.ModulePage.verifySourceChecksum(
    { checksum: { algorithm: "sha512", value: sha512(source) } },
    source
  );
  assert.equal(sha512Result.ok, true);
});

test("checksum yang tidak cocok menolak pemasangan tanpa menyimpan modul", async function () {
  const AM = boot();
  const registry = fakeRegistry();
  let promptCalls = 0;
  const page = AM.ModulePage.create({
    registry: registry,
    backend: null,
    toast: function () {},
    prompt: {
      open: function (input) {
        promptCalls += 1;
        return Promise.resolve({
          confirmed: true,
          grants: AM.ModulePermissions.emptyGrants(input.manifest)
        });
      }
    }
  });

  const manifest = baseManifest({
    id: "acme.badsum",
    checksum: { algorithm: "sha256", value: sha256("isi lain") }
  });
  await page.handleInstall([
    fileEntry("manifest.json", "badsum/manifest.json", JSON.stringify(manifest)),
    fileEntry("index.js", "badsum/dist/index.js", "export default 1;")
  ]);

  assert.equal(promptCalls, 0);
  assert.equal(registry.data.size, 0);
  assert.match(page.state.message, /Checksum entry point tidak cocok/);
});

test("entry point dengan impor relatif atau paket ditolak sebelum disimpan", async function () {
  const AM = boot();
  assert.equal(AM.ModulePage.externalImportOf("export default 1;"), "");
  assert.equal(
    AM.ModulePage.externalImportOf("import nilai from './lain.js';"),
    "./lain.js"
  );
  assert.equal(
    AM.ModulePage.externalImportOf("export { x } from '../x.js';"),
    "../x.js"
  );
  assert.equal(
    AM.ModulePage.externalImportOf("const modul = await import('lodash');"),
    "lodash"
  );
  assert.equal(
    AM.ModulePage.externalImportOf("const url = new URL('./x.js', import.meta.url);"),
    ""
  );
  assert.equal(
    AM.ModulePage.externalImportOf("// import x from './komentar.js';\nexport default 1;"),
    ""
  );
  assert.equal(
    AM.ModulePage.externalImportOf("/* import './komentar.js' */\nexport default 1;"),
    ""
  );

  const registry = fakeRegistry();
  const source = "import x from './bagian.js';\nexport default x;";
  const page = AM.ModulePage.create({
    registry: registry,
    backend: null,
    toast: function () {}
  });
  const manifest = baseManifest({
    id: "acme.multifile",
    checksum: { algorithm: "sha256", value: sha256(source) }
  });
  await page.handleInstall([
    fileEntry("manifest.json", "multifile/manifest.json", JSON.stringify(manifest)),
    fileEntry("index.js", "multifile/dist/index.js", source)
  ]);
  assert.equal(registry.data.size, 0);
  assert.match(page.state.message, /bundel modul menjadi satu berkas/i);
});

function memoryBackend(initial) {
  const data = new Map(Object.entries(initial || {}));
  return {
    data: data,
    getItem: function (key) {
      return data.has(key) ? data.get(key) : null;
    },
    setItem: function (key, value) {
      data.set(key, String(value));
    },
    removeItem: function (key) {
      data.delete(key);
    },
    keys: function () {
      return Array.from(data.keys());
    }
  };
}

test("healthOf membedakan runtime siap dan record gagal", function () {
  const AM = boot();
  assert.equal(
    AM.ModulePage.healthOf({ record: { state: "ready" } }, { phase: "ready" }).label,
    "Sehat"
  );
  assert.equal(
    AM.ModulePage.healthOf({ record: { state: "ready" } }, { phase: "starting" }).label,
    "Memulai"
  );
  const failed = AM.ModulePage.healthOf(
    { record: { state: "failed", error: "ping gagal" } },
    null
  );
  assert.equal(failed.tone, "error");
  assert.equal(failed.detail, "ping gagal");
  assert.equal(
    AM.ModulePage.healthOf({ record: { state: "disabled" } }, null).label,
    "Tidak berjalan"
  );
});

test("detail modul menampilkan kesehatan, penyimpanan, dan log yang di-escape", function () {
  const AM = boot();
  const module = moduleOf(AM);
  const details = {
    health: { tone: "ready", label: "Sehat", detail: "Runtime menjawab ping sandbox." },
    storage: { keys: 2, usage: 64, quota: 256 * 1024 },
    logs: {
      available: true,
      total: 2,
      entries: [
        {
          at: 1000,
          level: "info",
          message: "Modul siap.",
          detail: null
        },
        {
          at: 2000,
          level: "warn",
          message: '<img src=x onerror="alert(1)">',
          detail: null
        }
      ]
    }
  };
  const html = AM.ModulePage.detailHTML(module, details);
  assert.match(html, /data-module-detail="acme\.page"/);
  assert.match(html, /Sehat/);
  assert.match(html, /2 kunci/);
  assert.match(html, /Modul siap\./);
  assert.match(html, /data-module-action="clear-storage"/);
  assert.match(html, /data-module-action="clear-log"/);
  assert.equal(html.includes('<img src=x'), false);
  assert.match(html, /&lt;img src=x/);
});

test("detail modul menampilkan ukuran source dan riwayat transisi yang di-escape", function () {
  const AM = boot();
  const module = moduleOf(AM);
  module.record.history = [
    { state: "discovered", at: 1000, note: "" },
    { state: "validating", at: 2000, note: "periksa manifest" },
    { state: "installed", at: 3000, note: '<img src=x onerror="alert(1)">' }
  ];
  const html = AM.ModulePage.detailHTML(module, {});
  assert.match(html, /data-module-package/);
  assert.match(html, /data-module-action="export-diagnosis"/);
  assert.match(html, /dist\/index\.js/);
  assert.match(html, /1\.5 KiB/);
  assert.match(html, /Riwayat/);
  assert.match(html, /3 transisi/);
  assert.match(html, /Terpasang/);
  assert.match(html, /Validasi/);
  assert.match(html, /periksa manifest/);
  assert.equal(html.includes('<img src=x'), false);
  assert.match(html, /&lt;img src=x/);
  // Transisi terbaru tampil lebih dulu.
  assert.ok(html.indexOf("Terpasang") < html.indexOf("Validasi"));
  assert.equal(AM.ModulePage.stateLabel("permission-pending"), "Menunggu izin");
});

test("daftar memperluas detail dan menandai tombol tutup", function () {
  const AM = boot();
  const module = moduleOf(AM);
  const details = new Map([
    [
      module.id,
      {
        health: { tone: "idle", label: "Tidak berjalan", detail: "Aktifkan modul." },
        storage: { keys: 0, usage: 0, quota: 256 * 1024 },
        logs: { available: false, total: 0, entries: [] }
      }
    ]
  ]);
  const html = AM.ModulePage.listHTML(
    { modules: [module], loading: false },
    { expandedIds: new Set([module.id]), details: details }
  );
  assert.match(html, /data-module-detail="acme\.page"/);
  assert.match(html, /data-module-action="detail"/);
  assert.match(html, />Tutup</);
  assert.match(html, /Belum ada log\. Jalankan modul/);
});

test("membersihkan penyimpanan dan log hanya untuk modul yang dipilih", async function () {
  const AM = boot();
  const module = moduleOf(AM);
  const registry = fakeRegistry([module]);
  const backend = memoryBackend({
    "vinyl.module.v1:acme.page:prefs": '{"theme":"gelap"}',
    "vinyl.module.v1:lain:prefs": '{"theme":"terang"}'
  });
  const page = AM.ModulePage.create({
    registry: registry,
    backend: backend,
    toast: function () {},
    confirm: function () {
      return Promise.resolve(true);
    }
  });

  const logger = AM.ModuleLog.loggerFor(module.id);
  logger.info("halo");
  assert.equal(logger.count(), 1);

  await page.clearStorage(module.id);
  assert.equal(backend.data.has("vinyl.module.v1:acme.page:prefs"), false);
  assert.equal(backend.data.has("vinyl.module.v1:lain:prefs"), true);

  page.clearLog(module.id);
  assert.equal(logger.count(), 0);
});
