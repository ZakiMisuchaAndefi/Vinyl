// SPDX-License-Identifier: GPL-3.0-or-later
/* ==========================================================================
   wrapped-card.js — kartu rekap Wrapped yang bisa diunduh.

   Membuat satu gambar mandiri (SVG) dari `AM.Wrapped.report(year)`, lalu
   merendernya ke PNG di perangkat pengguna. Tidak ada unggahan jaringan dan
   tidak ada data yang meninggalkan perangkat.

   Pemisahan sengaja:
   - `build()` murni: hanya menyusun string SVG dari data yang sudah jadi,
     sehingga bisa diuji tanpa DOM;
   - `download()` memakai DOM/Canvas/Blob dan hanya berjalan di browser.

   Nama trek/artis berasal dari pengguna sehingga selalu di-escape XML.
   ========================================================================== */

(function (AM) {
  "use strict";

  const WIDTH = 1080;
  const HEIGHT = 1350;
  const MAX_TRACKS = 5;
  const PAD = 80;
  const CONTENT_WIDTH = WIDTH - PAD * 2;

  const COLORS = {
    bgFrom: "#1a1218",
    bgTo: "#0d0a0e",
    text: "#f5eef2",
    muted: "#a99aa2",
    faint: "#6f626a",
    accent: "#f29bbb",
    accentStrong: "#c92a68",
    panel: "#1e1820",
    divider: "#302730"
  };

  const FONT =
    "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";

  function escapeXml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&apos;");
  }

  function text(value, max) {
    const raw = String(value == null ? "" : value)
      .replace(/[\u0000-\u001f\u007f]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (!max || raw.length <= max) return raw;
    return raw.slice(0, Math.max(1, max - 1)).trim() + "\u2026";
  }

  function whole(value) {
    const number = Math.floor(Number(value));
    if (!Number.isFinite(number) || number <= 0) return 0;
    return number;
  }

  function t(value) {
    const raw = String(value == null ? "" : value);
    if (AM.I18n && typeof AM.I18n.translate === "function") {
      try {
        return AM.I18n.translate(raw);
      } catch (error) {
        return raw;
      }
    }
    return raw;
  }

  function headline(report) {
    const seconds = whole(report && report.totals && report.totals.seconds);
    const minutes = whole(report && report.listenedMinutes);
    const plays = whole(report && report.totals && report.totals.plays);
    if (seconds >= 60 || minutes > 0) {
      return t((minutes || Math.round(seconds / 60)) + " menit mendengarkan");
    }
    if (seconds > 0) return t(seconds + " detik mendengarkan");
    return t(plays + " putaran");
  }

  function headlineSize(value) {
    const length = String(value || "").length;
    if (length <= 22) return 76;
    if (length <= 30) return 64;
    if (length <= 40) return 54;
    return 46;
  }

  function statBox(x, label, value) {
    const y = 548;
    return (
      '<g>' +
      '<rect x="' +
      x +
      '" y="' +
      y +
      '" width="280" height="138" rx="18" fill="' +
      COLORS.panel +
      '"/>' +
      '<text x="' +
      (x + 24) +
      '" y="' +
      (y + 62) +
      '" font-family="' +
      FONT +
      '" font-size="44" font-weight="700" fill="' +
      COLORS.text +
      '">' +
      escapeXml(value) +
      "</text>" +
      '<text x="' +
      (x + 24) +
      '" y="' +
      (y + 100) +
      '" font-family="' +
      FONT +
      '" font-size="20" fill="' +
      COLORS.muted +
      '">' +
      escapeXml(label) +
      "</text>" +
      "</g>"
    );
  }

  function trackRows(tracks) {
    if (!tracks.length) {
      return (
        '<text x="' +
        PAD +
        '" y="860" font-family="' +
        FONT +
        '" font-size="26" fill="' +
        COLORS.faint +
        '">' +
        escapeXml(t("Belum ada trek yang diputar.")) +
        "</text>"
      );
    }
    return tracks
      .map(function (track, index) {
        const top = 806 + index * 84;
        const title = text(track.title || "Lagu tanpa judul", 38);
        const artist = text(
          [track.artist, track.album].filter(Boolean).join(" · "),
          46
        );
        const plays = whole(track.plays);
        return (
          '<g>' +
          '<text x="' +
          PAD +
          '" y="' +
          (top + 34) +
          '" font-family="' +
          FONT +
          '" font-size="28" font-weight="700" fill="' +
          COLORS.accent +
          '" text-anchor="start">' +
          (index + 1) +
          "</text>" +
          '<text x="' +
          (PAD + 44) +
          '" y="' +
          (top + 32) +
          '" font-family="' +
          FONT +
          '" font-size="28" font-weight="600" fill="' +
          COLORS.text +
          '">' +
          escapeXml(title) +
          "</text>" +
          '<text x="' +
          (PAD + 44) +
          '" y="' +
          (top + 62) +
          '" font-family="' +
          FONT +
          '" font-size="20" fill="' +
          COLORS.muted +
          '">' +
          escapeXml(artist || "—") +
          "</text>" +
          '<text x="' +
          (WIDTH - PAD) +
          '" y="' +
          (top + 40) +
          '" font-family="' +
          FONT +
          '" font-size="24" font-weight="700" fill="' +
          COLORS.text +
          '" text-anchor="end">' +
          plays +
          "</text>" +
          '<text x="' +
          (WIDTH - PAD) +
          '" y="' +
          (top + 66) +
          '" font-family="' +
          FONT +
          '" font-size="18" fill="' +
          COLORS.faint +
          '" text-anchor="end">' +
          escapeXml(t("putaran")) +
          "</text>" +
          "</g>"
        );
      })
      .join("");
  }

  function build(report, options) {
    const opts = options || {};
    const data = report || {};
    const year = whole(data.year) || new Date().getFullYear();
    const totals = data.totals || {};
    const tracks = (Array.isArray(data.topTracks) ? data.topTracks : []).slice(
      0,
      MAX_TRACKS
    );
    const headlineText = headline(data);
    const minutes = whole(data.listenedMinutes);
    const stats = [
      statBox(PAD, t("Putaran"), String(whole(totals.plays))),
      statBox(
        PAD + 320,
        t("Hari aktif"),
        String(whole(data.activeDays))
      ),
      statBox(
        PAD + 640,
        t("Trek unik"),
        String(whole(data.uniqueTracks))
      )
    ].join("");
    const label = t("Wrapped") + " " + year;
    const footer = t("Vinyl · hanya di perangkat ini");

    return (
      '<svg xmlns="http://www.w3.org/2000/svg" width="' +
      WIDTH +
      '" height="' +
      HEIGHT +
      '" viewBox="0 0 ' +
      WIDTH +
      " " +
      HEIGHT +
      '" role="img" aria-label="' +
      escapeXml(label) +
      '">' +
      "<title>" +
      escapeXml(label) +
      "</title>" +
      "<defs>" +
      '<linearGradient id="wrapped-bg" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0" stop-color="' +
      COLORS.bgFrom +
      '"/>' +
      '<stop offset="1" stop-color="' +
      COLORS.bgTo +
      '"/>' +
      "</linearGradient>" +
      '<linearGradient id="wrapped-accent" x1="0" y1="0" x2="1" y2="0">' +
      '<stop offset="0" stop-color="' +
      COLORS.accent +
      '"/>' +
      '<stop offset="1" stop-color="' +
      COLORS.accentStrong +
      '"/>' +
      "</linearGradient>" +
      "</defs>" +
      '<rect width="' +
      WIDTH +
      '" height="' +
      HEIGHT +
      '" fill="url(#wrapped-bg)"/>' +
      '<circle cx="980" cy="150" r="300" fill="' +
      COLORS.accent +
      '" opacity="0.07"/>' +
      '<circle cx="120" cy="1240" r="260" fill="' +
      COLORS.accentStrong +
      '" opacity="0.08"/>' +
      '<rect width="' +
      WIDTH +
      '" height="10" fill="url(#wrapped-accent)"/>' +
      '<text x="' +
      PAD +
      '" y="118" font-family="' +
      FONT +
      '" font-size="22" font-weight="700" letter-spacing="7" fill="' +
      COLORS.accent +
      '">VINYL WRAPPED</text>' +
      '<text x="' +
      PAD +
      '" y="232" font-family="' +
      FONT +
      '" font-size="104" font-weight="800" fill="' +
      COLORS.text +
      '">' +
      year +
      "</text>" +
      '<text x="' +
      PAD +
      '" y="288" font-family="' +
      FONT +
      '" font-size="24" fill="' +
      COLORS.muted +
      '">' +
      escapeXml(t("Rekap tahunan")) +
      "</text>" +
      '<text x="' +
      PAD +
      '" y="424" font-family="' +
      FONT +
      '" font-size="' +
      headlineSize(headlineText) +
      '" font-weight="700" fill="' +
      COLORS.text +
      '">' +
      escapeXml(headlineText) +
      "</text>" +
      (minutes > 0
        ? '<text x="' +
          PAD +
          '" y="470" font-family="' +
          FONT +
          '" font-size="22" fill="' +
          COLORS.faint +
          '">' +
          escapeXml(t("hanya di perangkat ini")) +
          "</text>"
        : "") +
      stats +
      '<text x="' +
      PAD +
      '" y="770" font-family="' +
      FONT +
      '" font-size="26" font-weight="700" fill="' +
      COLORS.text +
      '">' +
      escapeXml(t("Trek teratas")) +
      "</text>" +
      '<text x="' +
      (WIDTH - PAD) +
      '" y="770" font-family="' +
      FONT +
      '" font-size="20" fill="' +
      COLORS.faint +
      '" text-anchor="end">' +
      escapeXml(t("putaran")) +
      "</text>" +
      '<rect x="' +
      PAD +
      '" y="792" width="' +
      CONTENT_WIDTH +
      '" height="1" fill="' +
      COLORS.divider +
      '"/>' +
      trackRows(tracks) +
      '<rect x="' +
      PAD +
      '" y="1218" width="' +
      CONTENT_WIDTH +
      '" height="1" fill="' +
      COLORS.divider +
      '"/>' +
      '<text x="' +
      PAD +
      '" y="1268" font-family="' +
      FONT +
      '" font-size="20" fill="' +
      COLORS.faint +
      '">' +
      escapeXml(footer) +
      "</text>" +
      '<text x="' +
      (WIDTH - PAD) +
      '" y="1268" font-family="' +
      FONT +
      '" font-size="20" font-weight="700" fill="' +
      COLORS.accent +
      '" text-anchor="end">' +
      year +
      "</text>" +
      "</svg>"
    );
  }

  function filename(report, options) {
    const opts = options || {};
    if (opts.filename) return String(opts.filename);
    const year = whole(report && report.year) || new Date().getFullYear();
    return "vinyl-wrapped-" + year + ".png";
  }

  function saveBlob(blob, name) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    link.rel = "noopener";
    link.style.display = "none";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 10000);
  }

  function svgBlob(markup) {
    return new Blob([markup], { type: "image/svg+xml;charset=utf-8" });
  }

  function toPng(markup) {
    return new Promise(function (resolve, reject) {
      const image = new Image();
      image.onload = function () {
        try {
          const canvas = document.createElement("canvas");
          canvas.width = WIDTH;
          canvas.height = HEIGHT;
          const context = canvas.getContext("2d");
          if (!context) {
            reject(new Error("Kanvas tidak tersedia."));
            return;
          }
          context.drawImage(image, 0, 0, WIDTH, HEIGHT);
          if (typeof canvas.toBlob !== "function") {
            reject(new Error("Ekspor PNG tidak didukung."));
            return;
          }
          canvas.toBlob(function (blob) {
            if (!blob) {
              reject(new Error("Gagal membuat PNG."));
              return;
            }
            resolve(blob);
          }, "image/png");
        } catch (error) {
          reject(error);
        }
      };
      image.onerror = function () {
        reject(new Error("Gagal merender kartu."));
      };
      image.src =
        "data:image/svg+xml;charset=utf-8," + encodeURIComponent(markup);
    });
  }

  function download(report, options) {
    const opts = options || {};
    const markup = build(report, opts);
    const name = filename(report, opts);
    if (typeof document === "undefined" || typeof Image !== "function") {
      return Promise.reject(new Error("Ekspor gambar hanya tersedia di browser."));
    }
    return toPng(markup)
      .then(function (blob) {
        saveBlob(blob, name);
        return { format: "png", filename: name };
      })
      .catch(function () {
        // Sebagian browser membatasi canvas dari SVG data URL. Gambar SVG
        // tetap bisa dibuka dan dibagikan, jadi jangan gagalkan pengguna.
        const fallback = name.replace(/\.png$/i, "") + ".svg";
        saveBlob(svgBlob(markup), fallback);
        return { format: "svg", filename: fallback };
      });
  }

  function supportsShare(target) {
    const nav =
      target || (typeof navigator !== "undefined" ? navigator : null);
    if (!nav || typeof nav.share !== "function" || typeof nav.canShare !== "function") {
      return false;
    }
    if (typeof File !== "function" || typeof Blob !== "function") return false;
    try {
      const probe = new File([new Blob(["wrapped"], { type: "image/png" })], "wrapped.png", {
        type: "image/png"
      });
      return nav.canShare({ files: [probe] }) === true;
    } catch (error) {
      return false;
    }
  }

  function share(report, options) {
    const opts = options || {};
    const name = filename(report, opts);
    if (!supportsShare()) {
      return download(report, opts).then(function (result) {
        return Object.assign({ shared: false, fallback: true }, result);
      });
    }
    const markup = build(report, opts);
    const year = whole(report && report.year) || new Date().getFullYear();
    return toPng(markup)
      .then(function (blob) {
        const file = new File([blob], name, { type: "image/png" });
        return Promise.resolve(
          navigator.share({
            files: [file],
            title: t("Wrapped") + " " + year
          })
        ).then(function () {
          return { shared: true, format: "png", filename: name };
        });
      })
      .catch(function (error) {
        if (error && error.name === "AbortError") {
          return { shared: false, cancelled: true };
        }
        // Render atau berbagi gagal: berikan berkasnya lewat unduhan agar
        // pengguna tetap mendapat kartu.
        return download(report, opts).then(function (result) {
          return Object.assign({ shared: false, fallback: true }, result);
        });
      });
  }

  AM.WrappedCard = {
    WIDTH,
    HEIGHT,
    MAX_TRACKS,
    build,
    filename,
    canShare: supportsShare,
    download,
    share
  };
})(window.AM = window.AM || {});
