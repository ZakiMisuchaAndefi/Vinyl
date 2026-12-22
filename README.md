<div align="center">
  <img src="assets/logo-vinyl.png" width="96" alt="Vinyl" />

  <h1>Vinyl</h1>

  <sub>Pemutar musik streaming bergaya Material 3 Expressive yang tinggal buka, cari, putar. Tanpa akun, tanpa iklan, tanpa drama. Ada versi web, Windows, dan macOS — dan tentu, open source >_<</sub>

  <br /><br />

  <a href="https://github.com/ZakiMisuchaAndefi/Vinyl/releases/latest"><img src="https://img.shields.io/github/v/release/ZakiMisuchaAndefi/Vinyl?style=flat-square&label=release&color=ff7eb6&labelColor=1e1e2e" alt="Release" /></a>
  <a href="https://github.com/ZakiMisuchaAndefi/Vinyl/releases"><img src="https://img.shields.io/github/downloads/ZakiMisuchaAndefi/Vinyl/total?style=flat-square&label=downloads&color=8ecae6&labelColor=1e1e2e" alt="Unduhan" /></a>
  <img src="https://img.shields.io/badge/platform-web%20%7C%20windows%20%7C%20macOS-ffd166?style=flat-square&labelColor=1e1e2e" alt="Platform" />
  <a href="https://github.com/ZakiMisuchaAndefi/Vinyl/stargazers"><img src="https://img.shields.io/github/stars/ZakiMisuchaAndefi/Vinyl?style=flat-square&label=stars&color=c8b6ff&labelColor=1e1e2e" alt="Stars" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL--3.0--or--later-a6e3a1?style=flat-square&labelColor=1e1e2e" alt="Lisensi GPL-3.0-or-later" /></a>
</div>

> [!WARNING]
> Streaming dan FLAC butuh internet. Kalau sumbernya sedang ngambek, coba lagi beberapa saat ya.

---

## Mau dengerin? (●'◡'●)

