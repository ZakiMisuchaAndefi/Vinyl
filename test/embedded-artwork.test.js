// SPDX-License-Identifier: GPL-3.0-or-later
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const UTILS_SOURCE = fs.readFileSync(path.join(ROOT, "js", "utils.js"), "utf8");
const METADATA_SOURCE = fs.readFileSync(path.join(ROOT, "js", "metadata.js"), "utf8");
const LIBRARY_SOURCE = fs.readFileSync(path.join(ROOT, "js", "library.js"), "utf8");

// PNG 1x1 valid; cukup untuk memastikan byte sampul diambil apa adanya.
const IMAGE = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64"
);

function u32be(value) {
  const out = Buffer.alloc(4);
  out.writeUInt32BE(value >>> 0, 0);
  return out;
}

function u32le(value) {
  const out = Buffer.alloc(4);
  out.writeUInt32LE(value >>> 0, 0);
  return out;
}

function syncsafe(value) {
  return Buffer.from([
    (value >> 21) & 0x7f,
    (value >> 14) & 0x7f,
    (value >> 7) & 0x7f,
    value & 0x7f
  ]);
}

function id3Frame(id, payload) {
  return Buffer.concat([
    Buffer.from(id, "ascii"),
    u32be(payload.length),
    Buffer.from([0, 0]),
    payload
  ]);
}

function id3Text(id, text) {
  return id3Frame(id, Buffer.concat([Buffer.from([0]), Buffer.from(text, "utf8")]));
}

function id3Tag(frames) {
  const body = Buffer.concat(frames);
  return Buffer.concat([Buffer.from("ID3", "ascii"), Buffer.from([3, 0, 0]), syncsafe(body.length), body]);
}

function id3PictureTag() {
  return id3Tag([
    id3Text("TIT2", "Lagu ID3"),
    id3Text("TPE1", "Artis ID3"),
    id3Text("TALB", "Album ID3"),
    id3Frame(
      "APIC",
      Buffer.concat([
        Buffer.from([0]),
        Buffer.from("image/png\0", "latin1"),
        Buffer.from([3]),
        Buffer.from([0]),
        IMAGE
      ])
    )
  ]);
}

function flacPictureBlock(type) {
  const mime = Buffer.from("image/png", "latin1");
  return Buffer.concat([
    u32be(type),
    u32be(mime.length),
    mime,
    u32be(0),
    u32be(1),
    u32be(1),
    u32be(24),
    u32be(0),
    u32be(IMAGE.length),
    IMAGE
  ]);
}

function vorbisComments(entries) {
  const vendor = Buffer.from("uji", "utf8");
  return Buffer.concat([
    u32le(vendor.length),
    vendor,
    u32le(entries.length),
    ...entries.map((entry) => {
      const bytes = Buffer.from(entry, "utf8");
      return Buffer.concat([u32le(bytes.length), bytes]);
    })
  ]);
}

function flacBlock(type, payload, last) {
  return Buffer.concat([
    Buffer.from([(last ? 0x80 : 0) | type, (payload.length >> 16) & 0xff, (payload.length >> 8) & 0xff, payload.length & 0xff]),
    payload
  ]);
}

function buildFlacWithPictureBlock() {
  return Buffer.concat([
    Buffer.from("fLaC", "ascii"),
    flacBlock(0, Buffer.alloc(34), false),
    flacBlock(
      4,
      vorbisComments(["TITLE=Lagu FLAC", "ARTIST=Artis FLAC", "ALBUM=Album FLAC"]),
      false
    ),
    flacBlock(6, flacPictureBlock(3), true)
  ]);
}

function buildFlacWithCommentCover() {
  const encoded = flacPictureBlock(3).toString("base64");
  return Buffer.concat([
    Buffer.from("fLaC", "ascii"),
    flacBlock(0, Buffer.alloc(34), false),
    flacBlock(
      4,
      vorbisComments([
        "TITLE=Lagu Komentar",
        "ARTIST=Artis Komentar",
        "ALBUM=Album Komentar",
        "METADATA_BLOCK_PICTURE=" + encoded
      ]),
      true
    )
  ]);
}

function atom(type, payload) {
  return Buffer.concat([u32be(8 + payload.length), Buffer.from(type, "latin1"), payload]);
}

function mp4Data(typeIndicator, payload) {
  return atom("data", Buffer.concat([u32be(typeIndicator), u32be(0), payload]));
}

