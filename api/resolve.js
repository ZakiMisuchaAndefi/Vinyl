// SPDX-License-Identifier: GPL-3.0-or-later
const lib = require("./_lib");
const { guard } = require("./_ratelimit");

// Mengembalikan URL proxy (/api/stream) karena URL googlevideo terikat ke IP yang me-resolve-nya.
module.exports = async (req, res) => {
  // Resolver dipanggil setiap lagu dimuat (termasuk kandidat cadangan), jadi
  // batasnya lebih longgar daripada pencarian.
  if (!guard(req, res, "resolve", 180)) return;

  const id = String(req.query.id || "");
  if (!lib.ID.test(id)) return res.status(400).json({ error: "ID video tidak valid" });
  const quality = lib.qualityOf(req.query.quality);
  try {
    const entry = await lib.getAudioUrl(id, quality, req.query.force === "1");
    res.setHeader("Cache-Control", "no-store");
    res.json({
      url:
        "/api/stream?id=" +
        encodeURIComponent(id) +
        "&quality=" +
        encodeURIComponent(quality),
      expires: entry.expires,
      quality,
      format: entry.format || null
    });
  } catch (error) {
    console.error("[resolve] gagal menyiapkan audio:", error);
    res.status(502).json({ error: "Layanan audio tidak tersedia saat ini." });
  }
};
