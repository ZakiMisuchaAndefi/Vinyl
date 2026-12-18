// SPDX-License-Identifier: GPL-3.0-or-later
const { Readable } = require("stream");
const lib = require("./_lib");
const policy = require("./_source-policy");
const { buildRange } = require("./_range");

async function fetchAllowedRange(target, range, headers) {
  let current = target;
  let redirects = 0;
  while (true) {
    const response = await fetch(current, {
      method: "GET",
      redirect: "manual",
      headers: Object.assign({ Range: range }, headers || {})
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) return response;
      if (redirects >= 5) {
        await response.body?.cancel();
        throw new Error("Terlalu banyak redirect saat mengambil audio");
      }
      current = new URL(location, current).toString();
      if (!lib.isAllowed(current)) {
        await response.body?.cancel();
        throw new Error("URL redirect tidak valid");
      }
      await response.body?.cancel();
      redirects += 1;
      continue;
    }

    return response;
  }
}

module.exports = async (req, res) => {
  // Web yang ketat hanya memakai pemutar resmi YouTube; endpoint proxy audio
  // ditolak agar tidak menjadi jalur ekstraksi stream tanpa izin.
  if (!policy.canUseStreamEndpoint()) {
    return res.status(403).json({
      error: "Endpoint audio tidak tersedia di versi web.",
      code: "source-policy"
    });
  }

  const target = String(req.query.u || "");
  const videoId = String(req.query.id || "");
  const forced = req.query.force === "1";
  const quality = lib.qualityOf(req.query.quality);
  let entry = null;

  if (videoId) {
    if (!lib.ID.test(videoId)) return res.status(400).send("ID video tidak valid");
    try {
      entry = await lib.getAudioUrl(videoId, quality, forced);
    } catch (error) {
      console.error("[stream] gagal menyiapkan audio:", error);
      return res.status(502).json({ error: "Layanan audio tidak tersedia saat ini." });
    }
  } else {
    if (!lib.isAllowed(target)) return res.status(400).send("URL tidak valid");
    entry = { url: target, headers: { "User-Agent": lib.VISIONOS_UA } };
  }

  async function openEntry(currentEntry) {
    const total = Number(new URL(currentEntry.url).searchParams.get("clen"));
    const parsed = buildRange(req.headers.range, total);
    if (parsed.invalid) {
      return { invalidRange: true, total };
    }
    const upstream = await fetchAllowedRange(currentEntry.url, parsed.range, currentEntry.headers);
    return { invalidRange: false, total, upstream };
  }

  try {
    let opened = null;
    let firstFailure = null;
    try {
      opened = await openEntry(entry);
    } catch (error) {
      firstFailure = error;
    }

    // URL cache bisa ditolak lebih awal oleh Google Video (403/404/reset) saat
    // jaringan atau sesi CDN berubah. Segarkan URL sekali secara transparan.
    const needsRefresh =
      videoId &&
      !forced &&
      (firstFailure ||
        (opened &&
          !opened.invalidRange &&
          opened.upstream &&
          !opened.upstream.ok &&
          opened.upstream.status !== 416));

    if (needsRefresh) {
      if (opened && opened.upstream) {
        await opened.upstream.body?.cancel().catch(() => {});
      }
      entry = await lib.getAudioUrl(videoId, quality, true);
      opened = await openEntry(entry);
      firstFailure = null;
    }

    if (firstFailure) throw firstFailure;

    if (opened.invalidRange) {
      res.statusCode = 416;
      res.setHeader("Content-Range", "bytes */" + opened.total);
      res.setHeader("Accept-Ranges", "bytes");
      return res.end();
    }

    const upstream = opened.upstream;
    if (!upstream.ok && upstream.status !== 416) {
      console.error("[stream] Google Video menolak permintaan audio:", upstream.status);
      await upstream.body?.cancel();
      return res.status(502).json({ error: "Layanan audio tidak tersedia saat ini." });
    }
    res.statusCode = upstream.status;
    ["content-type", "content-length", "content-range"].forEach((h) => {
      const v = upstream.headers.get(h);
      if (v) res.setHeader(h, v);
    });
    res.setHeader("Accept-Ranges", "bytes");
    res.setHeader("Cache-Control", "no-store");
    if (!upstream.body) return res.end();
    const body = Readable.fromWeb(upstream.body);
    res.on("close", () => {
      if (!res.writableEnded) body.destroy();
    });
    body.on("error", (error) => {
      console.error("[stream] gagal meneruskan audio:", error);
      if (!res.destroyed) res.destroy();
    });
    body.pipe(res);
  } catch (error) {
    console.error("[stream] gagal streaming audio:", error);
    if (!res.headersSent) res.status(502).json({ error: "Layanan audio tidak tersedia saat ini." });
  }
};
