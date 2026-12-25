# Vinyl untuk Android TV

Aplikasi **native Android TV** (Kotlin + XML Views + Media3 ExoPlayer) yang dirancang khusus agar **ringan di perangkat Android TV / Google TV spek menengah–rendah** (RAM 1–2 GB).

## Kenapa ringan?

- **Tanpa WebView / Chromium & tanpa Jetpack Compose**: memakai XML Views + `RecyclerView` murni sehingga konsumsi RAM jauh lebih kecil (~40–60 MB).
- **Tanpa efek blur berat**: tampilan **Pure AMOLED (`#000000`) + Denia Palette** berfokus pada kontras tajam dan ramah GPU TV.
- **Cache sampul dibatasi ketat**: loader gambar memakai `RGB_565` (hemat 50% RAM dibanding `ARGB_8888`), downsampling `inSampleSize`, dan batas memori maksimal 10 MB yang otomatis dibersihkan saat sistem meminta memori (`onTrimMemory`).
- **Buffer ExoPlayer dibatasi 4 MB**: streaming FLAC lossless maupun Opus/AAC tidak akan menghabiskan RAM TV.
- **APK kecil (R8 minify + shrinkResources)** dan hanya menyertakan ABI yang dipakai Android TV (`armeabi-v7a`, `arm64-v8a`, `x86_64`).

## Fitur v1

- **Beranda**: saran pencarian cepat & riwayat putar lokal.
- **Cari**: pencarian musik langsung ke YouTube Music / YouTube + dukungan **Voice Search** dari remote Android TV.
- **Layar Diputar + Lirik Sinkron**: sampul besar, badge kualitas (`FLAC` / `OPUS` / `AAC`), kontrol remote media keys, seek `-10s/+10s`, Favorit, Radio otomatis, dan lirik sinkron dari **LRCLIB**.
- **FLAC Lossless + Fallback YouTube**: otomatis mencari FLAC di `tracks.monochrome.st`, lalu fallback mulus ke audio YouTube (`visionOS` InnerTube) jika tidak tersedia.
- **Favorit & Antrean**: tersimpan lokal secara ringan tanpa database berat.

## Cara Build APK

### 1. Otomatis lewat GitHub Actions (paling mudah)

1. Push folder `android-tv/` dan `.github/workflows/build-android-tv.yml` ke GitHub (atau jalankan manual dari tab **Actions → Build Android TV APK → Run workflow**).
2. Unduh artefak **`vinyl-android-tv-release-apk`** (lebih kecil & sudah dioptimasi R8).
3. Pasang ke Android TV lewat USB / *Send Files to TV* / `adb install`.

### 2. Build Lokal (jika Android SDK & Gradle sudah terpasang)

```powershell
cd android-tv
gradle assembleRelease
# Hasil APK: android-tv\app\build\outputs\apk\release\app-release.apk
```

### Sideload via ADB (opsional)

```powershell
adb connect <IP_ANDROID_TV>:5555
adb install -r android-tv\app\build\outputs\apk\release\app-release.apk
```
