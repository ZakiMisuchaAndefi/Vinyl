// SPDX-License-Identifier: GPL-3.0-or-later
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const nodeCrypto = require("node:crypto");

const ROOT = path.join(__dirname, "..");
const SOURCES = ["js/module-manifest.js", "js/module-signature.js"].map(function (file) {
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

function rawManifest(overrides) {
  return Object.assign(
    {
      schemaVersion: 1,
      id: "acme.sign",
      name: "Modul Tanda Tangan",
      version: "1.0.0",
      apiVersion: "^1.0.0",
      publisher: { id: "acme", name: "Acme", trust: "community" },
      type: ["integration"],
      entry: "dist/index.js",
      capabilities: ["ui.panel"],
      permissions: [{ name: "player.read", scopes: [], reason: "Baca status." }],
      platforms: ["web"],
      license: "MIT",
      checksum: { algorithm: "sha256", value: "a".repeat(64) }
    },
    overrides || {}
  );
}

function signedManifest(AM, manifest, source) {
  const pair = nodeCrypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const publicKey = pair.publicKey
    .export({ type: "spki", format: "der" })
    .toString("base64");
  const payload = AM.ModuleSignature.payloadBytes(manifest, source);
  const signature = nodeCrypto.sign("sha256", Buffer.from(payload), {
    key: pair.privateKey,
    dsaEncoding: "ieee-p1363"
  });
  return {
    manifest: Object.assign({}, manifest, {
      signature: {
        algorithm: "ecdsa-p256-sha256",
        keyId: "acme-2026",
        publicKey: publicKey,
        value: signature.toString("base64")
      }
    }),
    publicKey: publicKey
  };
}

test("payload kanonik tidak bergantung pada urutan kunci objek", function () {
  const AM = boot();
  const source = "export default 1;";
  const manifest = AM.ModuleManifest.validateManifest(rawManifest()).manifest;
  const reordered = {};
  Object.keys(manifest)
    .slice()
    .reverse()
    .forEach(function (key) {
      reordered[key] = manifest[key];
    });
  const first = AM.ModuleSignature.payloadBytes(manifest, source);
  const second = AM.ModuleSignature.payloadBytes(reordered, source);
  assert.deepEqual(Array.from(first), Array.from(second));
});

test("tanda tangan ECDSA P-256 valid dan sidik jari dihitung", async function () {
  const AM = boot();
  const source = "export default 'tanda tangan';";
  const manifest = AM.ModuleManifest.validateManifest(rawManifest()).manifest;
  const signed = signedManifest(AM, manifest, source);
  const result = await AM.ModuleSignature.verify(
    AM.ModuleManifest.validateManifest(signed.manifest).manifest,
    source
  );
  assert.equal(result.ok, true);
  assert.equal(result.algorithm, "ecdsa-p256-sha256");
  assert.equal(result.keyId, "acme-2026");
  assert.equal(result.publicKey, signed.publicKey);
  assert.match(result.fingerprint, /^[a-f0-9]{64}$/);
});

test("source, izin, atau manifest yang berubah menggagalkan tanda tangan", async function () {
  const AM = boot();
  const source = "export default 'asli';";
  const manifest = AM.ModuleManifest.validateManifest(rawManifest()).manifest;
  const signed = signedManifest(AM, manifest, source);
  const verified = AM.ModuleManifest.validateManifest(signed.manifest).manifest;

  const changedSource = await AM.ModuleSignature.verify(verified, "export default 'ubah';");
  assert.equal(changedSource.ok, false);
  assert.equal(changedSource.code, "bad-signature");

  const changedPermissions = Object.assign({}, verified, {
    permissions: [{ name: "library.read", scopes: [], reason: "Baca status." }]
  });
  const changed = await AM.ModuleSignature.verify(changedPermissions, source);
  assert.equal(changed.ok, false);
  assert.equal(changed.code, "bad-signature");

  const changedVersion = Object.assign({}, verified, { version: "1.0.1" });
  const version = await AM.ModuleSignature.verify(changedVersion, source);
  assert.equal(version.ok, false);
  assert.equal(version.code, "bad-signature");
});

test("paket tanpa signature, algoritma asing, atau kunci rusak ditolak", async function () {
  const AM = boot();
  const manifest = AM.ModuleManifest.validateManifest(rawManifest()).manifest;
  const missing = await AM.ModuleSignature.verify(manifest, "export default 1;");
  assert.equal(missing.ok, false);
  assert.equal(missing.code, "missing");

  const unknown = await AM.ModuleSignature.verify(
    Object.assign({}, manifest, {
      signature: { algorithm: "md5", keyId: "x", publicKey: "AAAA", value: "AAAA" }
    }),
    "export default 1;"
  );
  assert.equal(unknown.ok, false);
  assert.equal(unknown.code, "unsupported-algorithm");

  const broken = await AM.ModuleSignature.verify(
    Object.assign({}, manifest, {
      signature: { algorithm: "ecdsa-p256-sha256", keyId: "x", publicKey: "AAAA", value: "AAAA" }
    }),
    "export default 1;"
  );
  assert.equal(broken.ok, false);
  assert.equal(broken.code, "verification-failed");
});

test("tanda tangan RSA-PSS SHA-256 juga diterima", async function () {
  const AM = boot();
  const source = "export default 'rsa';";
  const manifest = AM.ModuleManifest.validateManifest(rawManifest()).manifest;
  const pair = nodeCrypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const publicKey = pair.publicKey
    .export({ type: "spki", format: "der" })
    .toString("base64");
  const payload = AM.ModuleSignature.payloadBytes(manifest, source);
  const signature = nodeCrypto.sign("sha256", Buffer.from(payload), {
    key: pair.privateKey,
    padding: nodeCrypto.constants.RSA_PKCS1_PSS_PADDING,
    saltLength: 32
  });
  const candidate = AM.ModuleManifest.validateManifest(
    Object.assign({}, rawManifest(), {
      signature: {
        algorithm: "rsa-pss-sha256",
        keyId: "rsa-key",
        publicKey: publicKey,
        value: signature.toString("base64")
      }
    })
  ).manifest;
  const result = await AM.ModuleSignature.verify(candidate, source);
  assert.equal(result.ok, true);
  assert.equal(result.algorithm, "rsa-pss-sha256");
});

test("manifest menolak signature dengan field yang tidak valid", function () {
  const AM = boot();
  const result = AM.ModuleManifest.validateManifest(
    rawManifest({
      signature: {
        algorithm: "ecdsa-p256-sha256",
        keyId: "kunci dengan spasi",
        publicKey: "bukan base64!",
        value: ""
      }
    })
  );
  assert.equal(result.valid, false);
  const fields = result.errors.map(function (error) {
    return error.field;
  });
  assert.ok(fields.indexOf("signature.keyId") >= 0);
  assert.ok(fields.indexOf("signature.publicKey") >= 0);
  assert.ok(fields.indexOf("signature.value") >= 0);
});
