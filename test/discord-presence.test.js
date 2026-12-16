// SPDX-License-Identifier: GPL-3.0-or-later
const { test } = require("node:test");
const assert = require("node:assert/strict");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const {
  OP_HANDSHAKE,
  OP_FRAME,
  parseClientId,
  sanitizeText,
  encodeFrame,
  decodeFrames,
  presenceActivity,
  createDiscordPresence
} = require("../electron/discord-presence");

function waitFor(check, timeout) {
  const limit = timeout || 2000;
  const started = Date.now();
  return new Promise(function (resolve, reject) {
    function tick() {
      let value;
      try {
        value = check();
      } catch (error) {
        reject(error);
        return;
      }
      if (value) {
        resolve(value);
        return;
      }
      if (Date.now() - started > limit) {
        reject(new Error("timeout menunggu kondisi"));
        return;
      }
      setTimeout(tick, 10);
    }
    tick();
  });
}

function pipePath(name) {
  if (process.platform === "win32") {
    return "\\\\.\\pipe\\vinyl-test-" + name + "-" + process.pid + "-" + Math.random().toString(16).slice(2);
  }
  return path.join(os.tmpdir(), "vinyl-test-" + name + "-" + process.pid + "-" + Math.random().toString(16).slice(2) + ".sock");
}

function startFakeDiscord(socketPath) {
  const frames = [];
  const sockets = new Set();
  const server = net.createServer(function (socket) {
    sockets.add(socket);
    let pending = Buffer.alloc(0);
    socket.on("close", function () {
      sockets.delete(socket);
    });
    socket.on("error", function () {});
    socket.on("data", function (chunk) {
      pending = pending.length ? Buffer.concat([pending, chunk]) : Buffer.from(chunk);
      const parsed = decodeFrames(pending);
      pending = parsed.rest;
      parsed.frames.forEach(function (frame) {
        frames.push(frame);
        if (frame.opcode === OP_HANDSHAKE) {
          socket.write(encodeFrame(OP_FRAME, { cmd: "DISPATCH", evt: "READY", data: { v: 1 } }));
        }
      });
    });
  });
  return new Promise(function (resolve, reject) {
    server.once("error", reject);
    server.listen(socketPath, function () {
      resolve({
        server,
        frames,
        sockets,
        close: function () {
          sockets.forEach(function (socket) {
            try {
              socket.destroy();
            } catch (error) {
              /* abaikan */
            }
          });
          return new Promise(function (done) {
            server.close(function () {
              done();
            });
          });
        }
      });
    });
  });
}

function setActivityFrames(frames) {
  return frames.filter(function (frame) {
    return frame.opcode === OP_FRAME && frame.data && frame.data.cmd === "SET_ACTIVITY";
  });
}

test("parseClientId hanya menerima angka 15-25 digit", function () {
  assert.equal(parseClientId(" 123456789012345678 "), "123456789012345678");
  assert.equal(parseClientId("12345"), "");
  assert.equal(parseClientId("12345678901234567a"), "");
  assert.equal(parseClientId("12345678901234567890123456"), "");
  assert.equal(parseClientId(null), "");
});

test("sanitizeText membersihkan kontrol dan memotong panjang", function () {
  assert.equal(sanitizeText("  A\u0000B\nC\u0007  "), "A B C");
  assert.equal(sanitizeText("x".repeat(200), 128).length, 128);
});

test("presenceActivity menyusun detail, art, dan timestamp dalam milidetik", function () {
  const now = 1700000000000;
  const activity = presenceActivity(
    {
      title: "Sewindu",
      artist: "Mocca",
      album: "Home",
      art: "https://i.ytimg.com/vi/abc/hqdefault.jpg",
      playing: true,
      position: 30,
      duration: 200
    },
    now
  );
  assert.equal(activity.details, "Sewindu");
  assert.equal(activity.state, "Mocca • Home");
  assert.equal(activity.type, 2);
  assert.equal(activity.instance, false);
  assert.equal(activity.assets.large_image, "https://i.ytimg.com/vi/abc/hqdefault.jpg");
  assert.equal(activity.timestamps.start, now - 30000);
  assert.equal(activity.timestamps.end, now - 30000 + 200000);
});

test("presenceActivity saat jeda tanpa timestamp dan menolak art non-HTTPS", function () {
  const activity = presenceActivity(
    {
      title: "Sewindu",
      artist: "Mocca",
      art: "http://example.com/a.png",
      playing: false,
      position: 12,
      duration: 200
    },
    1700000000000
  );
  assert.equal(activity.timestamps, undefined);
  assert.equal(activity.assets, undefined);
  assert.equal(presenceActivity({ title: "" }, 1), null);
});

test("presenceActivity memotong judul dan memastikan panjang minimum", function () {
  const long = presenceActivity({ title: "T".repeat(300), artist: "A", playing: false }, 1);
  assert.equal(long.details.length, 128);
  assert.equal(long.state, "A ");
  assert.equal(presenceActivity({ title: "X", playing: false }, 1).details, "X ");
});

test("encodeFrame/decodeFrames menangani frame terpotong", function () {
  const first = encodeFrame(OP_HANDSHAKE, { v: 1, client_id: "123456789012345678" });
  const second = encodeFrame(OP_FRAME, { cmd: "DISPATCH", evt: "READY" });
  const joined = Buffer.concat([first, second]);
  const parsedA = decodeFrames(joined.slice(0, 5));
  assert.equal(parsedA.frames.length, 0);
  assert.equal(parsedA.rest.length, 5);
  const parsedB = decodeFrames(Buffer.concat([parsedA.rest, joined.slice(5)]));
  assert.equal(parsedB.frames.length, 2);
  assert.equal(parsedB.frames[0].opcode, OP_HANDSHAKE);
  assert.equal(parsedB.frames[0].data.client_id, "123456789012345678");
  assert.equal(parsedB.frames[1].data.evt, "READY");
  assert.equal(parsedB.rest.length, 0);
});

