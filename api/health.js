// SPDX-License-Identifier: GPL-3.0-or-later
// Kapabilitas server dan kebijakan sumber audio untuk klien.
//
// Web (Vercel) memakai pemutar resmi YouTube sebagai default. Ekstraksi audio
// lewat Invidious/proxy hanya aktif bila `VINYL_ALLOW_UNVERIFIED_STREAMING`
// dinyalakan secara eksplisit. Desktop/server lokal tetap memakai proxy audio
// sendiri (same-origin), sehingga EQ bisa bekerja.
const invidious = require("./_invidious");
const policy = require("./_source-policy");

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");

  const onVercel = policy.isServerless();
  const allowed = policy.allowUnverifiedStreaming();
  const instance = onVercel && allowed ? await invidious.pick() : null;
  const engine = !onVercel ? "proxy" : allowed && instance ? "invidious" : "iframe";

  res.json({
    // `innertube` berarti endpoint pencarian/radio (InnerTube) tersedia di
    // server; `engine` adalah jalur audio yang harus dipakai klien.
    innertube: true,
    ytdlp: false,
    ffmpeg: false,
    mp3: false,
    downloads: policy.canDownload(),
    engine,
    instance,
    // Klien hanya menghormati override `?engine=` untuk mesin yang true di
    // sini. Web yang ketat hanya mengizinkan iframe resmi.
    engines: policy.engines(),
    sourcePolicy: policy.policyName(),
    // Audio dari /api/stream berada di origin yang sama, sehingga bisa masuk
    // ke Web Audio (equalizer, kompresor, mono).
    canProcessAudio: engine === "proxy"
  });
};
