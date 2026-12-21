import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import {
  DeviceInfoSchema,
  type DeleteResult,
  type DeviceInfo,
  type DiscoveredDevice,
  type FsEntriesResponse,
  type FsRootsResponse,
  type MediaQueryInput,
  type MediaQueryResult,
  type MediaSyncProgress,
  type PairedDevice,
  type PairInput,
  type PreviewResult,
  type TransportKind,
} from '@droidbridge/protocol';
import { ApiClient, isAuthError } from './api.js';
import type { AppDatabase, DeviceRecord } from './db.js';
import { downloadToFile } from './downloader.js';
import { ApiError, DroidBridgeError, errorMessage, isAbortError } from './errors.js';
import type { UsbReadyDevice, UsbTransportManager } from './usbManager.js';
import type { EventBus } from './events.js';
import { extensionForMime, isSafeCacheKey, resolveWithin, sanitizeSegment } from './pathUtils.js';
import type { SecretCodec } from './secrets.js';

export interface DeviceManagerOptions {
  db: AppDatabase;
  codec: SecretCodec;
  events: EventBus;
  cacheDir: string;
  usb?: UsbTransportManager | null;
  reconnectIntervalMs?: number;
}

function parseInfo(infoJson: string | null): DeviceInfo | null {
  if (!infoJson) return null;
  try {
    const parsed = DeviceInfoSchema.safeParse(JSON.parse(infoJson));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function shouldMarkOffline(err: unknown): boolean {
  if (isAuthError(err)) return true;
  if (err instanceof ApiError) return false;
  if (err instanceof DroidBridgeError) return err.code !== 'INVALID_RESPONSE';
  return true;
}

export class DeviceManager {
  private readonly db: AppDatabase;
  private readonly codec: SecretCodec;
  private readonly events: EventBus;
  private readonly cacheDir: string;
  private readonly usb: UsbTransportManager | null;
  private readonly reconnectIntervalMs: number;
  private readonly clients = new Map<string, ApiClient>();
  private readonly online = new Map<string, 'usb' | 'wifi' | null>();
  private readonly connecting = new Set<string>();
  private readonly usbReady = new Map<string, UsbReadyDevice>();
  /** HP yang tercatat, tapi sertifikat/tokennya tidak berlaku lagi: perlu dikonfirmasi ulang. */
  private readonly needsReconnect = new Set<string>();
  private timer: NodeJS.Timeout | null = null;
  private initialized = false;

  constructor(options: DeviceManagerOptions) {
    this.db = options.db;
    this.codec = options.codec;
    this.events = options.events;
    this.cacheDir = options.cacheDir;
    this.usb = options.usb ?? null;
    this.reconnectIntervalMs = options.reconnectIntervalMs ?? 15_000;
    mkdirSync(this.thumbDir, { recursive: true });
    mkdirSync(this.previewDir, { recursive: true });
  }

  get thumbDir(): string {
    return join(this.cacheDir, 'thumbs');
  }

  get previewDir(): string {
    return join(this.cacheDir, 'previews');
  }

  initialize(): void {
    if (this.initialized) return;
    this.initialized = true;
    this.db.markInterruptedJobs();

    if (this.usb) {
      this.usb.onStatus = (statuses) => this.events.emit('usbStatus', statuses);
      this.usb.onReadyDevices = (devices) => this.handleUsbReady(devices);
      this.usb.start();
    }
    void this.reconnectOffline();
    this.timer = setInterval(() => void this.reconnectOffline(), this.reconnectIntervalMs);
    this.timer.unref?.();
  }

  shutdown(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.usb?.stop();
    for (const client of this.clients.values()) client.close();
    this.clients.clear();
    this.usbReady.clear();
  }

  // -------------------------------------------------------------------------
  // Deteksi USB
  // -------------------------------------------------------------------------
  /** Dipanggil UsbTransportManager saat daftar perangkat USB siap berubah. */
  private handleUsbReady(devices: UsbReadyDevice[]): void {
    const previous = new Map(this.usbReady);
    this.usbReady.clear();
    for (const device of devices) this.usbReady.set(device.deviceId, device);

    const affected = new Set<string>([...previous.keys(), ...this.usbReady.keys()]);
    for (const deviceId of affected) {
      const before = previous.get(deviceId);
      const after = this.usbReady.get(deviceId);
      const changed =
        (before?.serial ?? null) !== (after?.serial ?? null) || (before?.port ?? null) !== (after?.port ?? null);
      if (!changed) continue;
      const record = this.db.getDevice(deviceId);
      if (!record) continue;
      const old = this.clients.get(deviceId);
      if (old) {
        old.close();
        this.clients.delete(deviceId);
      }
      // Transport berubah (USB masuk/keluar): coba hubungkan ulang lewat endpoint baru.
      this.online.set(deviceId, null);
      this.emitStatus(deviceId);
      void this.connect(deviceId).catch(() => undefined);
    }
    this.emitDiscovered();
  }

  /** HP yang terdeteksi lewat USB; yang `paired: false` ditawarkan ke user lewat dialog konfirmasi. */
  private mergedDiscovered(): DiscoveredDevice[] {
    const pairedIds = new Set(this.db.listDevices().map((d) => d.id));
    return [...this.usbReady.values()].map((dev) => ({
      id: dev.deviceId,
      name: dev.name,
      host: dev.host,
      port: dev.port,
      addresses: [],
      paired: pairedIds.has(dev.deviceId) && !this.needsReconnect.has(dev.deviceId),
      transport: 'usb' as const,
      serial: dev.serial,
    }));
  }

  private emitDiscovered(): void {
    this.events.emit('devicesDiscovered', this.mergedDiscovered());
  }

  getDiscovered(): DiscoveredDevice[] {
    return this.mergedDiscovered();
  }

  /** Transport yang saat ini tersedia untuk perangkat (USB diprioritaskan). */
  getActiveTransport(deviceId: string): TransportKind {
    return this.usbReady.has(deviceId) ? 'usb' : 'wifi';
  }

  // -------------------------------------------------------------------------
  // Device records & clients
  // -------------------------------------------------------------------------
  private toPairedDevice(record: DeviceRecord): PairedDevice {
    const onlineTransport = this.online.get(record.id) ?? null;
    const usb = this.usbReady.get(record.id);
    return {
      id: record.id,
      name: record.name,
      host: usb?.host ?? record.host,
      port: usb?.port ?? record.port,
      online: onlineTransport !== null,
      transport: onlineTransport,
      certFingerprint: record.certFingerprint,
      lastSeenAt: record.lastSeenAt,
      info: parseInfo(record.infoJson),
    };
  }

  listDevices(): PairedDevice[] {
    return this.db.listDevices().map((record) => this.toPairedDevice(record));
  }

  private emitStatus(deviceId: string): void {
    const record = this.db.getDevice(deviceId);
    if (!record) return;
    this.events.emit('deviceStatus', this.toPairedDevice(record));
  }

  private setOnline(deviceId: string): void {
    this.online.set(deviceId, this.usbReady.has(deviceId) ? 'usb' : 'wifi');
  }

  private handleFailure(deviceId: string, err: unknown): void {
    if (shouldMarkOffline(err)) this.markOffline(deviceId);
    // Sertifikat/izin HP berubah (mis. aplikasi di-install ulang): tawarkan "Sambungkan?" lagi.
    if (isAuthError(err) && this.usbReady.has(deviceId) && !this.needsReconnect.has(deviceId)) {
      this.needsReconnect.add(deviceId);
      this.emitDiscovered();
    }
  }

  private markOffline(deviceId: string): void {
    if (this.online.get(deviceId) === null || this.online.get(deviceId) === undefined) return;
    this.online.set(deviceId, null);
    this.emitStatus(deviceId);
  }

  private resolveEndpoint(deviceId: string, record: DeviceRecord): { host: string; port: number } {
    const usb = this.usbReady.get(deviceId);
    if (usb) return { host: usb.host, port: usb.port };
    return { host: record.host, port: record.port };
  }

  getClient(deviceId: string): ApiClient {
    const record = this.db.getDevice(deviceId);
    if (!record) throw new DroidBridgeError('Perangkat belum terhubung.', 'NOT_PAIRED');
    const endpoint = this.resolveEndpoint(deviceId, record);
    const cached = this.clients.get(deviceId);
    if (cached && cached.host === endpoint.host && cached.port === endpoint.port) return cached;
    if (cached) {
      cached.close();
      this.clients.delete(deviceId);
    }
    const token = this.codec.decrypt(record.tokenEnc);
    const client = new ApiClient({
      host: endpoint.host,
      port: endpoint.port,
      token,
      pin: { certPem: record.certPem, fingerprint: record.certFingerprint },
    });
    this.clients.set(deviceId, client);
    return client;
  }

  /** Coba hubungkan perangkat lalu kembalikan client yang siap dipakai. */
  async ensureOnlineClient(deviceId: string): Promise<ApiClient> {
    const client = this.getClient(deviceId);
    const record = this.db.getDevice(deviceId);
    if (!record) throw new DroidBridgeError('Perangkat belum terhubung.', 'NOT_PAIRED');
    // Port USB dapat berubah; getClient selalu membangun dari record terbaru.
    try {
      const info = await client.getInfo();
      this.applyInfo(deviceId, info);
      return client;
    } catch (err) {
      this.handleFailure(deviceId, err);
      throw err;
    }
  }

  private applyInfo(deviceId: string, info: DeviceInfo): void {
    const now = Date.now();
    this.db.updateDeviceInfo(deviceId, JSON.stringify(info), now);
    this.setOnline(deviceId);
    this.emitStatus(deviceId);
  }

  async connect(deviceId: string): Promise<DeviceInfo> {
    if (this.connecting.has(deviceId)) {
      const cached = parseInfo(this.db.getDevice(deviceId)?.infoJson ?? null);
      if (cached) return cached;
    }
    this.connecting.add(deviceId);
    try {
      const client = this.getClient(deviceId);
      const info = await client.getInfo();
      this.applyInfo(deviceId, info);
      return info;
    } catch (err) {
      this.handleFailure(deviceId, err);
      throw err;
    } finally {
      this.connecting.delete(deviceId);
    }
  }

  private async reconnectOffline(): Promise<void> {
    for (const record of this.db.listDevices()) {
      if (this.online.get(record.id)) continue;
      if (this.connecting.has(record.id)) continue;
      this.connecting.add(record.id);
      void (async () => {
        try {
          const client = this.getClient(record.id);
          const info = await client.getInfo();
          this.applyInfo(record.id, info);
        } catch (err) {
          this.handleFailure(record.id, err);
        } finally {
          this.connecting.delete(record.id);
        }
      })();
    }
  }

  async getInfo(deviceId: string, refresh = false): Promise<DeviceInfo> {
    if (!refresh) {
      const cached = parseInfo(this.db.getDevice(deviceId)?.infoJson ?? null);
      if (cached && this.online.get(deviceId)) return cached;
    }
    return this.connect(deviceId);
  }

  async pair(input: PairInput): Promise<PairedDevice> {
    const host = input.host.trim();
    const clientName = input.name.trim() || 'Desktop';
    if (!host) throw new DroidBridgeError('Perangkat USB tidak ditemukan.', 'INVALID_INPUT');
    if (!Number.isInteger(input.port) || input.port <= 0 || input.port > 65535) {
      throw new DroidBridgeError('Port perangkat tidak valid.', 'INVALID_INPUT');
    }

    const clientId = this.db.getOrCreateClientId();
    const result = await ApiClient.pair({
      host,
      port: input.port,
      // Hanya USB: HP menerima koneksi dari adb forward tanpa kode.
      code: '',
      clientId,
      clientName,
    });

    const id = result.device.deviceId;
    const old = this.clients.get(id);
    if (old) {
      old.close();
      this.clients.delete(id);
    }

    const now = Date.now();
    const existing = this.db.getDevice(id);
    const record: DeviceRecord = {
      id,
      name: result.device.deviceName || existing?.name || 'Perangkat Android',
      host,
      port: input.port,
      certPem: result.pin.certPem,
      certFingerprint: result.pin.fingerprint,
      tokenEnc: this.codec.encrypt(result.token),
      clientId,
      pairedAt: now,
      lastSeenAt: now,
      infoJson: JSON.stringify(result.device),
    };
    this.db.upsertDevice(record);
    this.needsReconnect.delete(id);
    this.setOnline(id);
    this.emitStatus(id);
    this.emitDiscovered();
    return this.toPairedDevice(record);
  }

  forgetDevice(deviceId: string): void {
    const client = this.clients.get(deviceId);
    if (client) {
      client.close();
      this.clients.delete(deviceId);
    }
    this.online.delete(deviceId);
    this.needsReconnect.delete(deviceId);
    this.db.forgetDevice(deviceId);

    // Hapus cache thumbnail & preview perangkat.
    for (const dir of [join(this.thumbDir, deviceId), join(this.previewDir, deviceId)]) {
      try {
        if (isSafeCacheKey(deviceId) && existsSync(dir)) rmSync(dir, { recursive: true, force: true });
      } catch {
        // abaikan
      }
    }
    this.emitDiscovered();
  }

  // -------------------------------------------------------------------------
  // Media & file APIs
  // -------------------------------------------------------------------------
  async syncMedia(deviceId: string): Promise<{ total: number }> {
    const emit = (progress: MediaSyncProgress) => this.events.emit('mediaSyncProgress', progress);
    emit({ deviceId, phase: 'start', loaded: 0 });
    try {
      const client = this.getClient(deviceId);
      // Tiap halaman langsung disimpan ke cache agar UI bisa menampilkan item secara bertahap.
      // Cap waktu dibuat unik (> cached_at sebelumnya) supaya item lama yang tidak ikut
      // tersinkron bisa dibersihkan di akhir.
      const stamp = Date.now();
      let loaded = 0;
      let cursor: string | undefined;
      let pages = 0;
      for (;;) {
        const page = await client.getMedia({ cursor, limit: 200 });
        this.db.upsertMediaBatch(deviceId, page.items, stamp);
        loaded += page.items.length;
        pages += 1;
        emit({ deviceId, phase: 'page', loaded });
        if (!page.nextCursor) break;
        // Pengaman: cursor yang tidak maju berarti HP mengulang halaman yang sama
        // (bug paginasi di aplikasi Android versi lama) — hentikan alih-alih berputar ribuan kali.
        if (page.nextCursor === cursor) {
          throw new DroidBridgeError(
            'Aplikasi DroidBridge di HP mengirim halaman media yang sama berulang. Perbarui aplikasi Android lalu coba lagi.',
            'MEDIA_CURSOR_STUCK',
          );
        }
        cursor = page.nextCursor;
        if (pages > 2000) throw new DroidBridgeError('Terlalu banyak halaman media.', 'TOO_MANY_PAGES');
      }
      this.db.pruneMediaBefore(deviceId, stamp);
      this.setOnline(deviceId);
      emit({ deviceId, phase: 'done', loaded });
      return { total: loaded };
    } catch (err) {
      this.handleFailure(deviceId, err);
      emit({ deviceId, phase: 'error', loaded: 0, message: errorMessage(err) });
      throw err;
    }
  }

  queryMedia(input: MediaQueryInput): MediaQueryResult {
    const limit = Math.min(500, Math.max(1, Math.floor(input.limit)));
    const offset = Math.max(0, Math.floor(input.offset));
    const { items, total } = this.db.queryMedia(input.deviceId, {
      kind: input.kind,
      query: input.query,
      offset,
      limit,
    });
    return { items, total, hasMore: offset + items.length < total };
  }

  async getFsRoots(deviceId: string): Promise<FsRootsResponse> {
    const client = await this.ensureOnlineClient(deviceId);
    return client.getFsRoots();
  }

  async getFsEntries(deviceId: string, rootId: string, parentId?: string): Promise<FsEntriesResponse> {
    const client = await this.ensureOnlineClient(deviceId);
    return client.getFsEntries(rootId, parentId);
  }

  /** Hapus cache lokal (database + file preview) untuk media yang sudah terhapus di HP. */
  private forgetCachedMedia(deviceId: string, ids: string[]): void {
    if (ids.length === 0) return;
    const deviceDir = resolveWithin(this.previewDir, deviceId);
    for (const id of ids) {
      const item = this.db.getMediaById(deviceId, id);
      if (!item || !isSafeCacheKey(id)) continue;
      const fileName = `${sanitizeSegment(id)}${extensionForMime(item.mimeType)}`;
      try {
        rmSync(resolveWithin(deviceDir, fileName), { force: true });
      } catch {
        // abaikan
      }
    }
    this.db.deleteMedia(deviceId, ids);
  }

  async deleteMedia(deviceId: string, mediaIds: string[]): Promise<DeleteResult> {
    if (mediaIds.length === 0) return { deleted: [], failed: [] };
    const client = await this.ensureOnlineClient(deviceId);
    try {
      const result = await client.deleteMedia(mediaIds);
      this.forgetCachedMedia(deviceId, result.deleted);
      return result;
    } catch (err) {
      this.handleFailure(deviceId, err);
      throw err;
    }
  }

  async deleteFsEntries(deviceId: string, rootId: string, docIds: string[]): Promise<DeleteResult> {
    if (docIds.length === 0) return { deleted: [], failed: [] };
    const client = await this.ensureOnlineClient(deviceId);
    try {
      const result = await client.deleteFsEntries(rootId, docIds);
      if (rootId.startsWith('media:')) {
        const mediaIds = result.deleted
          .filter((docId) => docId.startsWith('mf:'))
          .map((docId) => docId.slice(3));
        this.forgetCachedMedia(deviceId, mediaIds);
      }
      return result;
    } catch (err) {
      this.handleFailure(deviceId, err);
      throw err;
    }
  }

  async preparePreview(deviceId: string, mediaId: string): Promise<PreviewResult> {
    if (!isSafeCacheKey(deviceId) || !isSafeCacheKey(mediaId)) {
      throw new DroidBridgeError('ID media tidak valid.', 'INVALID_INPUT');
    }
    const item = this.db.getMediaById(deviceId, mediaId);
    if (!item) {
      throw new DroidBridgeError('Media belum ada di cache lokal. Sinkronkan galeri terlebih dahulu.', 'NOT_CACHED');
    }
    const deviceDir = resolveWithin(this.previewDir, deviceId);
    mkdirSync(deviceDir, { recursive: true });
    const ext = extensionForMime(item.mimeType);
    const fileName = `${sanitizeSegment(mediaId)}${ext}`;
    const destination = resolveWithin(deviceDir, fileName);

    if (!existsSync(destination)) {
      const client = this.getClient(deviceId);
      try {
        await downloadToFile({
          destination,
          expectedSize: item.sizeBytes,
          maxRetries: 2,
          openStream: (opts) =>
            client.openStream(`/media/${encodeURIComponent(mediaId)}/content`, {
              headers: opts.headers,
              signal: opts.signal,
              timeoutMs: 30_000,
            }),
        });
        this.setOnline(deviceId);
      } catch (err) {
        if (shouldMarkOffline(err) && !isAbortError(err)) this.markOffline(deviceId);
        rmSync(`${destination}.part`, { force: true });
        rmSync(`${destination}.part.meta.json`, { force: true });
        throw err;
      }
    }

    const url = `app-media://file/${encodeURIComponent(deviceId)}/${encodeURIComponent(fileName)}`;
    return { url, mimeType: item.mimeType, sizeBytes: item.sizeBytes };
  }
}
