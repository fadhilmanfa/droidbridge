# DroidBridge

Aplikasi desktop (Windows & macOS) + aplikasi pendamping Android untuk mentransfer **galeri, file, info perangkat, dan backup media** dari HP Android ke komputer — tanpa cloud, langsung lewat **USB (ADB port-forward)** atau **Wi-Fi lokal**.

> **2 bahasa pemrograman:** Kotlin (Android) + TypeScript (Electron desktop).
> **1 project:** monorepo pnpm (desktop, Android, dan protokol bersama).

## Fokus utama: transfer USB cepat

Jalur USB memakai **ADB forwarding**:

```
HP Android (Kotlin)                                     Desktop (Electron + TypeScript)
┌────────────────────────────┐                        ┌──────────────────────────────────────┐
│ Ktor HTTPS server (TLS)    │                        │ bundled adb (platform-tools)         │
│  • tulis port ke           │◄──── kabel USB ───────►│  • adb devices -l / start-server     │
│    Android/data/.../       │   adb forward          │  • baca server_port via adb shell    │
│    files/server_port       │   tcp:0 → tcp:<port>   │  • adb forward tcp:0 tcp:<port>      │
│  • /api/v1/handshake       │                        │  • HTTPS client ke 127.0.0.1:<local> │
│  • streaming 256 KB buffer │                        │    (sertifikat tetap di-pin)         │
└────────────────────────────┘                        └──────────────────────────────────────┘
            ▲                                                            │
            └──────────────── fallback Wi-Fi (mDNS / IP manual) ◄────────┘
```

- **ADB hanya sebagai pipa** (port-forward); data mengalir lewat HTTPS + TLS pinning yang sama dengan jalur Wi-Fi.
- **Prioritas USB**: bila perangkat terdeteksi lewat ADB, desktop otomatis memakai endpoint `127.0.0.1:<localPort>`; bila kabel dicabut, desktop kembali ke Wi-Fi.
- **Tuning kecepatan** (`apps/desktop/src/main/transferManager.ts` + `downloader.ts`):
  - Total hingga **8 stream** per perangkat. Banyak file → 8 worker paralel. Sedikit file besar → **chunked Range paralel** (2–8 koneksi per file) + resume per chunk.
  - Buffer streaming **256 KB**, `Content-Length` tetap (bukan chunked), keep-alive agent, `.part` atomik, ETag + `If-Range` untuk resume yang aman.
  - Server Android membatasi 8 stream (`Semaphore(8)`) dan thumbnail 4 stream.
- **Target kecepatan** (tergantung HP, kabel, port, storage):
  - USB 2.0: ~**35–40 MB/s** (batas praktis USB 2.0 High Speed).
  - USB 3.x: **100–200+ MB/s** di HP/kabel USB 3 yang mendukung (multi-stream).
  - Wi-Fi 5/6: biasanya 20–60 MB/s.
  - Banyak kabel USB-C murah hanya USB 2.0 — cek kabel & port sebelum menyimpulkan bottleneck.

### Syarat di HP untuk USB cepat

1. Aktifkan **Opsi Developer → USB Debugging** (sekali saja).
2. Colok kabel USB, setujui prompt **"Izinkan USB debugging"** (centang selalu izinkan untuk komputer ini).
3. Buka aplikasi DroidBridge di HP → nyalakan **Koneksi Desktop Aktif**.
4. Di desktop → **Pairing perangkat** → perangkat muncul dengan badge **USB** → masukkan kode 6 digit.

Tanpa USB debugging, aplikasi tetap bisa dipakai lewat **Wi-Fi lokal** (mDNS atau input IP manual).

## Fitur

| Fitur | Status |
|---|---|
| Galeri (foto & video, grid virtual, thumbnail on-device, lightbox, cari, multi-select, simpan ke PC) | ✅ |
| File (folder SAF + root media virtual, navigasi folder, unduh file terpilih) | ✅ |
| Info perangkat (model, Android, baterai, storage, transport USB/Wi-Fi, fingerprint sertifikat) | ✅ |
| Backup incremental media & folder SAF (diff size + dateModified, resume per chunk, riwayat, buka folder) | ✅ |
| Transport USB ADB forward + fallback Wi-Fi | ✅ |
| Transfer Center (progress, speed, ETA, cancel) | ✅ |
| Pairing kode 6 digit, TLS pinning SHA-256, revoke client | ✅ |
| Upload PC → HP / restore backup | ⏳ post-MVP |
| Kontak/SMS/data aplikasi (WhatsApp dll.) | ❌ di luar scope (butuh root/izin khusus) |

## Struktur repo

```
droidbridge/
├─ apps/
│  ├─ android/                      # Gradle multi-module (Kotlin)
│  │  ├─ app/                       # Compose UI + foreground service
│  │  ├─ core-protocol/             # DTO generated dari OpenAPI + Protocol.kt
│  │  ├─ core-media/                # MediaStore, thumbnail, SAF, DataStore
│  │  ├─ core-transfer/             # RangeParser, StreamUtils (buffer 256 KB)
│  │  └─ core-server/               # Ktor HTTPS, TLS cert, pairing, mDNS, streaming
│  └─ desktop/                      # Electron + React + TypeScript
│     ├─ src/main/                  # adb.ts, usbManager.ts, transferManager.ts, downloader.ts, ...
│     ├─ src/preload/               # contextBridge API (CJS, sandbox-safe)
│     ├─ src/renderer/              # UI React + Tailwind
│     ├─ tests/                     # Vitest (17 test)
│     ├─ scripts/build-main.mjs     # bundling esbuild main & preload
│     └─ electron-builder.yml
├─ packages/protocol-ts/            # Tipe TS generated + zod validators + IPC types
├─ shared/protocol/                 # openapi.yaml (sumber kebenaran) + fixtures JSON
├─ scripts/                         # proto-gen, gradle wrapper, fetch-platform-tools, bench-transfer
├─ .github/workflows/ci.yml
├─ VERSION
└─ package.json                     # Script orkestrasi root
```