1. **Paling gampang** — buka **[vinyl.my.id](https://vinyl.my.id)**, cari lagu, putar. Nggak perlu install apa pun.
2. **Mau aplikasi desktop?** Ambil di [releases terbaru](https://github.com/ZakiMisuchaAndefi/Vinyl/releases/latest):
   - Windows → `Vinyl-Setup-x.y.z.exe`
   - macOS → `Vinyl-x.y.z-universal.dmg` (Intel + Apple Silicon)
3. **Update?** Buka **Pengaturan → Tentang → Cek pembaruan**, lalu **Unduh** dan **Pasang & mulai ulang**. Nggak perlu buka browser lagi.

> [!NOTE]
> Build macOS belum ditandatangani Apple. Kalau macOS bilang aplikasinya rusak, jalankan ini sekali: `xattr -dr com.apple.quarantine /Applications/Vinyl.app`

## Tampilan (Material 3 Expressive · Denia Palette)

| Mode Gelap (Pure AMOLED) | Mode Terang (Porcelain) |
| :---: | :---: |
| <img src="docs/preview-home.png" alt="Beranda Vinyl — AMOLED Dark" /> | <img src="docs/preview-home-light.png" alt="Beranda Vinyl — Light Mode" /> |
| <img src="docs/preview-lyrics.png" alt="Now Playing & Lirik Sinkron — AMOLED Dark" /> | <img src="docs/preview-lyrics-light.png" alt="Now Playing & Lirik Sinkron — Light Mode" /> |

## Yang bisa kamu lakuin

- **Streaming tanpa ribet** — cari lagu atau tempel tautan YouTube, audio murni tanpa iklan dan tanpa tampilan video.
- **FLAC lossless** — kalau lagunya tersedia di katalog, dengerin versi lossless; kalau nggak, otomatis balik ke audio terbaik.
- **Lirik sinkron + romanisasi** — baris aktif membesar, aksara non-Latin dapat transliterasi lokal.
- **Unduh lagu** — FLAC atau audio YouTube langsung dari browser, tanpa `ffmpeg`.
- **Perpustakaan sendiri** — impor MP3, FLAC, M4A, WAV, atau OGG; metadata dan sampul dibaca otomatis dan disimpan lokal.
- **Radio otomatis** — antrean lanjut sendiri kayak autoplay, tapi nggak ngasal.
- **Pemutar lengkap** — tema **Material 3 Expressive** (mode gelap Pure AMOLED & mode terang Porcelain dengan transisi halus), panel lirik *progressive blur*, timer tidur, antrean melayang, acak, ulangi, dan pintasan keyboard.
- **Desktop offline-friendly** — perpustakaan, pengaturan, dan tampilan tetap jalan tanpa internet; streaming saja yang butuh koneksi.

## Jalanin sendiri

**Web** — buka [vinyl.my.id](https://vinyl.my.id), atau deploy repo ini ke Vercel. `api/*.js` otomatis jadi serverless function dan Web Analytics tinggal diaktifkan dari dashboard.

**Lokal** — butuh Node.js dan PowerShell:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\server.ps1
# lalu buka http://127.0.0.1:4173/
```

**Desktop**:

```powershell
npm install
npm start          # coba tanpa installer
npm run dist       # Windows installer -> dist\Vinyl-Setup-<versi>.exe
npm run dist:mac   # macOS DMG + ZIP universal (harus di macOS)
```

**Rilis versi baru**:

1. Naikkan `version` di `package.json`; samakan fallback versi web di `js/app.js` (`settingsAboutHTML`).
2. Opsional: tulis catatan rilis di `docs/releases/vX.Y.Z.md`. Workflow memakai berkas itu sebagai isi release bila ada.
3. Isi secret signing bila tersedia: `WIN_CSC_LINK`, `WIN_CSC_KEY_PASSWORD`, `MAC_CERTIFICATE_P12`, `MAC_CERTIFICATE_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`. Bila secret kosong, build tetap terbit tanpa tanda tangan dan workflow memberi peringatan.
4. `git tag vX.Y.Z && git push origin vX.Y.Z`
5. Workflow `.github/workflows/release.yml` bikin draf → build Windows + macOS → verifikasi → unggah → terbitkan.

**Sumber audio di web:** web memakai pemutar resmi YouTube. Ekstraksi audio lewat proxy/Invidious hanya aktif bila operator menyalakan `VINYL_ALLOW_UNVERIFIED_STREAMING=true`; desktop/lokal tetap memakai proxy sendiri agar EQ bekerja.

**Kenapa unduhan audio tidak ada di web?** Versi web resmi hanya memutar lewat pemutar YouTube; unduhan audio tersedia di aplikasi desktop. Endpoint unduhan menolak permintaan di web agar tidak menjadi jalur ekstraksi tanpa izin.

## FAQ

**Perlu akun?** Nggak. Cari, putar, dan lirik tanpa login. Unduhan audio tersedia di aplikasi desktop.

**Dataku dikirim ke mana?** Perpustakaan, riwayat, dan pengaturan cuma tersimpan di perangkatmu. Yang keluar cuma kata kunci pencarian dan permintaan audio ke penyedia.

**macOS bilang aplikasinya rusak?** Rilis resmi sudah ditandatangani dan dinotarisasi. Pesan itu biasanya muncul untuk build lokal yang belum punya sertifikat; jalankan `xattr -dr com.apple.quarantine /Applications/Vinyl.app` sekali saja.

**Update otomatis di macOS?** Rilis resmi sudah ditandatangani dan dinotarisasi. Auto-update tetap mengikuti kebijakan aplikasi; bila gagal, unduh DMG terbaru secara manual.

**Kenapa nggak ada Spotify?** Pemutaran Spotify butuh Premium, OAuth, dan Web Playback SDK — arsitekturnya beda. Vinyl pakai `<audio>` biasa.

**Boleh fork atau ubah?** Boleh banget! Proyek ini berlisensi **GPL-3.0-or-later** (lihat [LICENSE](LICENSE)) — jadi kalau kamu memodifikasi atau mendistribusikan ulang, turunannya juga harus tetap open source di bawah GPL-3.0 (atau lebih baru), plus sertakan pemberitahuan hak cipta dan kredit pihak ketiga di [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) ya.

## Mau bantu?

Punya ide, nemu bug, atau mau kirim PR? Mampir ke [CONTRIBUTING.md](CONTRIBUTING.md) buat panduan singkatnya ya (●'◡'●)

## Terima kasih ☆*: .｡. o(≧▽≦)o .｡.:*☆

Vinyl berdiri di atas kerja orang-orang keren ini. Mampir dan kasih star kalau sempat!

| Proyek | Lisensi | Dipakai untuk |
| --- | --- | --- |
| [Electron](https://github.com/electron/electron) | MIT | Runtime aplikasi desktop Windows & macOS |
| [electron-builder](https://github.com/electron-userland/electron-builder) | MIT | Installer NSIS, DMG, dan ZIP universal |
| [electron-updater](https://github.com/electron-userland/electron-builder/tree/master/packages/electron-updater) | MIT | Pembaruan dari GitHub Releases |
| [Inter](https://github.com/rsms/inter) | SIL OFL 1.1 | Font antarmuka |
| [pinyin-pro](https://github.com/zh-lx/pinyin-pro) | MIT | Romanisasi lirik Mandarin |
| [LRCLIB](https://github.com/tranxuanthang/lrclib) | MIT | Lirik sinkron lewat `lrclib.net` |
| [Monochrome](https://github.com/monochrome-music/monochrome) | Apache-2.0 | Katalog dan streaming FLAC Tracks |
| [Invidious](https://github.com/iv-org/invidious) | AGPL-3.0 | Audio YouTube di versi web |
| [tombulled/innertube](https://github.com/tombulled/innertube) | MIT | Referensi klien InnerTube |
| [@vercel/analytics](https://github.com/vercel/analytics) | MIT | Analitik halaman yang ramah privasi |

Juga terima kasih untuk **YouTube / YouTube Music**, **Tracks** (`tracks.monochrome.st`), **LRCLIB**, **Vercel**, **GitHub Actions & Releases**, serta para operator instance **Invidious** publik yang menjaga server dan bandwidth tetap hidup. Tanpa mereka, Vinyl cuma jadi pemutar file kosong.

Dan buat kamu yang melaporkan bug, memberi masukan, atau sekadar mampir dengerin — thank you, seriously.

## Lisensi

Vinyl dilisensikan di bawah **GNU General Public License v3.0 or later (`GPL-3.0-or-later`)** — lihat berkas [LICENSE](LICENSE) untuk teks lengkapnya. Untuk komponen pihak ketiga yang dibundel atau dirujuk, cek [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) ya :3

## Disclaimer

Vinyl adalah proyek pribadi yang dibagikan apa adanya. Tidak berafiliasi dengan YouTube, Apple Music, Monochrome, Invidious, LRCLIB, atau Vercel. Vinyl tidak menyimpan atau meng-host musik; semua audio diambil dari penyedia saat kamu minta. Nama dan merek dagang milik pemiliknya masing-masing.

Dibuat sambil dengerin yoasobi full nonstop pake IEM dan format FLAC!! [Zaki Misucha Andefi](https://github.com/ZakiMisuchaAndefi).
