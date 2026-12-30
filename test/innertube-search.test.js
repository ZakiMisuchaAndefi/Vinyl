// SPDX-License-Identifier: GPL-3.0-or-later
const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");

const innertube = require("../api/_innertube");
const searchHandler = require("../api/search");
const rl = require("../api/_ratelimit");

function fakeResponse() {
  const state = { headers: {}, statusCode: 200, body: null };
  return {
    state,
    headersSent: false,
    writableEnded: false,
    setHeader(name, value) {
      state.headers[name] = value;
    },
    status(code) {
      state.statusCode = code;
      return this;
    },
    json(payload) {
      state.body = payload;
      this.headersSent = true;
      return this;
    }
  };
}

beforeEach(() => {
  rl._reset();
});

test("toMusicItem melewati label tipe, menggabung artis multi-run, melewati views, dan membaca durasi", () => {
  const renderer = {
    flexColumns: [
      {
        musicResponsiveListItemFlexColumnRenderer: {
          text: {
            runs: [
              {
                text: "Midnight City",
                navigationEndpoint: { watchEndpoint: { videoId: "dX3k_QDnzHE" } }
              }
            ]
          }
        }
      },
      {
        musicResponsiveListItemFlexColumnRenderer: {
          text: {
            runs: [
              { text: "Song" },
              { text: " • " },
              { text: "Artist A" },
              { text: " & " },
              { text: "Artist B" },
              { text: " • " },
              { text: "12M plays" },
              { text: " • " },
              { text: "4:03" }
            ]
          }
        }
      }
    ]
  };

  const item = innertube.toMusicItem(renderer);
  assert.deepEqual(item, {
    id: "dX3k_QDnzHE",
    url: "https://www.youtube.com/watch?v=dX3k_QDnzHE",
    title: "Midnight City",
    uploaderName: "Artist A & Artist B",
    duration: 243,
    kind: "song",
    source: "ytmusic"
  });
});

test("toMusicItem mengenali label Video dan durasi dari fixedColumns serta fallback videoId navigationEndpoint", () => {
  const renderer = {
    navigationEndpoint: { watchEndpoint: { videoId: "abc123DEF45" } },
    flexColumns: [
      {
        musicResponsiveListItemFlexColumnRenderer: {
          text: { runs: [{ text: "Official Live Session" }] }
        }
      },
      {
        musicResponsiveListItemFlexColumnRenderer: {
          text: {
            runs: [
              { text: "Video" },
              { text: " • " },
              { text: "Channel Name" },
              { text: " • " },
              { text: "2.1M views" }
            ]
          }
        }
      }
    ],
    fixedColumns: [
      {
        musicResponsiveListItemFixedColumnRenderer: {
          text: { runs: [{ text: "5:12" }] }
        }
      }
    ]
  };

  const item = innertube.toMusicItem(renderer);
  assert.equal(item.id, "abc123DEF45");
  assert.equal(item.title, "Official Live Session");
  assert.equal(item.uploaderName, "Channel Name");
  assert.equal(item.duration, 312);
  assert.equal(item.kind, "video");
  assert.equal(item.source, "ytmusic");
});

test("toMusicCardItem mengekstrak hasil teratas dari musicCardShelfRenderer", () => {
  const card = {
    title: {
      runs: [
        {
          text: "Top Song",
          navigationEndpoint: { watchEndpoint: { videoId: "top12345678" } }
        }
      ]
    },
    subtitle: {
      runs: [
        { text: "Song" },
        { text: " • " },
        { text: "Solo Artist" },
        { text: " • " },
        { text: "3:20" }
      ]
    }
  };

  const item = innertube.toMusicCardItem(card);
  assert.deepEqual(item, {
    id: "top12345678",
    url: "https://www.youtube.com/watch?v=top12345678",
    title: "Top Song",
    uploaderName: "Solo Artist",
    duration: 200,
    kind: "song",
    source: "ytmusic"
  });
});

test("toItem mengurai videoRenderer dan lockupViewModel serta mengabaikan lockup non-video", () => {
  const lockupVideo = {
    contentType: "LOCKUP_CONTENT_TYPE_VIDEO",
    contentId: "vidLock1234",
    metadata: {
      lockupMetadataViewModel: {
        title: { content: "Rare Acoustic Track" },
        metadata: {
          contentMetadataViewModel: {
            metadataRows: [
              { metadataParts: [{ text: { content: "Indie Creator" } }] },
              { metadataParts: [{ text: { content: "42K views" } }] }
            ]
          }
        }
      }
    },
    contentImage: {
      thumbnailViewModel: {
        overlays: [
          {
            thumbnailOverlayBadgeViewModel: {
              thumbnailBadges: [
                { thumbnailBadgeViewModel: { text: "3:45" } }
              ]
            }
          }
        ]
      }
    }
  };

  const parsed = innertube.toItem(lockupVideo);
  assert.deepEqual(parsed, {
    id: "vidLock1234",
    url: "https://www.youtube.com/watch?v=vidLock1234",
    title: "Rare Acoustic Track",
    uploaderName: "Indie Creator",
    duration: 225,
    kind: "video",
    source: "youtube"
  });

  const nonVideoLockup = {
    contentType: "LOCKUP_CONTENT_TYPE_PLAYLIST",
    contentId: "PL1234567890"
  };
  assert.equal(innertube.toItem(nonVideoLockup), null);
});