function buildM4aWithCover() {
  const ilst = atom(
    "ilst",
    Buffer.concat([
      atom("\u00a9nam", mp4Data(1, Buffer.from("Lagu M4A", "utf8"))),
      atom("\u00a9ART", mp4Data(1, Buffer.from("Artis M4A", "utf8"))),
      atom("\u00a9alb", mp4Data(1, Buffer.from("Album M4A", "utf8"))),
      atom("covr", mp4Data(14, IMAGE))
    ])
  );
  const meta = atom("meta", Buffer.concat([Buffer.alloc(4), ilst]));
  const moov = atom("moov", atom("udta", meta));
  const ftyp = atom("ftyp", Buffer.from("M4A \0\0\0\0M4A mp42isom", "latin1"));
  return Buffer.concat([ftyp, moov]);
}

function oggPage(packet, sequence) {
  const segments = [];
  for (let offset = 0; offset < packet.length; offset += 255) {
    segments.push(Math.min(255, packet.length - offset));
  }
  if (!segments.length || packet.length % 255 === 0) segments.push(0);
  const header = Buffer.alloc(27);
  header.write("OggS", 0, "latin1");
  header[4] = 0;
  header[5] = 0;
  header.writeUInt32LE(sequence, 18);
  header[26] = segments.length;
  return Buffer.concat([header, Buffer.from(segments), packet]);
}

function buildOggWithCover(opus) {
  const comment = Buffer.concat([
    Buffer.from(opus ? "OpusTags" : "\x03vorbis", "latin1"),
    vorbisComments([
      "TITLE=" + (opus ? "Lagu Opus" : "Lagu OGG"),
      "ARTIST=Artis OGG",
      "ALBUM=Album OGG",
      "METADATA_BLOCK_PICTURE=" + flacPictureBlock(3).toString("base64")
    ])
  ]);
  const identification = Buffer.from(opus ? "OpusHead" : "\x01vorbis", "latin1");
  return Buffer.concat([
    oggPage(identification, 0),
    oggPage(comment, 1)
  ]);
}

function wavChunk(id, payload) {
  return Buffer.concat([
    Buffer.from(id, "ascii"),
    u32le(payload.length),
    payload,
    payload.length % 2 ? Buffer.from([0]) : Buffer.alloc(0)
  ]);
}

function buildWavWithId3() {
  const fmt = Buffer.alloc(16);
  fmt.writeUInt16LE(1, 0);
  fmt.writeUInt16LE(1, 2);
  fmt.writeUInt32LE(44100, 4);
  fmt.writeUInt32LE(88200, 8);
  fmt.writeUInt16LE(2, 12);
  fmt.writeUInt16LE(16, 14);
  const body = Buffer.concat([
    Buffer.from("WAVE", "ascii"),
    wavChunk("fmt ", fmt),
    wavChunk("id3 ", id3PictureTag()),
    wavChunk("data", Buffer.alloc(64))
  ]);
  return Buffer.concat([Buffer.from("RIFF", "ascii"), u32le(body.length), body]);
}

function createBaseGlobals() {
  const window = {};
  window.window = window;
  window.atob = (value) => Buffer.from(String(value), "base64").toString("binary");
  window.btoa = (value) => Buffer.from(String(value), "binary").toString("base64");
  window.setTimeout = (handler, delay) => setTimeout(handler, delay || 0);
  window.clearTimeout = (id) => clearTimeout(id);
  return window;
}

function bootMetadata() {
  const window = createBaseGlobals();
  const sandbox = {
    window,
    console,
    Blob,
    TextDecoder,
    atob: window.atob,
    btoa: window.btoa,
    Uint8Array,
    ArrayBuffer,
    Date,
    Number,
    String,
    Math,
    Object,
    Array,
    Error,
    RegExp,
    JSON,
    parseInt,
    parseFloat,
    isNaN
  };
  vm.createContext(sandbox);
  vm.runInContext(UTILS_SOURCE, sandbox, { filename: "js/utils.js" });
  vm.runInContext(METADATA_SOURCE, sandbox, { filename: "js/metadata.js" });
  return window.AM.Metadata;
}

async function assertCover(meta, expectedTitle, label) {
  assert.equal(meta.title, expectedTitle, label + " judul");
  assert.ok(meta.cover, label + " harus punya sampul tertanam");
  assert.equal(meta.cover.mime, "image/png", label + " MIME");
  assert.equal(meta.cover.blob.size, IMAGE.length, label + " ukuran");
  const bytes = Buffer.from(await meta.cover.blob.arrayBuffer());
  assert.deepEqual(bytes, IMAGE, label + " byte sampul utuh");
}

