// SPDX-License-Identifier: GPL-3.0-or-later
/* ==========================================================================
   module-prompt.js — dialog persetujuan permission modul (Phase 3).

   Komponen ini hanya membangun tampilan dan menghitung grant. Ia tidak
   menyimpan grant, tidak memasang modul, dan tidak menjalankan kode modul.
   Pemanggil (halaman pengelolaan modul) menyerahkan hasil `open()` ke
   `AM.ModuleRegistry.setGrants`.

   Permission yang tidak dipilih pengguna tidak masuk ke grant. Modul dengan
   izin berisiko tinggi diberi badge agar pengguna tahu sebelum menyetujui.
   ========================================================================== */

(function (AM) {
  "use strict";

  const LABELS = Object.freeze({
    network: {
      label: "Akses jaringan",
      description: "Mengambil data dari domain yang disetujui lewat HTTPS."
    },
    "library.read": {
      label: "Baca perpustakaan",
      description: "Mencari dan membaca metadata trek serta album di perpustakaan."
    },
    "playlist.read": {
      label: "Baca playlist",
      description: "Melihat daftar dan isi playlist milik pengguna."
    },
    "playlist.write": {
      label: "Ubah playlist",
      description: "Menambah atau memindahkan trek di playlist milik pengguna."
    },
    "player.read": {
      label: "Baca status pemutar",
      description: "Melihat trek yang diputar, posisi, volume, dan antrean."
    },
    "queue.write": {
      label: "Ubah antrean",
      description: "Menambahkan trek ke antrean pemutar."
    },
    "lyrics.read": {
      label: "Baca lirik",
      description: "Membaca lirik yang sudah tersimpan untuk sebuah trek."
    },
    "lyrics.provide": {
      label: "Sediakan lirik",
      description: "Menawarkan lirik untuk trek yang diputar."
    },
    "metadata.provide": {
      label: "Sediakan metadata",
      description: "Menawarkan judul, artis, atau album untuk trek."
    },
    "artwork.provide": {
      label: "Sediakan sampul",
      description: "Menawarkan gambar sampul album."
    },
    "storage.module": {
      label: "Simpan data modul",
      description: "Menyimpan pengaturan kecil di ruang penyimpanan khusus modul."
    },
    "file.userSelected": {
      label: "Baca berkas pilihan",
      description: "Membaca berkas yang dipilih pengguna lewat dialog berkas."
    }
  });

  const RISKS = Object.freeze({
    high: "Perlu perhatian",
    medium: "Akses data",
    low: "Aman"
  });

  const HIGH_RISK = Object.freeze([
    "network",
    "playlist.write",
    "queue.write",
    "file.userSelected"
  ]);

  function isPlainObject(value) {
    return !!value && typeof value === "object" && !Array.isArray(value);
  }

  function text(value) {
    return String(value == null ? "" : value).trim();
  }

  function riskOf(name) {
    if (HIGH_RISK.indexOf(name) >= 0) return "high";
    if (name === "storage.module") return "low";
    if (name.indexOf(".provide") >= 0) return "low";
    return "medium";
  }

  function labelOf(name) {
    const known = LABELS[name];
    if (known) return known;
    return {
      label: name
        .split(".")
        .map(function (part) {
          return part ? part.charAt(0).toUpperCase() + part.slice(1) : part;
        })
        .join(" "),
      description: ""
    };
  }

  function declarationsOf(manifest, grants) {
    if (AM.ModulePermissions && typeof AM.ModulePermissions.summary === "function") {
      return AM.ModulePermissions.summary(manifest, grants);
    }
    const list = Array.isArray(manifest && manifest.permissions)
      ? manifest.permissions
      : [];
    return list.map(function (entry) {
      return {
        name: text(entry.name),
        reason: text(entry.reason),
        scopes: Array.isArray(entry.scopes) ? entry.scopes.slice() : [],
        grantedScopes: [],
        status: "pending"
      };
    });
  }

  // Ringkasan siap-render: label, deskripsi, alasan modul, domain, dan risiko.
  function describe(manifest, grants) {
    if (!isPlainObject(manifest) || !text(manifest.id)) return null;
    const publisher = isPlainObject(manifest.publisher) ? manifest.publisher : {};
    const permissions = declarationsOf(manifest, grants).map(function (entry) {
      const copy = labelOf(entry.name);
      const risk = riskOf(entry.name);
      return {
        name: entry.name,
        label: copy.label,
        description: copy.description,
        reason: entry.reason,
        scopes: Array.isArray(entry.scopes) ? entry.scopes.slice() : [],
        grantedScopes: Array.isArray(entry.grantedScopes)
          ? entry.grantedScopes.slice()
          : [],
        status: entry.status,
        risk: risk,
        riskLabel: RISKS[risk]
      };
    });
    const pending = permissions.filter(function (entry) {
      return entry.status !== "granted";
    });
    return {
      module: {
        id: text(manifest.id),
        name: text(manifest.name) || text(manifest.id),
        version: text(manifest.version),
        publisher: text(publisher.name) || text(publisher.id),
        license: text(manifest.license)
      },
      permissions: permissions,
      pending: pending.map(function (entry) {
        return entry.name;
      }),
      highRisk: permissions
        .filter(function (entry) {
          return entry.risk === "high";
        })
        .map(function (entry) {
          return entry.name;
        }),
      complete: pending.length === 0
    };
  }

  // Grant dibangun dari daftar nama yang dipilih. Permission yang tidak dipilih
  // dianggap ditolak dan tidak disimpan. Domain selalu diambil dari deklarasi
  // manifest, bukan dari input pengguna.
  function grantsFor(manifest, selected) {
    if (!isPlainObject(manifest) || !text(manifest.id)) return null;
    const api = AM.ModulePermissions;
    if (!api || typeof api.grant !== "function" || typeof api.emptyGrants !== "function") {
      return null;
    }
    const names = Array.isArray(selected) ? selected : [];
    const wanted = new Set(names.map(text).filter(Boolean));
    const declarations = Array.isArray(manifest.permissions)
      ? manifest.permissions
      : [];
    let grants = api.emptyGrants(manifest);
    declarations.forEach(function (entry) {
      const name = text(entry.name);
      if (!wanted.has(name)) return;
      const scopes = Array.isArray(entry.scopes) ? entry.scopes : [];
      const outcome = api.grant(manifest, grants, name, scopes);
      if (outcome && outcome.ok) grants = outcome.grants;
    });
    return grants;
  }

  function permissionRowsHtml(described, esc) {
    if (!described.permissions.length) {
      return (
        '<p class="module-perm__empty">Modul ini tidak meminta izin khusus. ' +
        "Ia tetap berjalan di sandbox tanpa akses ke data pengguna.</p>"
      );
    }
    const rows = described.permissions
      .map(function (entry) {
        const checked = " checked";
        const scopes =
          entry.scopes.length && entry.name === "network"
            ? '<p class="module-perm__scopes">Domain: ' +
              entry.scopes
                .map(function (scope) {
                  return "<code>" + esc(scope) + "</code>";
                })
                .join(", ") +
              "</p>"
            : "";
        return (
          '<li class="module-perm" data-permission="' +
          esc(entry.name) +
          '">' +
          '<label class="module-perm__check">' +
          '<input type="checkbox" data-permission-name="' +
          esc(entry.name) +
          '"' +
          checked +
          ">" +
          '<span class="module-perm__box" aria-hidden="true"></span>' +
          "</label>" +
          '<div class="module-perm__body">' +
          '<p class="module-perm__head">' +
          '<span class="module-perm__label">' +
          esc(entry.label) +
          "</span>" +
          '<span class="module-perm__risk module-perm__risk--' +
          esc(entry.risk) +
          '">' +
          esc(entry.riskLabel) +
          "</span>" +
          "</p>" +
          (entry.description
            ? '<p class="module-perm__desc">' + esc(entry.description) + "</p>"
            : "") +
          (entry.reason
            ? '<p class="module-perm__reason">Alasan modul: ' + esc(entry.reason) + "</p>"
            : "") +
          scopes +
          "</div>" +
          "</li>"
        );
      })
      .join("");
    return '<ul class="module-perm-list">' + rows + "</ul>";
  }

  function packageHtml(pkg, esc) {
    if (!isPlainObject(pkg)) return "";
    const files = Array.isArray(pkg.files) ? pkg.files.slice(0, 8) : [];
    return (
      '<div class="module-prompt__package">' +
      '<p class="module-prompt__package-title">Isi paket</p>' +
      '<p class="module-prompt__package-origin">' +
      esc(pkg.origin || "") +
      "</p>" +
      '<p class="module-prompt__package-meta">' +
      esc(pkg.meta || "") +
      "</p>" +
      (files.length
        ? '<ul class="module-prompt__files">' +
          files
            .map(function (path) {
              return "<li><code>" + esc(path) + "</code></li>";
            })
            .join("") +
          "</ul>"
        : "") +
      (Number(pkg.more) > 0
        ? '<p class="module-prompt__package-more">+' +
          esc(String(pkg.more)) +
          " berkas lain</p>"
        : "") +
      "</div>"
    );
  }

  function formatFingerprint(value) {
    const raw = text(value).toUpperCase();
    if (!raw) return "";
    return raw.replace(/(.{8})/g, "$1 ").trim();
  }

  // Kunci penanda tangan ditampilkan sebelum izin diminta. Kunci yang belum
  // pernah dipercaya memerlukan centang eksplisit; tombol pasang tidak
  // menyelesaikan dialog sebelum centang itu ada.
  function signatureHtml(signature, esc) {
    if (!isPlainObject(signature) || !signature.keyId) return "";
    const algorithm = text(signature.algorithmLabel) || text(signature.algorithm);
    const keyId = text(signature.keyId);
    const fingerprint = text(signature.fingerprint);
    const trusted = signature.trusted === true;
    return (
      '<div class="module-prompt__signature' +
      (trusted ? "" : " module-prompt__signature--untrusted") +
      '">' +
      '<p class="module-prompt__signature-title">Tanda tangan paket</p>' +
      '<p class="module-prompt__signature-meta">' +
      esc(algorithm || "Tidak dikenal") +
      (keyId ? " · kunci " + esc(keyId) : "") +
      "</p>" +
      (fingerprint
        ? '<p class="module-prompt__signature-fingerprint">Sidik jari: <code>' +
          esc(formatFingerprint(fingerprint)) +
          "</code></p>"
        : "") +
      (trusted
        ? '<p class="module-prompt__signature-note">Kunci ini cocok dengan kunci yang sudah kamu percayai.</p>'
        : '<label class="module-prompt__trust">' +
          '<input type="checkbox" data-signature-trust>' +
          "<span>Saya memercayai kunci penanda tangan ini untuk paket ini.</span>" +
          "</label>" +
          '<p class="module-prompt__signature-error" data-signature-error hidden>' +
          "Centang persetujuan kunci sebelum memasang." +
          "</p>") +
      "</div>"
    );
  }

  function open(options) {
    const opts = isPlainObject(options) ? options : {};
    const UI = opts.UI || AM.UI;
    const U = opts.Utils || AM.Utils;
    const described = describe(opts.manifest, opts.grants);
    if (!described || !UI || typeof UI.openModal !== "function") {
      return Promise.resolve({ confirmed: false, grants: null, permissions: [] });
    }
    const esc =
      U && typeof U.esc === "function"
        ? U.esc
        : function (value) {
            return String(value == null ? "" : value);
          };

    const body =
      '<div class="module-prompt">' +
      '<p class="module-prompt__intro">' +
      esc(described.module.name) +
      (described.module.version ? " versi " + esc(described.module.version) : "") +
      (described.module.publisher ? " oleh " + esc(described.module.publisher) : "") +
      " meminta izin berikut. Lepas centang izin yang tidak kamu berikan; " +
      "modul tetap bisa dipasang dengan izin terbatas.</p>" +
      signatureHtml(opts.signature, esc) +
      packageHtml(opts.package, esc) +
      permissionRowsHtml(described, esc) +
      '<p class="module-prompt__note">Izin bisa diubah kapan saja di halaman ' +
      "pengelolaan modul. Modul berjalan di sandbox tanpa akses DOM, cookie, " +
      "atau berkas selain yang kamu pilih.</p>" +
      "</div>";

    return new Promise(function (resolve) {
      let settled = false;
      function finish(confirmed) {
        if (settled) return true;
        if (!confirmed) {
          settled = true;
          resolve({
            confirmed: false,
            grants: opts.grants || null,
            permissions: described.pending,
            trustKey: false
          });
          return true;
        }
        if (isPlainObject(opts.signature) && opts.signature.trusted !== true) {
          const trustBox = modal.el.querySelector("[data-signature-trust]");
          if (!trustBox || !trustBox.checked) {
            const error = modal.el.querySelector("[data-signature-error]");
            if (error) error.hidden = false;
            if (trustBox && typeof trustBox.focus === "function") trustBox.focus();
            return false;
          }
        }
        const selected = Array.prototype.slice
          .call(modal.el.querySelectorAll("input[data-permission-name]:checked"))
          .map(function (input) {
            return input.getAttribute("data-permission-name");
          });
        settled = true;
        resolve({
          confirmed: true,
          grants: grantsFor(opts.manifest, selected),
          permissions: selected,
          trustKey: isPlainObject(opts.signature) && opts.signature.trusted !== true
        });
        return true;
      }

      const modal = UI.openModal({
        eyebrow: "Izin modul",
        title: opts.title || "Setujui izin modul",
        sub: opts.sub || described.module.id,
        body: body,
        width: "narrow",
        onClose: function () {
          finish(false);
        }
      });

      const footerDoc = (modal.el && modal.el.ownerDocument) || document;
      const footer = footerDoc.createDocumentFragment();
      if (UI.makeButton) {
        footer.appendChild(
          UI.makeButton("Batal", {
            onClick: function () {
              modal.close();
            }
          })
        );
        footer.appendChild(
          UI.makeButton(opts.confirmLabel || "Setujui & pasang", {
            primary: true,
            onClick: function () {
              // Dialog hanya ditutup bila persetujuan kunci sudah lengkap.
              // `finish()` mengembalikan false saat centang trust masih kosong.
              if (finish(true) === true) modal.close();
            }
          })
        );
        modal.setFooter(footer);
      }
    });
  }

  AM.ModulePrompt = {
    LABELS: LABELS,
    RISKS: RISKS,
    HIGH_RISK: HIGH_RISK,
    describe: describe,
    grantsFor: grantsFor,
    signatureHtml: signatureHtml,
    open: open
  };
})(window.AM = window.AM || {});