## Menyiapkan lingkungan

Kebutuhan: Node.js ≥ 22 + pnpm, JDK 21, Android SDK (platform 36, build-tools 36), Git.

```powershell
git clone https://github.com/fadhilmanfa/droidbridge.git
cd droidbridge
pnpm install
pnpm proto:gen          # generate tipe TS + DTO Kotlin dari OpenAPI
pnpm adb:fetch          # unduh Android platform-tools (adb) ke apps/desktop/resources/platform-tools
```

Android SDK (opsional, untuk build APK): set `ANDROID_HOME` / `ANDROID_SDK_ROOT` dan `JAVA_HOME`. Script `scripts/gradle.mjs` otomatis memakai SDK di `.cache/android-sdk` (bila ada) dan mendeteksi JDK Temurin di Windows bila `JAVA_HOME` belum diatur.

## Menjalankan

```powershell
# Desktop (development, Vite + Electron)
pnpm desktop:dev

# Desktop build produksi (main + preload + renderer)
pnpm desktop:build

# Android: build + instal APK debug ke HP (USB debugging aktif)
node scripts/gradle.mjs installDebug

# atau build saja, lalu instal manual
pnpm android:build
adb install -r apps\android\app\build\outputs\apk\debug\app-debug.apk

# buka aplikasi & lihat log-nya
adb shell monkey -p com.droidbridge.app 1
adb logcat --pid=$(adb shell pidof com.droidbridge.app)

# Test
pnpm --filter @droidbridge/protocol test
pnpm --filter @droidbridge/desktop test
pnpm --filter @droidbridge/desktop typecheck
```

> `apps/desktop/src/main/index.ts` mencari `adb` berurutan: env `DROIDBRIDGE_ADB_PATH` → `resources/platform-tools/adb(.exe)` (dev) atau `process.resourcesPath/platform-tools/adb(.exe)` (packaged) → `adb` di PATH.

## Benchmark kecepatan USB

```powershell
# USB via ADB forward (butuh token + media id; lihat catatan di bawah)
node scripts/bench-transfer.mjs --serial <serial> --token <token> --media-id <id> --read-port

# Wi-Fi / manual
node scripts/bench-transfer.mjs --host 192.168.1.10 --port <port> --token <token> --media-id <id>
```

Script mengukur 1 stream penuh vs chunked Range paralel 2/4/8 koneksi dan melaporkan MB/s. Hasil dipengaruhi kabel/port USB (2.0 vs 3.x), HP, dan storage. Untuk target >100 MB/s: HP dengan USB 3.x + kabel data USB 3 + port USB 3.

## Protokol & keamanan

- Kontrak: `shared/protocol/openapi.yaml` (`/api/v1`); perubahan aditif tanpa naik versi, breaking → `/api/v2`.
- Endpoint highlight:
  - `GET /api/v1/handshake` *(tanpa token)* → `{deviceId, deviceName, protocolVersion, appVersion}` untuk identifikasi USB.
  - `POST /api/v1/pair` → kode 6 digit (120 dtk, 5 percobaan) → token acak 256-bit; HP hanya menyimpan hash token.
  - `GET /api/v1/media`, `/media/{id}/thumbnail`, `/media/{id}/content` (Range/If-Range/ETag), `/fs/*`.
- Server Android memakai sertifikat self-signed ECDSA P-256 yang dibuat sekali; desktop menyimpan fingerprint SHA-256 saat pairing dan menolak sertifikat yang berubah.
- Electron: `contextIsolation`, `sandbox`, `nodeIntegration: false`, CSP ketat di produksi, validasi IPC dengan zod, token dienkripsi `safeStorage` (DPAPI/Keychain), thumbnail/preview lewat custom protocol `app-media://` dengan validasi path.

## Packaging

```powershell
pnpm desktop:dist      # electron-builder: NSIS (Windows) / DMG universal (macOS)
```

- `extraResources` menyertakan `resources/platform-tools` hasil `pnpm adb:fetch` (jalankan di masing-masing OS/runner).
- macOS: butuh Developer ID + notarization, entitlements di `apps/desktop/build/entitlements.mac.plist`, `NSLocalNetworkUsageDescription` & `NSBonjourServices` sudah dikonfigurasi.
- Windows: butuh code signing certificate agar tidak kena SmartScreen.
- APK release: butuh keystore sendiri (belum ada di repo).

## Catatan teknis & batasan

- APK debug bisa di-install langsung; untuk Play Store perlu target SDK terbaru, deklarasi FGS & data safety, dan kebijakan lokal.
- Android 13+ memakai izin `READ_MEDIA_IMAGES/VIDEO/AUDIO`; Android ≤12 `READ_EXTERNAL_STORAGE`.
- AOA (raw USB accessory) **tidak dipakai**: di Windows butuh driver WinUSB/UsbDk dan benchmark publik menunjukkan AOA SuperSpeed (~70 MB/s) masih di bawah ADB forward multi-stream; ADB forward dipilih untuk kecepatan + stabilitas lintas OS.
- Full backup data aplikasi/chat WhatsApp tidak mungkin tanpa root — backup hanya media & file.