function bootLibrary() {
  const window = createBaseGlobals();
  let objectUrlSeq = 0;
  window.URL = {
    createObjectURL(blob) {
      objectUrlSeq += 1;
      return "blob:test/" + objectUrlSeq + "/" + (blob && blob.size);
    },
    revokeObjectURL() {}
  };
  const listen = new Map();
  const document = {
    createElement() {
      return {
        preload: "",
        duration: 12,
        src: "",
        addEventListener(type, handler) {
          if (type === "loadedmetadata") window.setTimeout(handler, 0);
        },
        removeAttribute() {},
        load() {}
      };
    }
  };
  const sandbox = {
    window,
    document,
    navigator: { platform: "" },
    console,
    Blob,
    File,
    URL: window.URL,
    TextDecoder,
    atob: window.atob,
    btoa: window.btoa,
    Uint8Array,
    ArrayBuffer,
    DataView,
    Date,
    Number,
    String,
    Math,
    Object,
    Array,
    Error,
    TypeError,
    RegExp,
    JSON,
    Map,
    Set,
    Promise,
    parseInt,
    parseFloat,
    isNaN,
    setTimeout,
    clearTimeout
  };
  vm.createContext(sandbox);
  vm.runInContext(UTILS_SOURCE, sandbox, { filename: "js/utils.js" });
  vm.runInContext(METADATA_SOURCE, sandbox, { filename: "js/metadata.js" });
  vm.runInContext(LIBRARY_SOURCE, sandbox, { filename: "js/library.js" });
  return { window, sandbox, document, listen };
}

function createFakeDb(seed) {
  const stores = {};
  ["tracks", "files", "covers", "playlists", "settings", "history"].forEach((name) => {
    stores[name] = new Map();
  });
  Object.entries(seed || {}).forEach(([name, values]) => {
    values.forEach((value) => stores[name].set(value.id || value.key, value));
  });
  return {
    stores,
    async open() {},
    async getAll(name) {
      return Array.from(stores[name].values());
    },
    async get(name, key) {
      return stores[name].get(key) || null;
    },
    async putMany(name, values, extra) {
      (values || []).forEach((value) => stores[name].set(value.id || value.key, value));
      Object.entries(extra || {}).forEach(([target, list]) => {
        (list || []).forEach((value) => stores[target].set(value.id || value.key, value));
      });
    },
    async put(name, value) {
      stores[name].set(value.id || value.key, value);
      return value;
    },
    async removeMany(entries) {
      entries.forEach(([name, keys]) => (keys || []).forEach((key) => stores[name].delete(key)));
    },
    async clearAll() {
      Object.values(stores).forEach((map) => map.clear());
    },
    transaction(name) {
      return {
        objectStore() {
          return {
            clear() {
              stores[name].clear();
            }
          };
        },
        set oncomplete(fn) {
          if (fn) Promise.resolve().then(fn);
        },
        set onerror(fn) {},
        set onabort(fn) {}
      };
    }
  };
}

test("metadata membaca sampul tertanam dari MP3 ID3v2 APIC", async () => {
  const M = bootMetadata();
  const meta = M.parseBuffer(id3PictureTag(), "lagu.mp3");
  await assertCover(meta, "Lagu ID3", "MP3");
  assert.equal(meta.artist, "Artis ID3");
  assert.equal(meta.album, "Album ID3");
});

test("metadata membaca blok gambar FLAC (tipe 6) dengan urutan field benar", async () => {
  const M = bootMetadata();
  const meta = M.parseBuffer(buildFlacWithPictureBlock(), "lagu.flac");
  await assertCover(meta, "Lagu FLAC", "FLAC PICTURE");
  assert.equal(meta.artist, "Artis FLAC");
  assert.equal(meta.album, "Album FLAC");
});

test("metadata membaca METADATA_BLOCK_PICTURE pada komentar FLAC", async () => {
  const M = bootMetadata();
  const meta = M.parseBuffer(buildFlacWithCommentCover(), "lagu.flac");
  await assertCover(meta, "Lagu Komentar", "FLAC komentar");
});

test("metadata membaca sampul tertanam dari M4A covr", async () => {
  const M = bootMetadata();
  const meta = M.parseBuffer(buildM4aWithCover(), "lagu.m4a");
  await assertCover(meta, "Lagu M4A", "M4A");
  assert.equal(meta.artist, "Artis M4A");
  assert.equal(meta.album, "Album M4A");
});

test("metadata membaca sampul tertanam dari OGG Vorbis dan Opus", async () => {
  const M = bootMetadata();
  for (const opus of [false, true]) {
    const meta = M.parseBuffer(buildOggWithCover(opus), opus ? "lagu.opus" : "lagu.ogg");
    await assertCover(meta, opus ? "Lagu Opus" : "Lagu OGG", opus ? "Opus" : "OGG");
    assert.equal(meta.artist, "Artis OGG");
    assert.equal(meta.album, "Album OGG");
  }
});

test("metadata membaca sampul tertanam dari chunk id3 WAV", async () => {
  const M = bootMetadata();
  const meta = M.parseBuffer(buildWavWithId3(), "lagu.wav");
  await assertCover(meta, "Lagu ID3", "WAV");
});

