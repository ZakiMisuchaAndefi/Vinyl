// SPDX-License-Identifier: GPL-3.0-or-later
/* ==========================================================================
   module-signature.js — verifikasi tanda tangan paket modul (Phase 3).

   Tanda tangan mengikat manifest yang sudah dinormalisasi dan isi entry point
   persis (byte UTF-8). Format payload:

     <JSON kanonik header>\n<entry point>

   Header kanonik memuat field keamanan manifest (id, versi, publisher, izin,
   entry, checksum, dan seterusnya). Signature sendiri tidak ikut ditandatangani.
   JSON kanonik = objek dengan kunci terurut, array tetap berurutan, tanpa spasi.

   Algoritma yang didukung:
   - ecdsa-p256-sha256 : SPKI P-256, signature mentah r||s 64 byte (WebCrypto);
   - rsa-pss-sha256   : SPKI RSA, salt 32 byte;
   - ed25519          : SPKI Ed25519, bila WebCrypto peramban mendukungnya.

   Verifikasi gagal tertutup: tanpa WebCrypto, kunci rusak, atau signature tidak
   cocok, paket ditolak. Modul ini tidak menyimpan kunci privat apa pun.
   ========================================================================== */

(function (AM) {
  "use strict";

  const PAYLOAD_SCHEMA = 1;
  const PAYLOAD_KIND = "vinyl-module-signature";
  const MAX_PUBLIC_KEY_LENGTH = 4096;
  const MAX_SIGNATURE_LENGTH = 2048;
  const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

  const ALGORITHMS = Object.freeze([
    "ecdsa-p256-sha256",
    "rsa-pss-sha256",
    "ed25519"
  ]);

  function isPlainObject(value) {
    return !!value && typeof value === "object" && !Array.isArray(value);
  }

  function text(value) {
    return String(value == null ? "" : value).trim();
  }

  function cryptoObject() {
    if (typeof crypto !== "undefined" && crypto) return crypto;
    if (typeof window !== "undefined" && window && window.crypto) return window.crypto;
    return null;
  }

  function utf8Bytes(value) {
    const raw = String(value == null ? "" : value);
    const bytes = [];
    for (let index = 0; index < raw.length; index += 1) {
      const code = raw.charCodeAt(index);
      if (code < 0x80) {
        bytes.push(code);
      } else if (code < 0x800) {
        bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
      } else if (code >= 0xd800 && code <= 0xdbff && index + 1 < raw.length) {
        const next = raw.charCodeAt(index + 1);
        if (next >= 0xdc00 && next <= 0xdfff) {
          const point = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
          bytes.push(
            0xf0 | (point >> 18),
            0x80 | ((point >> 12) & 0x3f),
            0x80 | ((point >> 6) & 0x3f),
            0x80 | (point & 0x3f)
          );
          index += 1;
        } else {
          bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
        }
      } else {
        bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
      }
    }
    return new Uint8Array(bytes);
  }

  function hexOf(bytes) {
    let out = "";
    for (let index = 0; index < bytes.length; index += 1) {
      out += bytes[index].toString(16).padStart(2, "0");
    }
    return out;
  }

  // Base64 standar dengan padding. Decoder manual agar tidak bergantung pada
  // atob/Buffer di lingkungan sandbox.
  function base64Bytes(value) {
    const raw = text(value);
    if (!raw || raw.length > MAX_PUBLIC_KEY_LENGTH) return null;
    if (raw.length % 4 !== 0 || !BASE64_RE.test(raw)) return null;
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    const bytes = [];
    for (let index = 0; index < raw.length; index += 4) {
      const chunk = raw.slice(index, index + 4);
      const pad = chunk.endsWith("==") ? 2 : chunk.endsWith("=") ? 1 : 0;
      const values = [];
      for (let offset = 0; offset < 4; offset += 1) {
        const char = chunk.charAt(offset);
        if (char === "=") {
          values.push(0);
          continue;
        }
        const position = alphabet.indexOf(char);
        if (position < 0) return null;
        values.push(position);
      }
      bytes.push((values[0] << 2) | (values[1] >> 4));
      if (pad < 2) bytes.push(((values[1] & 0x0f) << 4) | (values[2] >> 2));
      if (pad < 1) bytes.push(((values[2] & 0x03) << 6) | values[3]);
    }
    return new Uint8Array(bytes);
  }

  function canonicalize(value) {
    if (Array.isArray(value)) {
      return value.map(function (entry) {
        return canonicalize(entry);
      });
    }
    if (isPlainObject(value)) {
      const out = {};
      Object.keys(value)
        .sort()
        .forEach(function (key) {
          if (value[key] !== undefined) out[key] = canonicalize(value[key]);
        });
      return out;
    }
    return value;
  }

  function manifestPayload(manifest) {
    const source = isPlainObject(manifest) ? manifest : {};
    const publisher = isPlainObject(source.publisher) ? source.publisher : {};
    const checksum = isPlainObject(source.checksum) ? source.checksum : null;
    return {
      schema: PAYLOAD_SCHEMA,
      kind: PAYLOAD_KIND,
      manifest: {
        schemaVersion: source.schemaVersion,
        id: source.id,
        name: source.name,
        version: source.version,
        apiVersion: source.apiVersion,
        publisher: {
          id: publisher.id,
          name: publisher.name,
          trust: publisher.trust
        },
        type: Array.isArray(source.type) ? source.type.slice() : [],
        entry: source.entry,
        capabilities: Array.isArray(source.capabilities) ? source.capabilities.slice() : [],
        permissions: Array.isArray(source.permissions)
          ? source.permissions.map(function (entry) {
              return {
                name: entry && entry.name,
                scopes: entry && Array.isArray(entry.scopes) ? entry.scopes.slice() : [],
                reason: entry && entry.reason
              };
            })
          : [],
        platforms: Array.isArray(source.platforms) ? source.platforms.slice() : [],
        license: source.license,
        repository: source.repository,
        checksum: checksum
          ? { algorithm: checksum.algorithm, value: checksum.value }
          : null
      }
    };
  }

  // Payload yang ditandatangani: header kanonik + newline + teks source apa
  // adanya. Menggabungkan source langsung menghindari perbedaan cara menghitung
  // digest antara peramban, Node, dan alat penanda tangan eksternal.
  function payloadBytes(manifest, sourceText) {
    const header = JSON.stringify(canonicalize(manifestPayload(manifest)));
    return utf8Bytes(header + "\n" + String(sourceText == null ? "" : sourceText));
  }

  async function fingerprintOf(publicKey) {
    const object = cryptoObject();
    if (!object || !object.subtle || typeof object.subtle.digest !== "function") return "";
    const bytes = base64Bytes(publicKey);
    if (!bytes) return "";
    try {
      const digest = await object.subtle.digest("SHA-256", bytes);
      return hexOf(new Uint8Array(digest));
    } catch (error) {
      return "";
    }
  }

  function verifyShape(signature) {
    if (!isPlainObject(signature)) {
      return { ok: false, code: "missing", reason: "Paket modul wajib bertanda tangan." };
    }
    const algorithm = text(signature.algorithm).toLowerCase();
    if (ALGORITHMS.indexOf(algorithm) < 0) {
      return {
        ok: false,
        code: "unsupported-algorithm",
        reason: "Algoritma tanda tangan tidak didukung: " + text(signature.algorithm) + "."
      };
    }
    const keyId = text(signature.keyId);
    if (!keyId || keyId.length > 64) {
      return { ok: false, code: "invalid-key", reason: "keyId tanda tangan tidak valid." };
    }
    const publicKey = text(signature.publicKey);
    const value = text(signature.value);
    if (!base64Bytes(publicKey)) {
      return { ok: false, code: "invalid-key", reason: "Kunci publik penanda tangan tidak valid." };
    }
    if (!value || value.length > MAX_SIGNATURE_LENGTH || value.length % 4 !== 0 || !BASE64_RE.test(value)) {
      return { ok: false, code: "invalid-signature", reason: "Nilai tanda tangan tidak valid." };
    }
    return { ok: true, algorithm: algorithm, keyId: keyId, publicKey: publicKey, value: value };
  }

  async function verify(manifest, sourceText) {
    const signature = manifest && manifest.signature;
    const shape = verifyShape(signature);
    if (!shape.ok) return shape;

    const object = cryptoObject();
    if (!object || !object.subtle || typeof object.subtle.importKey !== "function") {
      return {
        ok: false,
        code: "unavailable",
        reason: "Verifikasi tanda tangan tidak tersedia di peramban ini. Modul tidak dipasang."
      };
    }

    const keyBytes = base64Bytes(shape.publicKey);
    const signatureBytes = base64Bytes(shape.value);
    if (!keyBytes || !signatureBytes) {
      return { ok: false, code: "invalid-signature", reason: "Data tanda tangan tidak bisa dibaca." };
    }

    const data = payloadBytes(manifest, sourceText);
    let key;
    try {
      if (shape.algorithm === "ecdsa-p256-sha256") {
        key = await object.subtle.importKey(
          "spki",
          keyBytes,
          { name: "ECDSA", namedCurve: "P-256" },
          false,
          ["verify"]
        );
        if (signatureBytes.length !== 64) {
          return {
            ok: false,
            code: "invalid-signature",
            reason: "Tanda tangan ECDSA harus 64 byte (r||s), bukan DER."
          };
        }
        const valid = await object.subtle.verify(
          { name: "ECDSA", hash: "SHA-256" },
          key,
          signatureBytes,
          data
        );
        if (!valid) return badSignature();
      } else if (shape.algorithm === "rsa-pss-sha256") {
        key = await object.subtle.importKey(
          "spki",
          keyBytes,
          { name: "RSA-PSS", hash: "SHA-256" },
          false,
          ["verify"]
        );
        const valid = await object.subtle.verify(
          { name: "RSA-PSS", saltLength: 32 },
          key,
          signatureBytes,
          data
        );
        if (!valid) return badSignature();
      } else {
        key = await object.subtle.importKey("spki", keyBytes, { name: "Ed25519" }, false, [
          "verify"
        ]);
        if (signatureBytes.length !== 64) {
          return {
            ok: false,
            code: "invalid-signature",
            reason: "Tanda tangan Ed25519 harus 64 byte."
          };
        }
        const valid = await object.subtle.verify({ name: "Ed25519" }, key, signatureBytes, data);
        if (!valid) return badSignature();
      }
    } catch (error) {
      return {
        ok: false,
        code: "verification-failed",
        reason: "Tanda tangan paket tidak bisa diverifikasi. Paket ditolak."
      };
    }

    return {
      ok: true,
      code: "ok",
      reason: "",
      algorithm: shape.algorithm,
      keyId: shape.keyId,
      publicKey: shape.publicKey,
      fingerprint: await fingerprintOf(shape.publicKey)
    };
  }

  function badSignature() {
    return {
      ok: false,
      code: "bad-signature",
      reason: "Tanda tangan paket tidak cocok dengan manifest dan entry point. Paket ditolak."
    };
  }

  AM.ModuleSignature = {
    PAYLOAD_SCHEMA: PAYLOAD_SCHEMA,
    PAYLOAD_KIND: PAYLOAD_KIND,
    ALGORITHMS: ALGORITHMS,
    MAX_PUBLIC_KEY_LENGTH: MAX_PUBLIC_KEY_LENGTH,
    MAX_SIGNATURE_LENGTH: MAX_SIGNATURE_LENGTH,
    utf8Bytes: utf8Bytes,
    base64Bytes: base64Bytes,
    canonicalize: canonicalize,
    manifestPayload: manifestPayload,
    payloadBytes: payloadBytes,
    fingerprintOf: fingerprintOf,
    verify: verify
  };
})(window.AM = window.AM || {});
