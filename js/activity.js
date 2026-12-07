// SPDX-License-Identifier: GPL-3.0-or-later
/* ==========================================================================
   activity.js — statistik aktivitas mendengarkan per hari.

   Mencatat berapa lagu dianggap diputar (ambang 30 detik atau lagu pendek
   selesai), berapa yang benar-benar selesai, dan berapa yang dilewati.
   Data hanya disimpan di perangkat ini (localStorage) dan ikut serta dalam
   cadangan JSON. Tidak ada telemetry atau unggahan jaringan.

   Fungsi murni tanpa DOM supaya bisa diuji dengan node:test.
   ========================================================================== */

(function (AM) {
  "use strict";

  const KEY = "musik.activity.v1";
  const VERSION = 1;
  const MAX_DAYS = 90;
  const KINDS = ["plays", "completions", "skips"];
  const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

  let days = null;

  function count(value) {
    const number = Math.floor(Number(value));
    if (!Number.isFinite(number) || number <= 0) return 0;
    return Math.min(number, 1000000000);
  }

  function emptyDay() {
    return { plays: 0, completions: 0, skips: 0 };
  }

  function pad(value) {
    return value < 10 ? "0" + value : String(value);
  }

  // Kunci hari memakai waktu lokal pengguna, bukan UTC, supaya pergantian
  // hari terasa sama dengan jam di perangkat.
  function dayKey(value) {
    const date =
      value instanceof Date
        ? value
        : new Date(value == null ? Date.now() : value);
    if (!Number.isFinite(date.getTime())) return "";
    return (
      date.getFullYear() +
      "-" +
      pad(date.getMonth() + 1) +
      "-" +
      pad(date.getDate())
    );
  }

  function sanitizeDays(raw) {
    const out = {};
    if (!raw || typeof raw !== "object") return out;
    Object.keys(raw).forEach(function (key) {
      if (!DATE_RE.test(key)) return;
      const entry = raw[key];
      if (!entry || typeof entry !== "object") return;
      const clean = {
        plays: count(entry.plays),
        completions: count(entry.completions),
        skips: count(entry.skips)
      };
      if (clean.plays || clean.completions || clean.skips) out[key] = clean;
    });
    return out;
  }

  function prune(map) {
    const keys = Object.keys(map).sort();
    if (keys.length <= MAX_DAYS) return map;
    keys.slice(0, keys.length - MAX_DAYS).forEach(function (key) {
      delete map[key];
    });
    return map;
  }

  function load() {
    if (days) return days;
    days = {};
    try {
      const raw = window.localStorage.getItem(KEY);
      if (!raw) return days;
      const data = JSON.parse(raw);
      const source =
        data && typeof data === "object" && data.days && typeof data.days === "object"
          ? data.days
          : data;
      days = prune(sanitizeDays(source));
    } catch (error) {
      console.warn("[activity] gagal memuat statistik:", error);
      days = {};
    }
    return days;
  }

  function reportStorageFailure(error) {
    console.warn("[activity] gagal menyimpan statistik:", error);
    if (
      AM.StorageHealth &&
      typeof AM.StorageHealth.isQuotaError === "function" &&
      AM.StorageHealth.isQuotaError(error) &&
      AM.Library &&
      typeof AM.Library.emit === "function"
    ) {
      AM.Library.emit("storagefull", { operation: "statistik aktivitas" });
    }
  }

  function persist() {
    try {
      window.localStorage.setItem(
        KEY,
        JSON.stringify({ version: VERSION, days: load() })
      );
    } catch (error) {
      reportStorageFailure(error);
    }
  }

  function record(kind, now) {
    if (KINDS.indexOf(kind) < 0) return null;
    const map = load();
    const key = dayKey(now);
    if (!key) return null;
    const entry = map[key] || (map[key] = emptyDay());
    entry[kind] = count(entry[kind]) + 1;
    prune(map);
    persist();
    return Object.assign({ date: key }, entry);
  }

  function recordPlay(now) {
    return record("plays", now);
  }

  function recordCompletion(now) {
    return record("completions", now);
  }

  function recordSkip(now) {
    return record("skips", now);
  }

  // Ringkasan `dayCount` hari terakhir termasuk hari ini. Hari tanpa
  // aktivitas tetap muncul sebagai nol agar grafik/baris tidak bolong.
  function summary(dayCount, now) {
    const map = load();
    const total = Math.max(1, Math.min(MAX_DAYS, Math.floor(Number(dayCount) || 7)));
    let end =
      now instanceof Date
        ? new Date(now.getTime())
        : new Date(now == null ? Date.now() : now);
    if (!Number.isFinite(end.getTime())) end = new Date();

    const rows = [];
    const totals = emptyDay();
    for (let index = total - 1; index >= 0; index -= 1) {
      const date = new Date(
        end.getFullYear(),
        end.getMonth(),
        end.getDate() - index
      );
      const key = dayKey(date);
      const entry = map[key] || emptyDay();
      const row = {
        date: key,
        plays: count(entry.plays),
        completions: count(entry.completions),
        skips: count(entry.skips)
      };
      totals.plays += row.plays;
      totals.completions += row.completions;
      totals.skips += row.skips;
      rows.push(row);
    }

    const attempts = totals.completions + totals.skips;
    return {
      days: rows,
      totals: totals,
      completionRate: attempts
        ? Math.round((totals.completions / attempts) * 100)
        : null
    };
  }

  function exportData() {
    return { version: VERSION, days: sanitizeDays(load()) };
  }

  function importData(payload, options) {
    const opts = options || {};
    const mode = opts.mode === "replace" ? "replace" : "merge";
    const source =
      payload && typeof payload === "object" && payload.days && typeof payload.days === "object"
        ? payload.days
        : payload;
    const incoming = sanitizeDays(source);

    if (mode === "replace") {
      days = incoming;
    } else {
      const current = load();
      Object.keys(incoming).forEach(function (key) {
        const merged = current[key] || emptyDay();
        const entry = incoming[key];
        // Nilai maksimum membuat pemulihan cadangan yang sama dua kali
        // tidak menggandakan angka harian.
        merged.plays = Math.max(merged.plays, entry.plays);
        merged.completions = Math.max(merged.completions, entry.completions);
        merged.skips = Math.max(merged.skips, entry.skips);
        current[key] = merged;
      });
    }

    prune(days);
    persist();
    return { mode: mode, days: Object.keys(days).length };
  }

  function clear() {
    days = {};
    try {
      window.localStorage.removeItem(KEY);
    } catch (error) {
      console.warn("[activity] gagal menghapus statistik:", error);
    }
  }

  AM.Activity = {
    MAX_DAYS,
    dayKey,
    recordPlay,
    recordCompletion,
    recordSkip,
    summary,
    exportData,
    importData,
    clear
  };
})(window.AM = window.AM || {});
