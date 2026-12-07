// SPDX-License-Identifier: GPL-3.0-or-later
/* ==========================================================================
   module-lifecycle.js — state machine lifecycle modul (Phase 2).

   State machine ini mengatur perpindahan status paket modul, bukan menjalankan
   modul. Tujuannya:
   - menolak transisi yang tidak masuk akal (mis. ready -> validating);
   - menyimpan riwayat transisi untuk diagnosis;
   - memisahkan keadaan terminal (rejected, uninstalled) dari keadaan aktif;
   - memberi satu tempat untuk aturan enable/disable/update/retry.

   Tanpa DOM, tanpa penyimpanan, dan tanpa eksekusi kode. Pemanggil yang
   menyimpan record bertanggung jawab memvalidasi ulang lewat `restore`.
   ========================================================================== */

(function (AM) {
  "use strict";

  const STATES = Object.freeze({
    DISCOVERED: "discovered",
    VALIDATING: "validating",
    PERMISSION_PENDING: "permission-pending",
    INSTALLED: "installed",
    STARTING: "starting",
    READY: "ready",
    FAILED: "failed",
    DISABLED: "disabled",
    UPDATING: "updating",
    UNINSTALLED: "uninstalled",
    REJECTED: "rejected"
  });

  const ALL_STATES = Object.freeze(Object.keys(STATES).map(function (key) {
    return STATES[key];
  }));

  const TERMINAL = Object.freeze([STATES.UNINSTALLED, STATES.REJECTED]);
  const ACTIVE = Object.freeze([STATES.STARTING, STATES.READY, STATES.UPDATING]);
  const INSTALLED_STATES = Object.freeze([
    STATES.INSTALLED,
    STATES.STARTING,
    STATES.READY,
    STATES.DISABLED,
    STATES.UPDATING,
    STATES.FAILED
  ]);

  const TRANSITIONS = Object.freeze({
    discovered: Object.freeze([STATES.VALIDATING, STATES.REJECTED, STATES.UNINSTALLED]),
    validating: Object.freeze([
      STATES.PERMISSION_PENDING,
      STATES.INSTALLED,
      STATES.REJECTED,
      STATES.FAILED,
      STATES.UNINSTALLED
    ]),
    "permission-pending": Object.freeze([
      STATES.INSTALLED,
      STATES.REJECTED,
      STATES.DISABLED,
      STATES.UNINSTALLED
    ]),
    installed: Object.freeze([
      STATES.STARTING,
      STATES.DISABLED,
      STATES.UPDATING,
      STATES.FAILED,
      STATES.UNINSTALLED
    ]),
    starting: Object.freeze([
      STATES.READY,
      STATES.FAILED,
      STATES.DISABLED,
      STATES.UNINSTALLED
    ]),
    ready: Object.freeze([
      STATES.DISABLED,
      STATES.UPDATING,
      STATES.FAILED,
      STATES.UNINSTALLED
    ]),
    failed: Object.freeze([
      STATES.STARTING,
      STATES.DISABLED,
      STATES.UPDATING,
      STATES.UNINSTALLED
    ]),
    disabled: Object.freeze([STATES.STARTING, STATES.UPDATING, STATES.UNINSTALLED]),
    updating: Object.freeze([
      STATES.INSTALLED,
      STATES.READY,
      STATES.FAILED,
      STATES.DISABLED
    ]),
    uninstalled: Object.freeze([]),
    rejected: Object.freeze([])
  });

  const MAX_HISTORY = 50;
  const MAX_NOTE_LENGTH = 200;
  const MAX_ERROR_LENGTH = 500;

  function isPlainObject(value) {
    return !!value && typeof value === "object" && !Array.isArray(value);
  }

  function text(value) {
    return String(value == null ? "" : value).trim();
  }

  function timeOf(value, fallback) {
    if (typeof value === "number" && isFinite(value) && value >= 0) {
      return Math.floor(value);
    }
    if (typeof value === "string" && value) {
      const parsed = Date.parse(value);
      if (isFinite(parsed) && parsed >= 0) return parsed;
    }
    return fallback;
  }

  function isState(value) {
    return ALL_STATES.indexOf(value) >= 0;
  }

  function isTerminal(state) {
    return TERMINAL.indexOf(state) >= 0;
  }

  function isActive(state) {
    return ACTIVE.indexOf(state) >= 0;
  }

  function isInstalled(state) {
    return INSTALLED_STATES.indexOf(state) >= 0;
  }

  function nextStates(state) {
    const list = TRANSITIONS[state];
    return list ? list.slice() : [];
  }

  function canTransition(record, next) {
    if (!isPlainObject(record) || !isState(record.state) || !isState(next)) return false;
    return TRANSITIONS[record.state].indexOf(next) >= 0;
  }

  function create(moduleId, options) {
    const id = text(moduleId);
    if (!id) return null;
    const opts = isPlainObject(options) ? options : {};
    const at = timeOf(opts.at, Date.now());
    return {
      moduleId: id,
      state: STATES.DISCOVERED,
      createdAt: at,
      updatedAt: at,
      since: at,
      error: "",
      history: [{ state: STATES.DISCOVERED, at: at, note: "" }]
    };
  }

  function clip(value, max) {
    const raw = text(value);
    return raw.length > max ? raw.slice(0, max) : raw;
  }

  function transition(record, next, meta) {
    if (!isPlainObject(record) || !isState(record.state)) {
      return {
        ok: false,
        code: "invalid-state",
        reason: "State modul tidak dikenal.",
        record: record
      };
    }
    if (!isState(next)) {
      return {
        ok: false,
        code: "invalid-transition",
        reason: "State tujuan tidak dikenal: " + text(next) + ".",
        record: record
      };
    }
    if (TRANSITIONS[record.state].indexOf(next) < 0) {
      return {
        ok: false,
        code: "invalid-transition",
        reason: "Transisi " + record.state + " -> " + next + " tidak diizinkan.",
        record: record
      };
    }

    const opts = isPlainObject(meta) ? meta : {};
    const at = timeOf(opts.at, Date.now());
    const note = clip(opts.note, MAX_NOTE_LENGTH);
    const error = next === STATES.FAILED ? clip(opts.error, MAX_ERROR_LENGTH) : "";
    const history = Array.isArray(record.history) ? record.history.slice() : [];
    history.push({ state: next, at: at, note: note });

    return {
      ok: true,
      code: "ok",
      reason: "",
      record: {
        moduleId: record.moduleId,
        state: next,
        createdAt: timeOf(record.createdAt, at),
        updatedAt: at,
        since: at,
        error: error,
        history: history.slice(-MAX_HISTORY)
      }
    };
  }

  // Record dari penyimpanan tidak dipercaya. State asing jatuh ke `discovered`
  // agar modul tidak otomatis dianggap siap jalan, dan entri riwayat yang tidak
  // valid dibuang.
  function restore(raw, options) {
    if (!isPlainObject(raw)) return null;
    const moduleId = text(raw.moduleId);
    if (!moduleId) return null;
    const opts = isPlainObject(options) ? options : {};
    const now = timeOf(opts.at, Date.now());
    const state = isState(raw.state) ? raw.state : STATES.DISCOVERED;
    const createdAt = timeOf(raw.createdAt, now);
    const updatedAt = timeOf(raw.updatedAt, now);

    const history = [];
    if (Array.isArray(raw.history)) {
      raw.history.forEach(function (entry) {
        if (!isPlainObject(entry) || !isState(entry.state)) return;
        history.push({
          state: entry.state,
          at: timeOf(entry.at, createdAt),
          note: clip(entry.note, MAX_NOTE_LENGTH)
        });
      });
    }
    if (!history.length || history[history.length - 1].state !== state) {
      history.push({ state: state, at: updatedAt, note: "" });
    }

    return {
      moduleId: moduleId,
      state: state,
      createdAt: createdAt,
      updatedAt: updatedAt,
      since: timeOf(raw.since, updatedAt),
      error: state === STATES.FAILED ? clip(raw.error, MAX_ERROR_LENGTH) : "",
      history: history.slice(-MAX_HISTORY)
    };
  }

  AM.ModuleLifecycle = {
    STATES: STATES,
    ALL_STATES: ALL_STATES,
    TRANSITIONS: TRANSITIONS,
    MAX_HISTORY: MAX_HISTORY,
    isState: isState,
    isTerminal: isTerminal,
    isActive: isActive,
    isInstalled: isInstalled,
    canTransition: canTransition,
    nextStates: nextStates,
    create: create,
    transition: transition,
    restore: restore
  };
})(window.AM = window.AM || {});
