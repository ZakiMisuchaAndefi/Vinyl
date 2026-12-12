// SPDX-License-Identifier: GPL-3.0-or-later
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const SOURCE = fs.readFileSync(
  path.join(ROOT, "js", "module-log.js"),
  "utf8"
);

function boot() {
  const window = {};
  const sandbox = { window, console };
  vm.createContext(sandbox);
  vm.runInContext(SOURCE, sandbox, { filename: "js/module-log.js" });
  return window.AM.ModuleLog;
}

function create(log, options) {
  let tick = 0;
  const logger = log.createLogger(
    "acme.source",
    Object.assign(
      {
        now: function () {
          tick += 1;
          return tick * 1000;
        }
      },
      options || {}
    )
  );
  assert.ok(logger);
  return logger;
}

test("createLogger menolak id kosong atau tidak aman", function () {
  const log = boot();
  for (const id of ["", null, "a".repeat(65), "../evil", "a:b", "a b"]) {
    assert.equal(log.createLogger(id), null);
  }
  assert.ok(log.createLogger("acme.source"));
});

test("level di bawah minLevel diabaikan", function () {
  const log = boot();
  const logger = create(log, { minLevel: "warn" });
  assert.equal(logger.debug("debug"), null);
  assert.equal(logger.info("info"), null);
  assert.equal(logger.warn("warn").level, "warn");
  assert.equal(logger.error("error").level, "error");
  assert.equal(logger.entries().length, 2);
});

test("entri menyimpan waktu, level, pesan, dan detail", function () {
  const log = boot();
  const logger = create(log);
  const entry = logger.info("halo", { jumlah: 2 });
  assert.equal(entry.at, 1000);
  assert.equal(entry.level, "info");
  assert.equal(entry.message, "halo");
  assert.equal(JSON.stringify(entry.detail), JSON.stringify({ jumlah: 2 }));
  assert.equal(logger.count(), 1);
});

test("waktu yang rusak menjadi 0 dan pesan dipotong", function () {
  const log = boot();
  const logger = log.createLogger("acme.source", {
    now: function () {
      return NaN;
    }
  });
  const entry = logger.info("x".repeat(800));
  assert.equal(entry.at, 0);
  assert.equal(entry.message.length, 500);
});

test("ring buffer membuang entri tertua", function () {
  const log = boot();
  const logger = create(log, { maxEntries: 3 });
  logger.info("satu");
  logger.info("dua");
  logger.info("tiga");
  logger.info("empat");
  assert.equal(logger.count(), 3);
  assert.deepEqual(
    Array.from(logger.entries()).map(function (entry) {
      return entry.message;
    }),
    ["dua", "tiga", "empat"]
  );
});

test("maxEntries dirapikan ke batas aman", function () {
  const log = boot();
  assert.equal(create(log, { maxEntries: 0 }).maxEntries, 1);
  assert.equal(create(log, { maxEntries: 99999 }).maxEntries, 1000);
  assert.equal(create(log, { maxEntries: "x" }).maxEntries, log.DEFAULT_MAX_ENTRIES);
});

test("kunci sensitif diredaksi tanpa mengubah kunci lain", function () {
  const log = boot();
  const logger = create(log);
  const entry = logger.warn("masuk", {
    user: "zaki",
    password: "rahasia",
    accessToken: "abc",
    apiKey: "k",
    cookie: "c",
    sessionId: "s",
    nested: { Authorization: "Bearer x", keep: 1 }
  });
  const detail = entry.detail;
  assert.equal(detail.user, "zaki");
  assert.equal(detail.password, "[redacted]");
  assert.equal(detail.accessToken, "[redacted]");
  assert.equal(detail.apiKey, "[redacted]");
  assert.equal(detail.cookie, "[redacted]");
  assert.equal(detail.sessionId, "[redacted]");
  assert.equal(detail.nested.Authorization, "[redacted]");
  assert.equal(detail.nested.keep, 1);
});