test("klien Discord mengirim handshake, activity, jeda, seek, clear, dan berhenti", async function (t) {
  const socketPath = pipePath("ipc");
  const fake = await startFakeDiscord(socketPath);
  const client = createDiscordPresence({
    socketPath: socketPath,
    minSendIntervalMs: 0,
    retryDelayMs: 100,
    reconnectDelayMs: 100,
    connectTimeoutMs: 500,
    pid: 4242
  });
  t.after(async function () {
    client.destroy();
    await fake.close();
  });

  const statuses = [];
  client.onStatus(function (status) {
    statuses.push(status.state);
  });

  client.update({ enabled: false });
  assert.equal(client.status().state, "disabled");
  assert.equal(fake.frames.length, 0);

  const playing = {
    enabled: true,
    clientId: "123456789012345678",
    track: { title: "Sewindu", artist: "Mocca", album: "Home", art: "https://i.ytimg.com/a.jpg" },
    isPlaying: true,
    position: 10,
    duration: 180
  };

  client.update(playing);
  await waitFor(function () {
    return setActivityFrames(fake.frames).length >= 1;
  });
  await waitFor(function () {
    return client.status().state === "connected";
  });

  const handshake = fake.frames.find(function (frame) {
    return frame.opcode === OP_HANDSHAKE;
  });
  assert.deepEqual(handshake.data, { v: 1, client_id: "123456789012345678" });
  assert.ok(statuses.includes("connecting"));
  assert.ok(statuses.includes("connected"));

  const firstActivity = setActivityFrames(fake.frames)[0].data;
  assert.equal(firstActivity.args.pid, 4242);
  assert.equal(firstActivity.args.activity.details, "Sewindu");
  assert.equal(firstActivity.args.activity.state, "Mocca • Home");
  assert.ok(firstActivity.args.activity.timestamps.start > 0);
  assert.equal(typeof firstActivity.nonce, "string");

  // Pembaruan rutin dengan posisi maju wajar tidak mengirim ulang.
  client.update(Object.assign({}, playing, { position: 11 }));
  await new Promise(function (resolve) {
    setTimeout(resolve, 60);
  });
  assert.equal(setActivityFrames(fake.frames).length, 1);

  // Seek besar memicu pembaruan timestamp.
  client.update(Object.assign({}, playing, { position: 90 }));
  await waitFor(function () {
    return setActivityFrames(fake.frames).length >= 2;
  });

  // Jeda menghilangkan timestamp.
  client.update(Object.assign({}, playing, { isPlaying: false, position: 90 }));
  await waitFor(function () {
    return setActivityFrames(fake.frames).length >= 3;
  });
  const paused = setActivityFrames(fake.frames)[2].data.args.activity;
  assert.equal(paused.details, "Sewindu");
  assert.equal(paused.timestamps, undefined);

  // Tanpa trek -> activity null (membersihkan status).
  client.update(Object.assign({}, playing, { track: null }));
  await waitFor(function () {
    return setActivityFrames(fake.frames).length >= 4;
  });
  assert.equal(setActivityFrames(fake.frames)[3].data.args.activity, null);

  // Nonaktif -> clear activity dan tutup koneksi.
  client.update({ enabled: false });
  assert.equal(client.status().state, "disabled");
  await waitFor(function () {
    return fake.sockets.size === 0;
  });
});

test("klien mencoba lagi saat Discord baru berjalan", async function (t) {
  const socketPath = pipePath("retry");
  const client = createDiscordPresence({
    socketPath: socketPath,
    minSendIntervalMs: 0,
    retryDelayMs: 80,
    reconnectDelayMs: 80,
    connectTimeoutMs: 300,
    pid: 7
  });
  let fake = null;
  t.after(async function () {
    client.destroy();
    if (fake) await fake.close();
  });

  client.update({
    enabled: true,
    clientId: "123456789012345678",
    track: { title: "Pilu Membiru", artist: "Kunto Aji" },
    isPlaying: true,
    position: 0,
    duration: 200
  });
  await waitFor(function () {
    return client.status().state === "not-running";
  });

  fake = await startFakeDiscord(socketPath);
  await waitFor(function () {
    return client.status().state === "connected";
  }, 5000);
  await waitFor(function () {
    return setActivityFrames(fake.frames).length >= 1;
  }, 2000);
  assert.equal(setActivityFrames(fake.frames)[0].data.args.activity.details, "Pilu Membiru");
});

test("klien menolak client id kosong atau tidak valid tanpa membuka koneksi", async function (t) {
  const socketPath = pipePath("invalid");
  const client = createDiscordPresence({ socketPath: socketPath, connectTimeoutMs: 100 });
  t.after(function () {
    client.destroy();
  });
  client.update({ enabled: true, clientId: "abc", track: { title: "Lagu", artist: "Artis" } });
  assert.equal(client.status().state, "no-client-id");
  client.update({ enabled: true, clientId: "", track: { title: "Lagu", artist: "Artis" } });
  assert.equal(client.status().state, "no-client-id");
  client.update({ enabled: true, clientId: "123456789012345678", track: { title: "Lagu", artist: "Artis" } });
  assert.equal(client.status().state, "connecting");
});