test("mergeSearchResults menaikkan video YouTube yang cocok persis di atas lagu YTM yang tidak relevan", () => {
  const merged = innertube.mergeSearchResults("Lagu Langka Indie 2026", {
    musicSongs: [
      {
        id: "song1111111",
        url: "https://www.youtube.com/watch?v=song1111111",
        title: "Random Pop Song",
        uploaderName: "Other Artist",
        duration: 200,
        kind: "song",
        source: "ytmusic"
      }
    ],
    musicVideos: [],
    ytVideos: [
      {
        id: "vid22222222",
        url: "https://www.youtube.com/watch?v=vid22222222",
        title: "Lagu Langka Indie 2026",
        uploaderName: "Indie Band",
        duration: 215,
        kind: "video",
        source: "youtube"
      }
    ],
    limit: 10
  });

  assert.equal(merged[0].id, "vid22222222");
  assert.equal(merged.length, 2);
});

test("mergeSearchResults memprioritaskan lagu YTM bersih saat kedua sumber cocok pada kueri biasa", () => {
  const merged = innertube.mergeSearchResults("Blue Bird", {
    musicSongs: [
      {
        id: "songAAAAAAA",
        url: "https://www.youtube.com/watch?v=songAAAAAAA",
        title: "Blue Bird",
        uploaderName: "Ikimonogakari",
        duration: 216,
        kind: "song",
        source: "ytmusic"
      }
    ],
    musicVideos: [],
    ytVideos: [
      {
        id: "vidBBBBBBBB",
        url: "https://www.youtube.com/watch?v=vidBBBBBBBB",
        title: "Blue Bird",
        uploaderName: "Ikimonogakari",
        duration: 216,
        kind: "video",
        source: "youtube"
      }
    ],
    limit: 10
  });

  assert.equal(merged[0].id, "songAAAAAAA");
});

test("mergeSearchResults mendorong hasil video saat kueri berniat video (live/cover/mv)", () => {
  const merged = innertube.mergeSearchResults("Rewrite The Stars live", {
    musicSongs: [
      {
        id: "songStudio1",
        url: "https://www.youtube.com/watch?v=songStudio1",
        title: "Rewrite The Stars",
        uploaderName: "Zac Efron",
        duration: 217,
        kind: "song",
        source: "ytmusic"
      }
    ],
    musicVideos: [],
    ytVideos: [
      {
        id: "vidLive1234",
        url: "https://www.youtube.com/watch?v=vidLive1234",
        title: "Rewrite The Stars (Live)",
        uploaderName: "Zac Efron",
        duration: 220,
        kind: "video",
        source: "youtube"
      }
    ],
    limit: 10
  });

  assert.equal(merged[0].id, "vidLive1234");
});

test("mergeSearchResults melakukan deduplikasi videoId, menyimpan metadata song, dan mengisi durasi", () => {
  const merged = innertube.mergeSearchResults("Starboy", {
    musicSongs: [
      {
        id: "sameId12345",
        url: "https://www.youtube.com/watch?v=sameId12345",
        title: "Starboy",
        uploaderName: "The Weeknd",
        duration: 0,
        kind: "song",
        source: "ytmusic"
      }
    ],
    musicVideos: [],
    ytVideos: [
      {
        id: "sameId12345",
        url: "https://www.youtube.com/watch?v=sameId12345",
        title: "The Weeknd - Starboy (Official Video)",
        uploaderName: "TheWeekndVEVO",
        duration: 230,
        kind: "video",
        source: "youtube"
      }
    ],
    limit: 10
  });

  assert.equal(merged.length, 1);
  assert.equal(merged[0].kind, "song");
  assert.equal(merged[0].source, "ytmusic");
  assert.equal(merged[0].duration, 230);
});

test("mergeSearchResults mendukung judul non-Latin (Jepang/Korea)", () => {
  const merged = innertube.mergeSearchResults("夜に駆ける", {
    musicSongs: [
      {
        id: "jpOther1234",
        url: "https://www.youtube.com/watch?v=jpOther1234",
        title: "群青",
        uploaderName: "YOASOBI",
        duration: 248,
        kind: "song",
        source: "ytmusic"
      }
    ],
    musicVideos: [],
    ytVideos: [
      {
        id: "jpMatch1234",
        url: "https://www.youtube.com/watch?v=jpMatch1234",
        title: "夜に駆ける",
        uploaderName: "YOASOBI",
        duration: 261,
        kind: "video",
        source: "youtube"
      }
    ],
    limit: 10
  });

  assert.equal(merged[0].id, "jpMatch1234");
});

test("encodeCursor dan decodeCursor bolak-balik serta menolak token tidak valid", () => {
  const encoded = innertube.encodeCursor({ m: "tokM", mv: "tokMV", v: "tokV" });
  assert.ok(encoded.startsWith("v2:"));
  assert.deepEqual(innertube.decodeCursor(encoded), {
    m: "tokM",
    mv: "tokMV",
    v: "tokV"
  });
  assert.equal(innertube.encodeCursor({ m: "", mv: "", v: "" }), "");
  assert.equal(innertube.decodeCursor("legacy-token"), null);
  assert.equal(innertube.decodeCursor("v2:!!!not-valid-base64!!!"), null);
});

test("api/search menolak kueri kosong pada berbagai scope tanpa merusak kontrak", async () => {
  for (const scope of ["all", "music", "video"]) {
    const req = {
      method: "GET",
      query: { q: "", scope },
      headers: { "accept-language": "id-ID,id;q=0.9" },
      socket: { remoteAddress: "203.0.113.42" }
    };
    const res = fakeResponse();
    await searchHandler(req, res);
    assert.equal(res.state.statusCode, 400);
    assert.equal(typeof res.state.body.error, "string");
  }
});
