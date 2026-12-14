#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
/* ==========================================================================
   sign-module.js — alat penanda tangan paket modul (Phase 3).

   Alat ini hanya membaca kunci privat dari berkas yang diberikan pengguna,
   menandatangani payload yang sama dengan `js/module-signature.js`, lalu
   menulis manifest bertanda tangan. Kunci privat tidak disalin, tidak
   dicetak, dan tidak disimpan di repo.

   Pemakaian:
     node scripts/sign-module.js \
       --manifest path/manifest.json \
       --source path/dist/index.js \
       --key path/kunci-privat.pem \
       [--algorithm ecdsa-p256-sha256] \
       [--key-id nama-kunci] \
       [--signed-at 2026-12-14T00:00:00.000Z] \
       [--out path/manifest.signed.json]

   Tanpa --out, manifest bertanda tangan dicetak ke stdout.
   ========================================================================== */

"use strict";

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const crypto = require("node:crypto");

const ROOT = path.join(__dirname, "..");

function fail(message) {
  process.stderr.write("sign-module: " + message + "\n");
  process.exit(1);
}

function parseArgs(argv) {
  const out = {};
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith("--")) fail("argumen tidak dikenal: " + token);
    const key = token.slice(2);
    const value = argv[index + 1];
    if (!value || value.startsWith("--")) fail("nilai untuk --" + key + " wajib diisi.");
    out[key] = value;
    index += 1;
  }
  return out;
}

function loadAppApi() {
  const files = ["js/module-manifest.js", "js/module-signature.js"];
  const window = {};
  const sandbox = { window: window, console: console, crypto: crypto.webcrypto };
  vm.createContext(sandbox);
  files.forEach(function (file) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, file), "utf8"), sandbox, {
      filename: file
    });
  });
  return window.AM;
}

function algorithmFor(key, requested) {
  if (requested) {
    if (
      ["ecdsa-p256-sha256", "rsa-pss-sha256", "ed25519"].indexOf(requested) < 0
    ) {
      fail("algoritma tidak didukung: " + requested);
    }
    return requested;
  }
  if (key.asymmetricKeyType === "ec") return "ecdsa-p256-sha256";
  if (key.asymmetricKeyType === "rsa") return "rsa-pss-sha256";
  if (key.asymmetricKeyType === "ed25519") return "ed25519";
  fail("jenis kunci tidak didukung: " + key.asymmetricKeyType);
  return "";
}

function signPayload(algorithm, key, payload) {
  if (algorithm === "ecdsa-p256-sha256") {
    return crypto.sign("sha256", payload, { key: key, dsaEncoding: "ieee-p1363" });
  }
  if (algorithm === "rsa-pss-sha256") {
    return crypto.sign("sha256", payload, {
      key: key,
      padding: crypto.constants.RSA_PKCS1_PSS_PADDING,
      saltLength: 32
    });
  }
  return crypto.sign(null, payload, key);
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.manifest || !args.source || !args.key) {
    fail("--manifest, --source, dan --key wajib diisi.");
  }
  const manifestRaw = JSON.parse(fs.readFileSync(path.resolve(args.manifest), "utf8"));
  const source = fs.readFileSync(path.resolve(args.source), "utf8");
  const privateKey = crypto.createPrivateKey(fs.readFileSync(path.resolve(args.key)));
  const publicKey = crypto.createPublicKey(privateKey);
  const algorithm = algorithmFor(privateKey, args.algorithm);
  const AM = loadAppApi();
  const normalized = AM.ModuleManifest.validateManifest(manifestRaw);
  if (!normalized.valid) {
    fail(
      "manifest tidak valid: " +
        normalized.errors.map(function (error) {
          return (error.field ? error.field + ": " : "") + error.message;
        }).join("; ")
    );
  }

  const payload = AM.ModuleSignature.payloadBytes(normalized.manifest, source);
  const signature = signPayload(algorithm, privateKey, Buffer.from(payload));
  const spki = publicKey.export({ type: "spki", format: "der" }).toString("base64");
  const signed = Object.assign({}, normalized.manifest, {
    signature: {
      algorithm: algorithm,
      keyId: args["key-id"] || publicKey.asymmetricKeyType + "-key",
      publicKey: spki,
      value: signature.toString("base64"),
      signedAt: args["signed-at"] || new Date().toISOString()
    }
  });
  const check = AM.ModuleManifest.validateManifest(signed);
  if (!check.valid) {
    fail(
      "manifest bertanda tangan tidak valid: " +
        check.errors.map(function (error) {
          return (error.field ? error.field + ": " : "") + error.message;
        }).join("; ")
    );
  }

  const output = JSON.stringify(check.manifest, null, 2) + "\n";
  if (args.out) {
    fs.writeFileSync(path.resolve(args.out), output);
    process.stderr.write("Manifest bertanda tangan ditulis ke " + path.resolve(args.out) + "\n");
  } else {
    process.stdout.write(output);
  }
}

main();
