// SPDX-License-Identifier: GPL-3.0-or-later
// Instance Invidious publik yang dipakai sebagai sumber audio di Vercel.
// YouTube memblokir semua permintaan audio dari IP datacenter, jadi audio
// diambil dari instance ini dan diputar langsung oleh browser pengunjung.
const invidious = require("./_invidious");

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");

  // Vercel tidak bisa mengambil audio YouTube dari IP datacenter, jadi web
  // memakai Invidious. Desktop/server lokal memakai resolver InnerTube sendiri
  // lewat /api/stream: same-origin, tanpa iklan, dan EQ bisa bekerja.
  const onVercel = process.env.VERCEL === "1";
  const instance = onVercel ? await invidious.pick() : null;
  const engine = onVercel ? (instance ? "invidious" : "iframe") : "proxy";

  res.json({
    // `innertube` berarti endpoint pencarian/radio (InnerTube) tersedia di
    // server; `engine` adalah jalur audio yang harus dipakai klien. Di web,
    // audio memakai Invidious/iframe meski pencarian tetap lewat InnerTube.
    innertube: true,
    ytdlp: false,
    ffmpeg: false,
    mp3: false,
    downloads: true,
    engine,
    instance,
    // Audio dari /api/stream berada di origin yang sama, sehingga bisa masuk
    // ke Web Audio (equalizer, kompresor, mono).
    canProcessAudio: engine === "proxy"
  });
};