test("impor FLAC memakai sampul tertanam dan tidak mengubah blob audio", async () => {
  const bytes = buildFlacWithPictureBlock();
  const { window } = bootLibrary();
  const L = window.AM.Library;
  await L.init();
  let progress = null;
  L.on("importdone", (detail) => {
    progress = detail;
  });
  const file = new File([bytes], "lagu.flac", { type: "audio/flac", lastModified: 1700000000000 });
  const summary = await L.importFiles([file]);
  await L.ensureDurations();
  assert.equal(summary.added, 1);
  assert.equal(summary.failed, 0);
  assert.ok(progress);
  const track = L.getTrack(summary.addedIds[0]);
  assert.ok(track.coverId, "lagu impor harus punya coverId");
  const cover = L.coverURL(track.coverId);
  assert.ok(cover && cover.startsWith("blob:"));
  assert.equal(L.trackArt(track), cover);
  assert.notEqual(L.trackArt(track), window.AM.Utils.generatedArt(track.album, { label: track.album }));
  assert.equal(L.albumArt(L.getAlbum(track.albumKey)), cover);
  assert.equal(L.artistArt(L.getArtist(track.artistKey)), cover);
  const stored = await L.getAudioBlob(track.id);
  assert.deepEqual(Buffer.from(await stored.arrayBuffer()), bytes);
});

test("backfill menambahkan sampul tertanam untuk lagu lama tanpa coverId", async () => {
  const bytes = buildFlacWithPictureBlock();
  const file = new File([bytes], "lama.flac", { type: "audio/flac", lastModified: 1700000000000 });
  const db = createFakeDb({
    tracks: [
      {
        id: "trk_lama",
        title: "Lagu Lama",
        artist: "Artis Lama",
        album: "Album Lama",
        albumArtist: "Artis Lama",
        duration: 12,
        addedAt: 1700000000000,
        updatedAt: 1700000000000,
        fileName: "lama.flac",
        fileType: "audio/flac",
        size: bytes.length
      }
    ],
    files: [
      {
        id: "trk_lama",
        blob: file,
        name: "lama.flac",
        type: "audio/flac",
        size: bytes.length,
        lastModified: 1700000000000
      }
    ]
  });
  const { window } = bootLibrary();
  window.AM.DB = db;
  const L = window.AM.Library;
  await L.init();
  await L.backfillCovers();
  const track = L.getTrack("trk_lama");
  assert.ok(track.coverId, "backfill harus mengisi coverId");
  assert.equal(track.coverScanned, true);
  const cover = L.coverURL(track.coverId);
  assert.ok(cover && cover.startsWith("blob:"));
  assert.equal(L.trackArt(track), cover);
  assert.equal(L.albumArt(L.getAlbum(track.albumKey)), cover);
  assert.ok(db.stores.covers.has(track.coverId));
  assert.equal(db.stores.tracks.get("trk_lama").coverId, track.coverId);
  const stored = await L.getAudioBlob("trk_lama");
  assert.deepEqual(Buffer.from(await stored.arrayBuffer()), bytes);
});

test("impor ulang file untuk lagu cadangan yang hilang mengambil sampul tertanam", async () => {
  const bytes = buildFlacWithPictureBlock();
  const lastModified = 1700000001234;
  const fingerprint = [
    "pulih.flac",
    bytes.length,
    lastModified,
    "artis flac",
    "lagu flac",
    "album flac"
  ].join("|");
  const db = createFakeDb({
    tracks: [
      {
        id: "trk_pulih",
        title: "Lagu FLAC",
        artist: "Artis FLAC",
        album: "Album FLAC",
        albumArtist: "Artis FLAC",
        duration: 12,
        addedAt: 1700000000000,
        updatedAt: 1700000000000,
        fileName: "pulih.flac",
        fileType: "audio/flac",
        size: bytes.length,
        missingFile: true,
        coverId: "cvr_hilang",
        fingerprint
      }
    ]
  });
  const { window } = bootLibrary();
  window.AM.DB = db;
  const L = window.AM.Library;
  await L.init();
  const file = new File([bytes], "pulih.flac", { type: "audio/flac", lastModified });
  const summary = await L.importFiles([file]);
  assert.equal(summary.restored, 1);
  assert.equal(summary.added, 0);
  const track = L.getTrack("trk_pulih");
  assert.equal(track.missingFile, false);
  assert.ok(track.coverId && track.coverId !== "cvr_hilang");
  assert.equal(track.coverScanned, true);
  assert.ok(db.stores.covers.has(track.coverId));
  assert.ok(L.coverURL(track.coverId));
  assert.equal(L.trackArt(track), L.coverURL(track.coverId));
  const stored = await L.getAudioBlob("trk_pulih");
  assert.deepEqual(Buffer.from(await stored.arrayBuffer()), bytes);
});
