// SPDX-License-Identifier: GPL-3.0-or-later
/* ==========================================================================
   wrapped.js — fondasi data rekap mendengarkan (Wrapped).

   Menyimpan aktivitas per TREK per HARI, terpisah dari `activity.js` yang
   hanya menyimpan agregat harian. Data ini dipakai nanti untuk rekap tahunan
   (trek teratas, artis teratas, menit mendengarkan, bulan paling aktif).

   Fondasi ini sengaja belum menyentuh UI. Yang dijaga:
   - retensi 365 hari dan batas jumlah trek per hari;
   - batas ukuran total agar tidak memenuhi localStorage;
   - sanitasi data impor/cadangan;
   - mode gabung yang idempoten (impor cadangan dua kali tidak menggandakan).

   Tanpa DOM dan tanpa unggahan jaringan. Data hanya di perangkat ini.
   ========================================================================== */

(function (AM) {
  "use strict";

  const KEY = "musik.wrapped.v1";
  const VERSION = 1;
  const MAX_DAYS = 365;
  const MAX_TRACKS_PER_DAY = 200;
  const MAX_BYTES = 1536 * 1024;
  const MAX_ID = 200;
  const MAX_NAME = 200;
  const MAX_PROVIDER = 40;
  const MAX_SECONDS = 1000000000;
  const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
  const KINDS = ["plays", "completions", "skips"];
  const TRIM_STEPS = [200, 150, 100, 75, 50, 25, 10, 5, 1];

  let cache = null;

  function text(value, max) {
    const raw = String(value == null ? "" : value).replace(/[\u0000-\u001f\u007f]/g, " ");
    return raw.length > max ? raw.slice(0, max) : raw;
  }

  function count(value) {
    const number = Math.floor(Number(value));
    if (!Number.isFinite(number) || number <= 0) return 0;
    return Math.min(number, 1000000000);
  }

  function secondsOf(value) {
    const number = Number(value);
    if (!Number.isFinite(number) || number <= 0) return 0;
    return Math.min(Math.floor(number), MAX_SECONDS);
  }

  function timeOf(value) {
    if (value && typeof value === "object" && typeof value.getTime === "function") {
      const time = Number(value.getTime());
      return Number.isFinite(time) && time >= 0 ? Math.floor(time) : 0;
    }
    if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
      return Math.floor(value);
    }
    if (typeof value === "string" && value) {
      const parsed = Date.parse(value);
      if (Number.isFinite(parsed) && parsed >= 0) return parsed;
    }
    return 0;
  }

  function pad(value) {
    return value < 10 ? "0" + value : String(value);
  }

  function toDate(value) {
    if (value && typeof value === "object" && typeof value.getTime === "function") {
      return new Date(value.getTime());
    }
    return new Date(value == null ? Date.now() : value);
  }

  function dayKey(value) {
    const date = toDate(value);
    if (!Number.isFinite(date.getTime())) return "";
    return (
      date.getFullYear() +
      "-" +
      pad(date.getMonth() + 1) +
      "-" +
      pad(date.getDate())
    );
  }

  function yearOf(value) {
    const date = toDate(value);
    if (!Number.isFinite(date.getTime())) return 0;
    return date.getFullYear();
  }

  function map() {
    return Object.create(null);
  }

  function providerOf(id, provider) {
    const explicit = text(provider, MAX_PROVIDER);
    if (explicit) return explicit;
    if (
      AM.Contracts &&
      typeof AM.Contracts.providerOf === "function"
    ) {
      return text(AM.Contracts.providerOf(id), MAX_PROVIDER) || "local";
    }
    const index = id.indexOf(":");
    return index > 0 ? text(id.slice(0, index), MAX_PROVIDER) : "local";
  }

  function cleanTrack(track) {
    if (!track || typeof track !== "object") return null;
    const id = text(track.id, MAX_ID).trim();
    if (!id) return null;
    return {
      id: id,
      provider: providerOf(id, track.provider),
      title: text(track.title, MAX_NAME),
      artist: text(track.artist, MAX_NAME),
      album: text(track.album, MAX_NAME),
      duration: secondsOf(track.duration)
    };
  }

  function emptyTrack(track, at) {
    return {
      id: track.id,
      provider: track.provider,
      title: track.title,
      artist: track.artist,
      album: track.album,
      duration: track.duration,
      plays: 0,
      completions: 0,
      skips: 0,
      seconds: 0,
      firstAt: at,
      lastAt: at
    };
  }

  function cleanEntry(raw, key) {
    if (!raw || typeof raw !== "object") return null;
    const track = cleanTrack(
      Object.assign({}, raw, { id: text(raw.id || key, MAX_ID).trim() })
    );
    if (!track) return null;
    const entry = {
      id: track.id,
      provider: text(raw.provider, MAX_PROVIDER) || track.provider,
      title: text(raw.title, MAX_NAME),
      artist: text(raw.artist, MAX_NAME),
      album: text(raw.album, MAX_NAME),
      duration: secondsOf(raw.duration),
      plays: count(raw.plays),
      completions: count(raw.completions),
      skips: count(raw.skips),
      seconds: secondsOf(raw.seconds),
      firstAt: timeOf(raw.firstAt),
      lastAt: timeOf(raw.lastAt)
    };
    if (!entry.plays && !entry.completions && !entry.skips && !entry.seconds) {
      return null;
    }
    if (!entry.firstAt) entry.firstAt = entry.lastAt;
    if (!entry.lastAt) entry.lastAt = entry.firstAt;
    if (!entry.firstAt && !entry.lastAt) {
      entry.firstAt = 0;
      entry.lastAt = 0;
    }
    return entry;
  }

  function sortEntries(entries) {
    return entries.slice().sort(function (a, b) {
      if (b.lastAt !== a.lastAt) return b.lastAt - a.lastAt;
      if (b.plays !== a.plays) return b.plays - a.plays;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
  }

  // DATE_RE saja bisa menerima "2026-13-99". Tanggal disaring dengan objek
  // Date nyata supaya bulan/tahun saat agregasi selalu berada di rentang sah.
  function isDayKey(value) {
    if (typeof value !== "string" || !DATE_RE.test(value)) return false;
    const year = Number(value.slice(0, 4));
    const month = Number(value.slice(5, 7));
    const day = Number(value.slice(8, 10));
    if (month < 1 || month > 12 || day < 1 || day > 31) return false;
    const date = new Date(year, month - 1, day);
    return (
      date.getFullYear() === year &&
      date.getMonth() === month - 1 &&
      date.getDate() === day
    );
  }

  function cleanDay(raw) {
    const out = map();
    if (!raw || typeof raw !== "object") return out;
    const entries = [];
    Object.keys(raw).forEach(function (key) {
      if (!key || key === "__proto__" || key === "prototype" || key === "constructor") return;
      const entry = cleanEntry(raw[key], key);
      if (entry) entries.push(entry);
    });
    sortEntries(entries)
      .slice(0, MAX_TRACKS_PER_DAY)
      .forEach(function (entry) {
        out[entry.id] = entry;
      });
    return out;
  }

  function cleanDays(source) {
    const out = map();
    if (!source || typeof source !== "object") return out;
    Object.keys(source).forEach(function (key) {
      if (!isDayKey(key)) return;
      const day = cleanDay(source[key]);
      if (Object.keys(day).length) out[key] = day;
    });
    return out;
  }

  function utf8Length(value) {
    if (AM.ModuleStorage && typeof AM.ModuleStorage.utf8Length === "function") {
      return AM.ModuleStorage.utf8Length(value);
    }
    const raw = String(value);
    let bytes = 0;
    for (let index = 0; index < raw.length; index += 1) {
      const code = raw.charCodeAt(index);
      if (code < 0x80) bytes += 1;
      else if (code < 0x800) bytes += 2;
      else if (code >= 0xd800 && code <= 0xdbff && index + 1 < raw.length) {
        const next = raw.charCodeAt(index + 1);
        if (next >= 0xdc00 && next <= 0xdfff) {
          bytes += 4;
          index += 1;
        } else {
          bytes += 3;
        }
      } else bytes += 3;
    }
    return bytes;
  }

  function serialize(days) {
    return JSON.stringify({ version: VERSION, days: days });
  }

  function byteSize(days) {
    return utf8Length(serialize(days));
  }

  function limitOf(value, fallback) {
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
      return fallback;
    }
    return Math.floor(value);
  }

  // Membuang hari di luar retensi, lalu mengecilkan data sampai di bawah batas
  // byte. Bila satu hari pun terlalu besar, trek dikurangi bertahap; jika masih
  // tidak muat, seluruh data dibersihkan agar aplikasi tidak terjebak menulis
  // payload raksasa berulang kali.
  function enforceLimits(days, now, options) {
    const opts = options || {};
    const maxDays = limitOf(opts.maxDays, MAX_DAYS);
    const maxTracks = limitOf(opts.maxTracksPerDay, MAX_TRACKS_PER_DAY);
    const maxBytes = limitOf(opts.maxBytes, MAX_BYTES);

    const cutoffDate = toDate(now);
    if (!Number.isFinite(cutoffDate.getTime())) cutoffDate.setTime(Date.now());
    cutoffDate.setHours(0, 0, 0, 0);
    cutoffDate.setDate(cutoffDate.getDate() - (maxDays - 1));
    const cutoff = dayKey(cutoffDate);

    Object.keys(days).forEach(function (key) {
      if (cutoff && key < cutoff) delete days[key];
    });

    let keys = Object.keys(days).sort();
    if (keys.length > maxDays) {
      keys.slice(0, keys.length - maxDays).forEach(function (key) {
        delete days[key];
      });
    }

    function trimDay(key, limit) {
      const day = days[key];
      const entries = sortEntries(
        Object.keys(day).map(function (id) {
          return day[id];
        })
      ).slice(0, limit);
      if (!entries.length) {
        delete days[key];
        return;
      }
      const next = map();
      entries.forEach(function (entry) {
        next[entry.id] = entry;
      });
      days[key] = next;
    }

    // Batas trek per hari selalu berlaku, bukan hanya saat byte melewati
    // batas. Tanpa ini satu hari bisa menyimpan 200 trek walau pemanggil
    // meminta batas yang lebih kecil.
    Object.keys(days).forEach(function (key) {
      if (Object.keys(days[key]).length > maxTracks) trimDay(key, maxTracks);
    });

    if (byteSize(days) <= maxBytes) return days;

    // Kurangi trek per hari secara bertahap, mulai dari batas yang diminta.
    const steps = [maxTracks].concat(
      TRIM_STEPS.filter(function (step) {
        return step < maxTracks;
      })
    );
    for (let index = 0; index < steps.length; index += 1) {
      Object.keys(days).forEach(function (key) {
        trimDay(key, steps[index]);
      });
      if (byteSize(days) <= maxBytes) return days;
    }

    // Masih terlalu besar (mis. metadata sangat panjang): buang hari tertua
    // sampai hanya tersisa hari ini.
    keys = Object.keys(days).sort();
    while (keys.length > 1 && byteSize(days) > maxBytes) {
      delete days[keys.shift()];
    }
    if (byteSize(days) > maxBytes) {
      Object.keys(days).forEach(function (key) {
        delete days[key];
      });
    }
    return days;
  }

  function load() {
    if (cache) return cache;
    cache = map();
    try {
      const raw = window.localStorage.getItem(KEY);
      if (!raw) return cache;
      const data = JSON.parse(raw);
      const source =
        data && typeof data === "object" && data.days && typeof data.days === "object"
          ? data.days
          : data;
      cache = enforceLimits(cleanDays(source), Date.now());
    } catch (error) {
      console.warn("[wrapped] gagal memuat statistik:", error);
      cache = map();
    }
    return cache;
  }

  function reportStorageFailure(error) {
    console.warn("[wrapped] gagal menyimpan statistik:", error);
    if (
      AM.StorageHealth &&
      typeof AM.StorageHealth.isQuotaError === "function" &&
      AM.StorageHealth.isQuotaError(error) &&
      AM.Library &&
      typeof AM.Library.emit === "function"
    ) {
      AM.Library.emit("storagefull", { operation: "statistik wrapped" });
    }
  }

  function persist() {
    try {
      window.localStorage.setItem(KEY, serialize(load()));
    } catch (error) {
      reportStorageFailure(error);
    }
  }

  function cloneEntry(entry) {
    return {
      id: entry.id,
      provider: entry.provider,
      title: entry.title,
      artist: entry.artist,
      album: entry.album,
      duration: entry.duration,
      plays: entry.plays,
      completions: entry.completions,
      skips: entry.skips,
      seconds: entry.seconds,
      firstAt: entry.firstAt,
      lastAt: entry.lastAt
    };
  }

  function updateEntry(track, options, apply) {
    const clean = cleanTrack(track);
    if (!clean) return null;
    const opts = options || {};
    const at = timeOf(opts.at) || Date.now();
    const key = dayKey(at);
    if (!key) return null;

    const days = load();
    const day = days[key] || (days[key] = map());
    const entry = day[clean.id] || emptyTrack(clean, at);
    entry.provider = clean.provider || entry.provider;
    entry.title = clean.title || entry.title;
    entry.artist = clean.artist || entry.artist;
    entry.album = clean.album || entry.album;
    entry.duration = Math.max(entry.duration, clean.duration);
    if (at < entry.firstAt || !entry.firstAt) entry.firstAt = at;
    if (at > entry.lastAt || !entry.lastAt) entry.lastAt = at;
    apply(entry);

    if (!entry.plays && !entry.completions && !entry.skips && !entry.seconds) {
      delete day[clean.id];
      if (!Object.keys(day).length) delete days[key];
      return null;
    }

    day[clean.id] = entry;
    enforceLimits(days, Date.now());
    persist();
    const stored = days[key] && days[key][clean.id];
    if (!stored) return null;
    return Object.assign({ date: key }, cloneEntry(stored));
  }

  function record(kind, track, options) {
    if (KINDS.indexOf(kind) < 0) return null;
    const opts = options || {};
    return updateEntry(track, opts, function (entry) {
      entry[kind] = count(entry[kind]) + 1;
      entry.seconds = secondsOf(entry.seconds + secondsOf(opts.seconds));
    });
  }

  // Menambah detik mendengarkan tanpa menambah jumlah putar. Dipakai pemutar
  // untuk menyetor delta posisi berkala, sehingga mendengarkan 20 detik lalu
  // menutup tab tetap tercatat tanpa dihitung sebagai putaran.
  function addSeconds(track, seconds, options) {
    const amount = secondsOf(seconds);
    if (!amount) return null;
    return updateEntry(track, options, function (entry) {
      entry.seconds = secondsOf(entry.seconds + amount);
    });
  }

  function recordPlay(track, options) {
    return record("plays", track, options);
  }

  function recordCompletion(track, options) {
    return record("completions", track, options);
  }

  function recordSkip(track, options) {
    return record("skips", track, options);
  }

  function aggregate(days, year) {
    const tracks = map();
    const artists = map();
    const albums = map();
    const months = Array.from({ length: 12 }, function (_, index) {
      return {
        month: index + 1,
        plays: 0,
        completions: 0,
        skips: 0,
        seconds: 0
      };
    });
    const totals = { plays: 0, completions: 0, skips: 0, seconds: 0 };
    let activeDays = 0;

    Object.keys(days)
      .sort()
      .forEach(function (key) {
        if (key.slice(0, 4) !== String(year)) return;
        activeDays += 1;
        const month = Number(key.slice(5, 7)) - 1;
        const bucket = months[month];
        if (!bucket) return;
        const day = days[key];
        Object.keys(day).forEach(function (id) {
          const entry = day[id];
          const target = tracks[id] || (tracks[id] = {
            id: entry.id,
            provider: entry.provider,
            title: entry.title,
            artist: entry.artist,
            album: entry.album,
            duration: entry.duration,
            plays: 0,
            completions: 0,
            skips: 0,
            seconds: 0,
            days: Object.create(null)
          });
          target.title = entry.title || target.title;
          target.artist = entry.artist || target.artist;
          target.album = entry.album || target.album;
          target.provider = entry.provider || target.provider;
          target.duration = Math.max(target.duration, entry.duration);
          target.plays += count(entry.plays);
          target.completions += count(entry.completions);
          target.skips += count(entry.skips);
          target.seconds += secondsOf(entry.seconds);
          target.days[key] = true;

          totals.plays += count(entry.plays);
          totals.completions += count(entry.completions);
          totals.skips += count(entry.skips);
          totals.seconds += secondsOf(entry.seconds);
          bucket.plays += count(entry.plays);
          bucket.completions += count(entry.completions);
          bucket.skips += count(entry.skips);
          bucket.seconds += secondsOf(entry.seconds);

          const artistKey = text(entry.artist || "Artis tidak dikenal", MAX_NAME).toLowerCase();
          if (!artistKey) return;
          const artist = artists[artistKey] || (artists[artistKey] = {
            name: text(entry.artist || "Artis tidak dikenal", MAX_NAME),
            plays: 0,
            seconds: 0,
            tracks: Object.create(null)
          });
          artist.plays += count(entry.plays);
          artist.seconds += secondsOf(entry.seconds);
          artist.tracks[id] = true;

          // Album tanpa nama dilewati; album dengan nama sama dari artis
          // berbeda tetap dipisah agar peringkatnya tidak tercampur.
          const albumName = text(entry.album, MAX_NAME);
          const albumKey = albumName.toLowerCase();
          if (!albumKey) return;
          const albumId = albumKey + "\u0000" + artistKey;
          const album = albums[albumId] || (albums[albumId] = {
            name: albumName,
            artist: text(entry.artist || "Artis tidak dikenal", MAX_NAME),
            plays: 0,
            seconds: 0,
            tracks: Object.create(null)
          });
          album.plays += count(entry.plays);
          album.seconds += secondsOf(entry.seconds);
          album.tracks[id] = true;
        });
      });

    const topTracks = Object.keys(tracks)
      .map(function (id) {
        const entry = tracks[id];
        return {
          id: entry.id,
          provider: entry.provider,
          title: entry.title,
          artist: entry.artist,
          album: entry.album,
          duration: entry.duration,
          plays: entry.plays,
          completions: entry.completions,
          skips: entry.skips,
          seconds: entry.seconds,
          days: Object.keys(entry.days).length
        };
      })
      .sort(function (a, b) {
        if (b.plays !== a.plays) return b.plays - a.plays;
        if (b.seconds !== a.seconds) return b.seconds - a.seconds;
        if (b.days !== a.days) return b.days - a.days;
        return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
      });

    const topArtists = Object.keys(artists)
      .map(function (key) {
        const entry = artists[key];
        return {
          name: entry.name,
          plays: entry.plays,
          seconds: entry.seconds,
          tracks: Object.keys(entry.tracks).length
        };
      })
      .sort(function (a, b) {
        if (b.plays !== a.plays) return b.plays - a.plays;
        if (b.seconds !== a.seconds) return b.seconds - a.seconds;
        return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
      });

    const topAlbums = Object.keys(albums)
      .map(function (key) {
        const entry = albums[key];
        return {
          name: entry.name,
          artist: entry.artist,
          plays: entry.plays,
          seconds: entry.seconds,
          tracks: Object.keys(entry.tracks).length
        };
      })
      .sort(function (a, b) {
        if (b.plays !== a.plays) return b.plays - a.plays;
        if (b.seconds !== a.seconds) return b.seconds - a.seconds;
        return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
      });

    const attempts = totals.completions + totals.skips;
    return {
      year: year,
      activeDays: activeDays,
      uniqueTracks: topTracks.length,
      totals: totals,
      listenedMinutes: Math.round(totals.seconds / 60),
      completionRate: attempts ? Math.round((totals.completions / attempts) * 100) : null,
      months: months,
      topTracks: topTracks,
      topArtists: topArtists,
      topAlbums: topAlbums
    };
  }

  function report(year, options) {
    const opts = options || {};
    const now = opts.now == null ? Date.now() : opts.now;
    const target = Number(year);
    const selected =
      Number.isInteger(target) && target >= 1970 && target <= 9999
        ? target
        : yearOf(now);
    return aggregate(load(), selected);
  }

  function hasActivity(value) {
    return !!(
      value &&
      value.totals &&
      (value.totals.plays > 0 ||
        value.totals.completions > 0 ||
        value.totals.skips > 0 ||
        value.totals.seconds > 0)
    );
  }

  // Membandingkan satu tahun dengan tahun sebelumnya tanpa menyentuh skema
  // penyimpanan. Pergerakan peringkat hanya bermakna bila tahun sebelumnya
  // memang punya data; pemanggil bisa memakai `hasPrevious` untuk menyembunyikan
  // panel. `change` positif berarti trek naik peringkat.
  function compare(year, options) {
    const opts = options || {};
    const current = report(year, opts);
    const previousYear = current.year - 1;
    const previous = aggregate(load(), previousYear);
    const limitValue = Math.floor(Number(opts.limit));
    const limit =
      Number.isFinite(limitValue) && limitValue > 0
        ? Math.min(limitValue, 20)
        : 5;

    const previousRanks = map();
    previous.topTracks.forEach(function (track, index) {
      previousRanks[track.id] = index + 1;
    });

    const tracks = current.topTracks.slice(0, limit).map(function (track, index) {
      const rank = index + 1;
      const previousRank = previousRanks[track.id] || null;
      return {
        id: track.id,
        provider: track.provider,
        title: track.title,
        artist: track.artist,
        rank: rank,
        previousRank: previousRank,
        change: previousRank ? previousRank - rank : null,
        isNew: !previousRank
      };
    });

    return {
      year: current.year,
      previousYear: previousYear,
      hasPrevious: hasActivity(previous),
      delta: {
        minutes: current.listenedMinutes - previous.listenedMinutes,
        plays: current.totals.plays - previous.totals.plays,
        uniqueTracks: current.uniqueTracks - previous.uniqueTracks,
        activeDays: current.activeDays - previous.activeDays
      },
      tracks: tracks,
      current: current,
      previous: previous
    };
  }

  function availableYears() {
    const years = [];
    Object.keys(load()).forEach(function (key) {
      const year = Number(key.slice(0, 4));
      if (Number.isInteger(year) && years.indexOf(year) < 0) years.push(year);
    });
    return years.sort(function (a, b) {
      return b - a;
    });
  }

  function exportData() {
    return { version: VERSION, days: cleanDays(load()) };
  }

  function importData(payload, options) {
    const opts = options || {};
    const mode = opts.mode === "replace" ? "replace" : "merge";
    const source =
      payload && typeof payload === "object" && payload.days && typeof payload.days === "object"
        ? payload.days
        : payload;
    const incoming = cleanDays(source);

    if (mode === "replace") {
      cache = incoming;
    } else {
      const current = load();
      Object.keys(incoming).forEach(function (dayKeyValue) {
        const sourceDay = incoming[dayKeyValue];
        const targetDay = current[dayKeyValue] || (current[dayKeyValue] = map());
        Object.keys(sourceDay).forEach(function (id) {
          const next = sourceDay[id];
          const existing = targetDay[id];
          if (!existing) {
            targetDay[id] = next;
            return;
          }
          const merged = cloneEntry(existing);
          merged.plays = Math.max(merged.plays, next.plays);
          merged.completions = Math.max(merged.completions, next.completions);
          merged.skips = Math.max(merged.skips, next.skips);
          merged.seconds = Math.max(merged.seconds, next.seconds);
          merged.duration = Math.max(merged.duration, next.duration);
          if (next.firstAt && (!merged.firstAt || next.firstAt < merged.firstAt)) {
            merged.firstAt = next.firstAt;
          }
          if (next.lastAt > merged.lastAt) {
            merged.lastAt = next.lastAt;
            merged.title = next.title || merged.title;
            merged.artist = next.artist || merged.artist;
            merged.album = next.album || merged.album;
            merged.provider = next.provider || merged.provider;
          }
          targetDay[id] = merged;
        });
      });
    }

    enforceLimits(cache, Date.now());
    persist();
    let tracks = 0;
    Object.keys(cache).forEach(function (key) {
      tracks += Object.keys(cache[key]).length;
    });
    return { mode: mode, days: Object.keys(cache).length, tracks: tracks };
  }

  function clear() {
    cache = map();
    try {
      window.localStorage.removeItem(KEY);
    } catch (error) {
      console.warn("[wrapped] gagal menghapus statistik:", error);
    }
  }

  AM.Wrapped = {
    KEY: KEY,
    MAX_DAYS: MAX_DAYS,
    MAX_TRACKS_PER_DAY: MAX_TRACKS_PER_DAY,
    MAX_BYTES: MAX_BYTES,
    dayKey,
    enforceLimits: function (days, now, options) {
      return enforceLimits(cleanDays(days), now, options);
    },
    recordPlay,
    recordCompletion,
    recordSkip,
    addSeconds,
    report,
    compare,
    availableYears,
    exportData,
    importData,
    clear
  };
})(window.AM = window.AM || {});
