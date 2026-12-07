// SPDX-License-Identifier: GPL-3.0-or-later
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const SOURCE = fs.readFileSync(
  path.join(ROOT, "js", "module-health.js"),
  "utf8"
);

function boot() {
  const window = {};
  const sandbox = { window, console };
  vm.createContext(sandbox);
  vm.runInContext(SOURCE, sandbox, { filename: "js/module-health.js" });
  return window.AM.ModuleHealth;
}

function fakeTimers() {
  const scheduled = [];
  const cleared = [];
  return {
    scheduled: scheduled,
    cleared: cleared,
    setTimeout: function (callback, delay) {
      scheduled.push({ callback: callback, delay: delay });
      return scheduled.length;
    },
    clearTimeout: function (id) {
      cleared.push(id);
    }
  };
}

test("pemeriksaan bukan fungsi menghasilkan invalid", async function () {
  const health = boot();
  for (const value of [null, undefined, "x", 3]) {
    const result = await health.runHealthCheck(value, { name: "x" });
    assert.equal(result.ok, false);
    assert.equal(result.code, health.CODES.INVALID);
    assert.equal(result.name, "x");
    assert.equal(result.durationMs, 0);
  }
});

test("nilai true/undefined dianggap sehat", async function () {
  const health = boot();
  for (const value of [true, undefined, null, 1, "ok"]) {
    const result = await health.runHealthCheck(function () {
      return value;
    });
    assert.equal(result.ok, true, String(value));
    assert.equal(result.code, health.CODES.OK);
  }
});

test("false dan objek ok:false dianggap tidak sehat", async function () {
  const health = boot();
  const falseResult = await health.runHealthCheck(function () {
    return false;
  });
  assert.equal(falseResult.ok, false);
  assert.equal(falseResult.code, health.CODES.UNHEALTHY);

  const objectResult = await health.runHealthCheck(function () {
    return { ok: false, reason: "tidak siap", unhealthyCode: "not-ready" };
  });
  assert.equal(objectResult.ok, false);
  assert.equal(objectResult.code, "not-ready");
  assert.equal(objectResult.reason, "tidak siap");

  const okResult = await health.runHealthCheck(function () {
    return { ok: true };
  });
  assert.equal(okResult.ok, true);
});

test("error sinkron dan promise yang reject ditangkap", async function () {
  const health = boot();
  const sync = await health.runHealthCheck(function () {
    throw new Error("sinkron");
  });
  assert.equal(sync.ok, false);
  assert.equal(sync.code, health.CODES.ERROR);
  assert.equal(sync.error.message, "sinkron");

  const asyncResult = await health.runHealthCheck(function () {
    return Promise.reject(new Error("asinkron"));
  });
  assert.equal(asyncResult.ok, false);
  assert.equal(asyncResult.code, health.CODES.ERROR);
  assert.equal(asyncResult.error.message, "asinkron");
});

test("promise yang menggantung kena timeout", async function () {
  const health = boot();
  const result = await health.runHealthCheck(
    function () {
      return new Promise(function () {});
    },
    {
      name: "lambat",
      timeoutMs: 10,
      timers: {
        setTimeout: setTimeout,
        clearTimeout: clearTimeout
      }
    }
  );
  assert.equal(result.ok, false);
  assert.equal(result.code, health.CODES.TIMEOUT);
  assert.equal(result.timedOut, true);
  assert.equal(result.name, "lambat");
  assert.match(result.reason, /10 ms/);
});

test("timer dibersihkan setelah pemeriksaan selesai", async function () {
  const health = boot();
  const timers = fakeTimers();
  const result = await health.runHealthCheck(
    function () {
      return true;
    },
    { timers: timers, timeoutMs: 1000 }
  );
  assert.equal(result.ok, true);
  assert.equal(timers.scheduled.length, 1);
  assert.equal(timers.scheduled[0].delay, 1000);
  assert.deepEqual(timers.cleared, [1]);
});

test("durasi memakai jam yang disuntikkan", async function () {
  const health = boot();
  let now = 100;
  const result = await health.runHealthCheck(
    function () {
      now = 175;
      return true;
    },
    {
      now: function () {
        return now;
      }
    }
  );
  assert.equal(result.durationMs, 75);
});

test("runHealthChecks menjalankan semua pemeriksaan berurutan", async function () {
  const health = boot();
  const order = [];
  const result = await health.runHealthChecks(
    [
      {
        name: "satu",
        check: function () {
          order.push("satu");
          return true;
        }
      },
      {
        name: "dua",
        check: async function () {
          order.push("dua");
          return { ok: true };
        }
      },
      function tiga() {
        order.push("tiga");
        return true;
      }
    ],
    { now: function () { return 1; } }
  );
  assert.equal(result.ok, true);
  assert.deepEqual(order, ["satu", "dua", "tiga"]);
  assert.equal(result.passed, 3);
  assert.equal(result.failed, 0);
  assert.deepEqual(
    Array.from(result.results).map(function (entry) {
      return entry.name;
    }),
    ["satu", "dua", "tiga"]
  );
});

test("runHealthChecks berhenti di kegagalan pertama secara bawaan", async function () {
  const health = boot();
  const seen = [];
  const result = await health.runHealthChecks([
    function () {
      seen.push("satu");
      return true;
    },
    function () {
      seen.push("dua");
      return false;
    },
    function () {
      seen.push("tiga");
      return true;
    }
  ]);
  assert.equal(result.ok, false);
  assert.equal(result.code, health.CODES.UNHEALTHY);
  assert.equal(result.passed, 1);
  assert.equal(result.failed, 1);
  assert.deepEqual(seen, ["satu", "dua"]);
});

test("stopOnFailure false mengumpulkan semua hasil", async function () {
  const health = boot();
  const result = await health.runHealthChecks(
    [
      function () {
        return false;
      },
      function () {
        throw new Error("x");
      },
      function () {
        return true;
      }
    ],
    { stopOnFailure: false }
  );
  assert.equal(result.ok, false);
  assert.equal(result.results.length, 3);
  assert.equal(result.passed, 1);
  assert.equal(result.failed, 2);
});

test("entri tidak valid tetap menghasilkan hasil gagal", async function () {
  const health = boot();
  const result = await health.runHealthChecks([null, "x", {}], {
    stopOnFailure: false
  });
  assert.equal(result.results.length, 3);
  result.results.forEach(function (entry) {
    assert.equal(entry.ok, false);
    assert.equal(entry.code, health.CODES.INVALID);
  });
});

test("daftar kosong tidak dianggap sehat", async function () {
  const health = boot();
  for (const value of [[], null, undefined, "x"]) {
    const result = await health.runHealthChecks(value);
    assert.equal(result.ok, false);
    assert.equal(result.results.length, 0);
    assert.equal(result.passed, 0);
    assert.equal(result.failed, 0);
  }
});
