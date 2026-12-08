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
  let entry = null;

  if (videoId) {
    if (!lib.ID.test(videoId)) return res.status(400).send("ID video tidak valid");
    try {
      const quality = lib.qualityOf(req.query.quality);
      entry = await lib.getAudioUrl(videoId, quality, req.query.force === "1");
    } catch (error) {
      console.error("[stream] gagal menyiapkan audio:", error);
      return res.status(502).json({ error: "Layanan audio tidak tersedia saat ini." });
    }
  } else {
    if (!lib.isAllowed(target)) return res.status(400).send("URL tidak valid");
    entry = { url: target, headers: { "User-Agent": lib.VISIONOS_UA } };
  }

  const total = Number(new URL(entry.url).searchParams.get("clen"));
  const parsed = buildRange(req.headers.range, total);
  if (parsed.invalid) {
    res.statusCode = 416;
    res.setHeader("Content-Range", "bytes */" + total);
    res.setHeader("Accept-Ranges", "bytes");
    return res.end();
  }
  const range = parsed.range;

  try {
    const upstream = await fetchAllowedRange(entry.url, range, entry.headers);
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
