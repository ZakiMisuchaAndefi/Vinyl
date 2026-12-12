// SPDX-License-Identifier: GPL-3.0-or-later
/* ==========================================================================
   module-archive.js — pembaca paket modul dari ZIP dan GitHub (Phase 3).

   Dua sumber paket didukung tanpa dependency baru:

   - ZIP lokal: central directory dibaca manual, hanya entry manifest dan entry
     point yang di-inflate. Ukuran, rasio kompresi, jumlah berkas, symlink,
     enkripsi, dan ZIP64 diperiksa sebelum dekompresi.
   - GitHub publik: metadata, commit, dan pohon berkas dibaca lewat REST API
     (CORS, tanpa token), sedangkan isi manifest/entry point diambil dari
     raw.githubusercontent.com. Batas permintaan GitHub milik pengguna; tidak
     ada kredensial yang disimpan atau dikirim.

   Modul ini hanya menyediakan daftar berkas dan fungsi `readText(path)`.
   Validasi path/izin tetap dilakukan `AM.ModulePackage` dan `AM.ModuleInstaller`
   sebelum apa pun disimpan atau dijalankan.
   ========================================================================== */

(function (AM) {
  "use strict";

  const SIG_EOCD = 0x06054b50;
  const SIG_CENTRAL = 0x02014b50;
  const SIG_LOCAL = 0x04034b50;
  const DEFAULT_MAX_FILES = 200;
  const DEFAULT_MAX_TOTAL = 10 * 1024 * 1024;
  const DEFAULT_MAX_FILE = 10 * 1024 * 1024;
  const DEFAULT_MAX_RATIO = 200;
  const DEFAULT_MAX_TEXT = 5 * 1024 * 1024;
  const API_ROOT = "https://api.github.com";
  const RAW_ROOT = "https://raw.githubusercontent.com";
  const GITHUB_TIMEOUT = 20000;

  function text(value) {
    return String(value == null ? "" : value).trim();
  }

  function isPlainObject(value) {
    return !!value && typeof value === "object" && !Array.isArray(value);
  }

  function limitsOf(overrides) {
    const out = {
      maxFiles: DEFAULT_MAX_FILES,
      maxTotalBytes: DEFAULT_MAX_TOTAL,
      maxFileBytes: DEFAULT_MAX_FILE,
      maxCompressionRatio: DEFAULT_MAX_RATIO,
      maxTextBytes: DEFAULT_MAX_TEXT
    };
    const input = isPlainObject(overrides) ? overrides : {};
    Object.keys(out).forEach(function (key) {
      const value = Number(input[key]);
      if (isFinite(value) && value > 0) out[key] = Math.floor(value);
    });
    return out;
  }

  function failure(code, message) {
    return {
      ok: false,
      code: code,
      errors: [{ field: "", message: text(message) }],
      files: [],
      origin: null,
      readText: function () {
        return Promise.reject(new Error(text(message)));
      }
    };
  }

  function safeRelativePath(value) {
    const raw = text(value);
    if (!raw || raw.charAt(0) === "/") return false;
    if (raw.indexOf("\\") >= 0 || raw.indexOf("\0") >= 0) return false;
    if (/[\u0000-\u001f\u007f]/.test(raw)) return false;
    const body = raw.charAt(raw.length - 1) === "/" ? raw.slice(0, -1) : raw;
    return body.split("/").every(function (segment) {
      return !!segment && segment !== "." && segment !== "..";
    });
  }

  /* ------------------------------------------------------------------------
     CRC32 (untuk memverifikasi entry yang benar-benar diekstrak)
     ------------------------------------------------------------------------ */

  let crcTable = null;

  function crc32(bytes) {
    if (!crcTable) {
      crcTable = new Uint32Array(256);
      for (let index = 0; index < 256; index += 1) {
        let value = index;
        for (let bit = 0; bit < 8; bit += 1) {
          value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
        }
        crcTable[index] = value >>> 0;
      }
    }
    let crc = 0xffffffff;
    for (let index = 0; index < bytes.length; index += 1) {
      crc = crcTable[(crc ^ bytes[index]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  /* ------------------------------------------------------------------------
     Inflate berbatas
     ------------------------------------------------------------------------ */

  async function inflateRaw(data, expectedBytes, maxBytes) {
    if (typeof DecompressionStream !== "function") {
      throw new Error("Peramban ini tidak mendukung dekompresi ZIP (deflate).");
    }
    const stream = new DecompressionStream("deflate-raw");
    const writer = stream.writable.getWriter();
    const writeDone = writer
      .write(data)
      .then(function () {
        return writer.close();
      })
      .catch(function () {
        /* Error permintaan ditangkap oleh pembaca di bawah. */
      });
    const reader = stream.readable.getReader();
    const chunks = [];
    let total = 0;
    try {
      for (;;) {
        const outcome = await reader.read();
        if (outcome.done) break;
        const chunk = outcome.value;
        total += chunk.byteLength;
        if (total > maxBytes) {
          try {
            await reader.cancel();
          } catch (error) {
            /* Abaikan; error batas tetap dilempar. */
          }
          throw new Error("Isi berkas melebihi batas dekompresi.");
        }
        chunks.push(chunk);
      }
    } finally {
      try {
        reader.releaseLock();
      } catch (error) {
        /* Abaikan. */
      }
      await writeDone;
    }
    if (total !== expectedBytes) {
      throw new Error("Ukuran hasil dekompresi tidak sesuai metadata ZIP.");
    }
    const out = new Uint8Array(total);
    let offset = 0;
    chunks.forEach(function (chunk) {
      out.set(chunk, offset);
      offset += chunk.byteLength;
    });
    return out;
  }

  /* ------------------------------------------------------------------------
     Pembaca ZIP
     ------------------------------------------------------------------------ */

  function u16(view, offset) {
    return view.getUint16(offset, true);
  }

  function u32(view, offset) {
    return view.getUint32(offset, true);
  }

  function findEocd(view, length) {
    if (length < 22) return -1;
    const start = Math.max(0, length - 65557);
    for (let offset = length - 22; offset >= start; offset -= 1) {
      if (u32(view, offset) !== SIG_EOCD) continue;
      const commentLength = u16(view, offset + 20);
      if (offset + 22 + commentLength === length) return offset;
    }
    return -1;
  }

  async function readZip(input, options) {
    const opts = isPlainObject(options) ? options : {};
    const limits = limitsOf(opts.limits);
    const tag = Object.prototype.toString.call(input);
    let bytes;
    if (tag === "[object Uint8Array]") {
      bytes = new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    } else if (tag === "[object ArrayBuffer]") {
      bytes = new Uint8Array(input);
    } else {
      return failure("invalid-input", "Isi ZIP harus berupa ArrayBuffer.");
    }
    if (!bytes.byteLength) return failure("invalid-zip", "Berkas ZIP kosong.");
    if (bytes.byteLength > limits.maxTotalBytes * 4) {
      return failure("too-large", "Berkas ZIP terlalu besar untuk dibaca.");
    }

    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const eocd = findEocd(view, bytes.byteLength);
    if (eocd < 0) return failure("invalid-zip", "Struktur ZIP tidak dikenali.");

    const disk = u16(view, eocd + 4);
    const centralDisk = u16(view, eocd + 6);
    const entriesOnDisk = u16(view, eocd + 8);
    const entryCount = u16(view, eocd + 10);
    const centralSize = u32(view, eocd + 12);
    const centralOffset = u32(view, eocd + 16);
    if (disk !== 0 || centralDisk !== 0 || entriesOnDisk !== entryCount) {
      return failure("multi-disk", "ZIP multi-disk tidak didukung.");
    }
    if (
      entryCount === 0xffff ||
      centralSize === 0xffffffff ||
      centralOffset === 0xffffffff
    ) {
      return failure("zip64", "ZIP64 tidak didukung. Simpan ulang sebagai ZIP biasa.");
    }
    if (centralOffset + centralSize > bytes.byteLength) {
      return failure("invalid-zip", "Central directory ZIP berada di luar berkas.");
    }
    if (entryCount > limits.maxFiles * 4) {
      return failure("too-many-files", "Jumlah entri ZIP melebihi batas " + limits.maxFiles + " berkas.");
    }

    const decoder = new TextDecoder("utf-8");
    const entries = [];
    const byPath = new Map();
    let position = centralOffset;
    let fileCount = 0;
    let totalBytes = 0;

    for (let index = 0; index < entryCount; index += 1) {
      if (position + 46 > bytes.byteLength || u32(view, position) !== SIG_CENTRAL) {
        return failure("invalid-zip", "Central directory ZIP rusak.");
      }
      const flags = u16(view, position + 8);
      const method = u16(view, position + 10);
      const crcExpected = u32(view, position + 16);
      const compressedSize = u32(view, position + 20);
      const size = u32(view, position + 24);
      const nameLength = u16(view, position + 28);
      const extraLength = u16(view, position + 30);
      const commentLength = u16(view, position + 32);
      const externalAttributes = u32(view, position + 38);
      const localOffset = u32(view, position + 42);
      const nameStart = position + 46;
      const next = nameStart + nameLength + extraLength + commentLength;
      if (next > bytes.byteLength) {
        return failure("invalid-zip", "Entri central directory melewati akhir berkas.");
      }
      const name = decoder.decode(bytes.subarray(nameStart, nameStart + nameLength));

      if (compressedSize === 0xffffffff || size === 0xffffffff || localOffset === 0xffffffff) {
        return failure("zip64", "ZIP64 tidak didukung. Simpan ulang sebagai ZIP biasa.");
      }
      if (flags & 0x0001) {
        return failure("encrypted", "ZIP terenkripsi tidak didukung: " + name + ".");
      }

      const unixMode = externalAttributes >>> 16;
      const isSymlink = (unixMode & 0xf000) === 0xa000;
      if (isSymlink) {
        return failure("symlink", "Symlink tidak diizinkan di dalam paket: " + name + ".");
      }
      const isDirectory =
        name.charAt(name.length - 1) === "/" ||
        (unixMode & 0xf000) === 0x4000 ||
        (externalAttributes & 0x10) !== 0;

      if (!safeRelativePath(name)) {
        return failure("unsafe-path", "Path tidak aman di dalam ZIP: " + name + ".");
      }
      if (isDirectory) {
        entries.push({ path: name, directory: true, size: 0, compressedSize: 0 });
        position = next;
        continue;
      }
      if (method !== 0 && method !== 8) {
        return failure("unsupported-method", "Metode kompresi ZIP tidak didukung: " + name + ".");
      }
      if (!isFinite(size) || !isFinite(compressedSize)) {
        return failure("invalid-zip", "Ukuran entri ZIP tidak valid: " + name + ".");
      }
      fileCount += 1;
      if (fileCount > limits.maxFiles) {
        return failure("too-many-files", "Jumlah berkas ZIP melebihi batas " + limits.maxFiles + ".");
      }
      if (size > limits.maxFileBytes) {
        return failure("too-large", "Berkas ZIP melebihi batas ukuran: " + name + ".");
      }
      if (compressedSize === 0 && size > 0) {
        return failure("bad-ratio", "Rasio kompresi tidak masuk akal: " + name + ".");
      }
      if (compressedSize > 0 && size / compressedSize > limits.maxCompressionRatio) {
        return failure("bad-ratio", "Rasio kompresi melebihi batas untuk " + name + ".");
      }
      if (method === 0 && compressedSize !== size) {
        return failure("invalid-zip", "Ukuran entri tersimpan tidak cocok: " + name + ".");
      }
      totalBytes += size;
      if (totalBytes > limits.maxTotalBytes) {
        return failure("too-large", "Total isi ZIP melebihi batas ukuran paket.");
      }

      if (localOffset + 30 > bytes.byteLength || u32(view, localOffset) !== SIG_LOCAL) {
        return failure("invalid-zip", "Local header ZIP rusak: " + name + ".");
      }
      const localNameLength = u16(view, localOffset + 26);
      const localExtraLength = u16(view, localOffset + 28);
      const dataStart = localOffset + 30 + localNameLength + localExtraLength;
      if (dataStart + compressedSize > bytes.byteLength) {
        return failure("invalid-zip", "Data ZIP melewati akhir berkas: " + name + ".");
      }

      const entry = {
        path: name,
        directory: false,
        size: size,
        compressedSize: compressedSize,
        method: method,
        flags: flags,
        crc: crcExpected,
        dataStart: dataStart
      };
      entries.push(entry);
      if (!byPath.has(name)) byPath.set(name, entry);
      position = next;
    }

    const cache = new Map();

    async function readText(path) {
      const key = text(path);
      if (cache.has(key)) return cache.get(key);
      const entry = byPath.get(key);
      if (!entry) throw new Error("Berkas tidak ditemukan di ZIP: " + key);
      if (entry.size > limits.maxTextBytes) {
        throw new Error("Berkas terlalu besar untuk dibaca: " + key);
      }
      const promise = (async function () {
        const compressed = bytes.subarray(entry.dataStart, entry.dataStart + entry.compressedSize);
        let data;
        if (entry.method === 8) {
          data = await inflateRaw(compressed, entry.size, limits.maxTextBytes);
        } else {
          data = compressed;
          if (data.byteLength !== entry.size) {
            throw new Error("Ukuran berkas ZIP tidak cocok: " + key);
          }
        }
        if (crc32(data) !== entry.crc) {
          throw new Error("CRC berkas ZIP tidak cocok: " + key);
        }
        return new TextDecoder("utf-8").decode(data);
      })();
      cache.set(key, promise);
      return promise;
    }

    return {
      ok: true,
      code: "ok",
      errors: [],
      files: entries.map(function (entry) {
        return {
          path: entry.path,
          kind: entry.directory ? "directory" : "file",
          size: entry.size,
          compressedSize: entry.compressedSize
        };
      }),
      origin: {
        type: "zip",
        label: opts.name ? "ZIP · " + text(opts.name) : "ZIP"
      },
      readText: readText
    };
  }

  /* ------------------------------------------------------------------------
     Spesifikasi GitHub
     ------------------------------------------------------------------------ */

  const OWNER_RE = /^[A-Za-z0-9_.-]{1,100}$/;
  const REF_RE = /^[A-Za-z0-9._\/-]{1,200}$/;

  function validOwner(value) {
    return OWNER_RE.test(value) && value !== "." && value !== "..";
  }

  function validRef(value) {
    const ref = text(value);
    if (!ref || !REF_RE.test(ref)) return false;
    if (ref.indexOf("..") >= 0) return false;
    if (ref.charAt(0) === "/" || ref.charAt(ref.length - 1) === "/") return false;
    return ref.split("/").every(function (segment) {
      return !!segment && segment !== "." && segment !== "..";
    });
  }

  function validSubdir(value) {
    const subdir = text(value).replace(/^\/+|\/+$/g, "");
    if (!subdir) return "";
    return safeRelativePath(subdir) ? subdir : null;
  }

  function parseGitHubInput(value) {
    const raw = text(value);
    if (!raw) return { ok: false, error: "URL atau nama repositori GitHub wajib diisi." };

    // Bentuk ringkas: owner/repo atau owner/repo#cabang
    const short = /^([^\/\s]+)\/([^\/\s#]+)(?:#(.+))?$/.exec(raw);
    if (short && raw.indexOf("://") < 0) {
      const owner = short[1];
      const repo = short[2].replace(/\.git$/i, "");
      const ref = text(short[3]);
      if (!validOwner(owner) || !validOwner(repo)) {
        return { ok: false, error: "Nama pemilik atau repositori GitHub tidak valid." };
      }
      if (ref && !validRef(ref)) {
        return { ok: false, error: "Nama cabang atau tag GitHub tidak valid." };
      }
      return {
        ok: true,
        owner: owner,
        repo: repo,
        candidates: ref ? [{ ref: ref, subdir: "" }] : []
      };
    }

    let candidate = raw;
    if (/^github\.com\//i.test(candidate)) candidate = "https://" + candidate;
    let url;
    try {
      url = new URL(candidate);
    } catch (error) {
      return { ok: false, error: "URL GitHub tidak valid." };
    }
    if (!/^(www\.)?github\.com$/i.test(url.hostname)) {
      return { ok: false, error: "Hanya URL github.com yang didukung." };
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      return { ok: false, error: "URL GitHub harus memakai http atau https." };
    }

    let segments;
    try {
      segments = url.pathname
        .split("/")
        .filter(Boolean)
        .map(function (segment) {
          return decodeURIComponent(segment);
        });
    } catch (error) {
      return { ok: false, error: "URL GitHub memuat karakter yang tidak valid." };
    }
    if (segments.length < 2) {
      return { ok: false, error: "URL harus menyertakan pemilik dan repositori." };
    }
    const owner = segments[0];
    const repo = segments[1].replace(/\.git$/i, "");
    if (!validOwner(owner) || !validOwner(repo)) {
      return { ok: false, error: "Nama pemilik atau repositori GitHub tidak valid." };
    }
    if (segments.length === 2) {
      return { ok: true, owner: owner, repo: repo, candidates: [] };
    }
    if (segments[2] !== "tree" || segments.length < 4) {
      return {
        ok: false,
        error: "URL harus mengarah ke repositori atau ke folder /tree/<cabang>/<folder>."
      };
    }

    // GitHub tidak membedakan cabang dan subfolder pada URL. Coba dari yang
    // paling panjang ke paling pendek: cabang "fitur/x" lalu subfolder "src".
    const tail = segments.slice(3);
    const candidates = [];
    for (let index = tail.length; index >= 1; index -= 1) {
      const ref = tail.slice(0, index).join("/");
      const subdir = validSubdir(tail.slice(index).join("/"));
      if (subdir === null) {
        return { ok: false, error: "Subfolder GitHub tidak aman." };
      }
      if (!validRef(ref)) {
        return { ok: false, error: "Nama cabang atau tag GitHub tidak valid." };
      }
      candidates.push({ ref: ref, subdir: subdir });
    }
    return { ok: true, owner: owner, repo: repo, candidates: candidates };
  }

  /* ------------------------------------------------------------------------
     Pembaca GitHub
     ------------------------------------------------------------------------ */

  function fetchFailure(status, headers) {
    const remaining = headers && typeof headers.get === "function"
      ? headers.get("x-ratelimit-remaining")
      : null;
    if ((status === 403 || status === 429) && remaining === "0") {
      return new Error(
        "Batas permintaan GitHub tercapai. Tunggu beberapa saat atau pasang dari berkas ZIP."
      );
    }
    if (status === 404) {
      return new Error("Repositori, cabang, atau berkas GitHub tidak ditemukan.");
    }
    return new Error("GitHub menolak permintaan (HTTP " + status + ").");
  }

  async function fetchJson(fetcher, url, signal) {
    const response = await fetcher(url, {
      method: "GET",
      headers: { Accept: "application/vnd.github+json" },
      credentials: "omit",
      cache: "no-store",
      redirect: "follow",
      signal: signal
    });
    if (!response || !response.ok) {
      throw fetchFailure(response ? response.status : 0, response ? response.headers : null);
    }
    try {
      return await response.json();
    } catch (error) {
      throw new Error("Jawaban GitHub bukan JSON yang valid.");
    }
  }

  async function fetchText(fetcher, url, signal, maxBytes) {
    const response = await fetcher(url, {
      method: "GET",
      credentials: "omit",
      cache: "no-store",
      redirect: "follow",
      signal: signal
    });
    if (!response || !response.ok) {
      throw fetchFailure(response ? response.status : 0, response ? response.headers : null);
    }
    const declared = Number(response.headers && response.headers.get("content-length"));
    if (isFinite(declared) && declared > maxBytes) {
      throw new Error("Berkas GitHub melebihi batas ukuran.");
    }
    const buffer = await response.arrayBuffer();
    if (buffer.byteLength > maxBytes) {
      throw new Error("Berkas GitHub melebihi batas ukuran.");
    }
    return new TextDecoder("utf-8").decode(buffer);
  }

  function encodePath(path) {
    return String(path)
      .split("/")
      .map(function (segment) {
        return encodeURIComponent(segment);
      })
      .join("/");
  }

  async function readGitHub(input, options) {
    const opts = isPlainObject(options) ? options : {};
    const limits = limitsOf(opts.limits);
    const fetcher =
      typeof opts.fetch === "function"
        ? opts.fetch
        : typeof fetch === "function"
          ? fetch.bind(typeof window !== "undefined" ? window : undefined)
          : null;
    if (!fetcher) return failure("unavailable", "Jaringan tidak tersedia untuk mengunduh GitHub.");

    const spec = parseGitHubInput(input);
    if (!spec.ok) return failure("invalid-spec", spec.error);

    const controller =
      typeof AbortController === "function" ? new AbortController() : null;
    const timeout =
      typeof setTimeout === "function"
        ? setTimeout(function () {
            if (controller) controller.abort();
          }, GITHUB_TIMEOUT)
        : null;

    try {
      const repoUrl = API_ROOT + "/repos/" + spec.owner + "/" + spec.repo;
      const repo = await fetchJson(fetcher, repoUrl, controller ? controller.signal : undefined);
      const defaultBranch = text(repo && repo.default_branch);
      if (!defaultBranch) {
        return failure("github", "Cabang default repositori tidak ditemukan.");
      }

      let chosen = null;
      let chosenSha = "";
      if (!spec.candidates.length) {
        chosen = { ref: defaultBranch, subdir: "" };
      } else {
        chosen = spec.candidates.find(function (candidate) {
          return candidate.ref === defaultBranch;
        });
        if (!chosen) {
          for (let index = 0; index < spec.candidates.length; index += 1) {
            const candidate = spec.candidates[index];
            const commitUrl =
              API_ROOT +
              "/repos/" +
              spec.owner +
              "/" +
              spec.repo +
              "/commits/" +
              encodeURIComponent(candidate.ref);
            try {
              const commit = await fetchJson(
                fetcher,
                commitUrl,
                controller ? controller.signal : undefined
              );
              if (commit && commit.sha) {
                chosen = candidate;
                chosenSha = text(commit.sha);
                break;
              }
            } catch (error) {
              if (/HTTP 404|tidak ditemukan/i.test(error && error.message)) continue;
              throw error;
            }
          }
        }
      }
      if (!chosen) {
        return failure("github", "Cabang atau folder GitHub tidak ditemukan.");
      }

      let sha = chosenSha;
      if (!sha) {
        const commitUrl =
          API_ROOT +
          "/repos/" +
          spec.owner +
          "/" +
          spec.repo +
          "/commits/" +
          encodeURIComponent(chosen.ref);
        const commit = await fetchJson(
          fetcher,
          commitUrl,
          controller ? controller.signal : undefined
        );
        sha = text(commit && commit.sha);
      }
      if (!sha) return failure("github", "Commit GitHub tidak ditemukan.");

      const treeUrl =
        API_ROOT +
        "/repos/" +
        spec.owner +
        "/" +
        spec.repo +
        "/git/trees/" +
        encodeURIComponent(sha) +
        "?recursive=1";
      const tree = await fetchJson(fetcher, treeUrl, controller ? controller.signal : undefined);
      if (!tree || !Array.isArray(tree.tree)) {
        return failure("github", "Pohon berkas GitHub tidak valid.");
      }
      if (tree.truncated) {
        return failure("too-large", "Repositori GitHub terlalu besar untuk dipasang. Pasang dari ZIP.");
      }

      const prefix = chosen.subdir ? chosen.subdir + "/" : "";
      const files = [];
      let total = 0;
      for (let index = 0; index < tree.tree.length; index += 1) {
        const item = tree.tree[index];
        if (!isPlainObject(item) || item.type !== "blob") continue;
        const path = text(item.path);
        if (prefix && path.indexOf(prefix) !== 0) continue;
        const relative = prefix ? path.slice(prefix.length) : path;
        if (!safeRelativePath(relative)) {
          return failure("unsafe-path", "Path berkas GitHub tidak aman: " + path + ".");
        }
        const size = Number(item.size) || 0;
        if (size > limits.maxFileBytes) {
          return failure("too-large", "Berkas GitHub melebihi batas ukuran: " + relative + ".");
        }
        total += size;
        if (total > limits.maxTotalBytes) {
          return failure("too-large", "Total isi repositori melebihi batas ukuran paket.");
        }
        files.push({ path: relative, kind: "file", size: size, compressedSize: null });
        if (files.length > limits.maxFiles) {
          return failure("too-many-files", "Repositori melebihi batas " + limits.maxFiles + " berkas.");
        }
      }
      if (!files.length) {
        return failure("empty", "Folder GitHub tidak berisi berkas.");
      }

      const cache = new Map();
      function readText(path) {
        const key = text(path);
        if (cache.has(key)) return cache.get(key);
        const fullPath = prefix ? prefix + key : key;
        const url = RAW_ROOT + "/" + spec.owner + "/" + spec.repo + "/" + sha + "/" + encodePath(fullPath);
        const promise = fetchText(
          fetcher,
          url,
          controller ? controller.signal : undefined,
          limits.maxTextBytes
        );
        cache.set(key, promise);
        return promise;
      }

      return {
        ok: true,
        code: "ok",
        errors: [],
        files: files,
        origin: {
          type: "github",
          owner: spec.owner,
          repo: spec.repo,
          ref: chosen.ref,
          subdir: chosen.subdir,
          sha: sha,
          label:
            "GitHub · " +
            spec.owner +
            "/" +
            spec.repo +
            (chosen.subdir ? "/" + chosen.subdir : "") +
            " (" +
            chosen.ref +
            ")"
        },
        readText: readText
      };
    } catch (error) {
      const message =
        error && error.name === "AbortError"
          ? "Unduhan GitHub melewati batas waktu. Coba lagi."
          : (error && error.message) || "Unduhan GitHub gagal.";
      return failure("github", message);
    } finally {
      if (timeout) clearTimeout(timeout);
    }
  }

  AM.ModuleArchive = {
    LIMITS: {
      maxFiles: DEFAULT_MAX_FILES,
      maxTotalBytes: DEFAULT_MAX_TOTAL,
      maxFileBytes: DEFAULT_MAX_FILE,
      maxCompressionRatio: DEFAULT_MAX_RATIO,
      maxTextBytes: DEFAULT_MAX_TEXT
    },
    parseGitHubInput: parseGitHubInput,
    readZip: readZip,
    readGitHub: readGitHub
  };
})(window.AM = window.AM || {});