test("token di query string diredaksi", function () {
  const log = boot();
  assert.equal(
    log.redactText("https://x.test/a?access_token=abc&x=1"),
    "https://x.test/a?access_token=[redacted]&x=1"
  );
  assert.equal(
    log.redactText("password=hunter2&user=a"),
    "password=[redacted]&user=a"
  );
  assert.equal(log.redactText("tanpa rahasia"), "tanpa rahasia");
});

test("sanitize menangani melingkar, kedalaman, dan array besar", function () {
  const log = boot();
  const circular = { name: "x" };
  circular.self = circular;
  const clean = log.sanitize(circular);
  assert.equal(clean.name, "x");
  assert.equal(clean.self, "[circular]");

  let deep = "ujung";
  for (let index = 0; index < 8; index += 1) deep = { next: deep };
  let cursor = log.sanitize(deep);
  let steps = 0;
  while (cursor && typeof cursor === "object" && cursor.next) {
    cursor = cursor.next;
    steps += 1;
  }
  assert.equal(cursor, "[max-depth]");
  assert.ok(steps <= 5);

  const big = log.sanitize(Array.from({ length: 25 }, function (_, index) {
    return index;
  }));
  assert.equal(big.length, 21);
  assert.equal(big[20], "[truncated]");
});

test("sanitize membuang fungsi dan menangani bigint", function () {
  const log = boot();
  const clean = log.sanitize({
    fn: function () {},
    sym: Symbol("x"),
    big: BigInt(10),
    undef: undefined,
    ok: true
  });
  assert.equal("fn" in clean, false);
  assert.equal("sym" in clean, false);
  assert.equal(clean.big, "10");
  assert.equal(clean.undef, null);
  assert.equal(clean.ok, true);
});

test("Error dan Date dari realm lain tetap disanitasi", function () {
  const log = boot();
  const error = new Error("gagal token=abc");
  error.name = "CustomError";
  const cleanError = log.sanitize(error);
  assert.equal(cleanError.name, "CustomError");
  assert.match(cleanError.message, /token=\[redacted\]/);

  const date = new Date("2026-12-08T00:00:00.000Z");
  assert.equal(log.sanitize(date), "2026-12-08T00:00:00.000Z");
});

test("entries mengembalikan salinan sehingga buffer tidak bisa diubah", function () {
  const log = boot();
  const logger = create(log);
  logger.info("satu", { a: 1 });
  const first = logger.entries();
  first[0].message = "diubah";
  first.push({});
  assert.equal(logger.entries().length, 1);
  assert.equal(logger.entries()[0].message, "satu");
});

test("recent, export, dan clear bekerja", function () {
  const log = boot();
  const logger = create(log);
  logger.info("satu");
  logger.warn("dua");
  logger.error("tiga");
  assert.deepEqual(
    Array.from(logger.recent(2)).map(function (entry) {
      return entry.message;
    }),
    ["dua", "tiga"]
  );
  assert.equal(JSON.stringify(logger.export().moduleId), JSON.stringify("acme.source"));
  assert.equal(logger.export().entries.length, 3);
  logger.clear();
  assert.equal(logger.count(), 0);
  assert.deepEqual(Array.from(logger.entries()), []);
});

test("loggerFor berbagi buffer per modul dan peekLogger tidak membuat logger", function () {
  const log = boot();
  assert.equal(log.peekLogger("acme.shared"), null);

  const first = log.loggerFor("acme.shared");
  const second = log.loggerFor("acme.shared");
  assert.ok(first);
  assert.equal(first, second);
  first.info("halo");
  assert.equal(log.peekLogger("acme.shared").count(), 1);
  assert.equal(log.peekLogger("acme.lain"), null);

  assert.equal(log.loggerFor("../evil"), null);
  log.resetLoggers();
  assert.equal(log.peekLogger("acme.shared"), null);
});
