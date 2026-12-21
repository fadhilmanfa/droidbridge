import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  MEDIA_BACKUP_PRESETS,
  type AppSettings,
  type BackupHistoryEntry,
  type FsRootKind,
  type MediaItem,
  type MediaKind,
  type TransferJobStatus,
  type TransferJobType,
} from '@droidbridge/protocol';

export interface DeviceRecord {
  id: string;
  name: string;
  host: string;
  port: number;
  certPem: string;
  certFingerprint: string;
  tokenEnc: string;
  clientId: string;
  pairedAt: number;
  lastSeenAt: number | null;
  infoJson: string | null;
}

export interface ManifestRow {
  deviceId: string;
  destination: string;
  sourceKey: string;
  relPath: string;
  sizeBytes: number;
  dateModified: number;
  etag: string | null;
  localPath: string;
  backedUpAt: number;
}

export interface JobRecord {
  id: string;
  type: TransferJobType;
  deviceId: string;
  label: string;
  payloadJson: string;
  status: TransferJobStatus;
  bytesDone: number;
  bytesTotal: number;
  filesTotal: number;
  filesDone: number;
  filesFailed: number;
  createdAt: number;
  updatedAt: number;
  finishedAt: number | null;
  error: string | null;
}

export interface JobPatch {
  status?: TransferJobStatus;
  bytesDone?: number;
  bytesTotal?: number;
  filesTotal?: number;
  filesDone?: number;
  filesFailed?: number;
  error?: string | null;
  payloadJson?: string;
  finishedAt?: number | null;
}

export interface NewJob {
  id: string;
  type: TransferJobType;
  deviceId: string;
  label: string;
  payloadJson: string;
  status?: TransferJobStatus;
  bytesTotal?: number;
  filesTotal?: number;
  createdAt?: number;
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  defaultBackupDestination: null,
  defaultBackupPresets: ['dcim', 'pictures', 'movies', 'download'],
  concurrency: 4,
};

function rowToDevice(row: Record<string, unknown>): DeviceRecord {
  return {
    id: String(row.id),
    name: String(row.name),
    host: String(row.host),
    port: Number(row.port),
    certPem: String(row.cert_pem),
    certFingerprint: String(row.cert_fingerprint),
    tokenEnc: String(row.token_enc),
    clientId: String(row.client_id),
    pairedAt: Number(row.paired_at),
    lastSeenAt: row.last_seen_at === null || row.last_seen_at === undefined ? null : Number(row.last_seen_at),
    infoJson: row.info_json === null || row.info_json === undefined ? null : String(row.info_json),
  };
}

function rowToMedia(row: Record<string, unknown>): MediaItem {
  const nullableNumber = (value: unknown): number | null =>
    value === null || value === undefined ? null : Number(value);
  return {
    id: String(row.id),
    kind: String(row.kind) as MediaKind,
    displayName: String(row.display_name),
    relativePath: String(row.relative_path),
    bucketName: String(row.bucket_name),
    mimeType: String(row.mime_type),
    sizeBytes: Number(row.size_bytes),
    dateModified: Number(row.date_modified),
    dateTaken: nullableNumber(row.date_taken),
    width: nullableNumber(row.width),
    height: nullableNumber(row.height),
    durationMs: nullableNumber(row.duration_ms),
  };
}

function rowToManifest(row: Record<string, unknown>): ManifestRow {
  return {
    deviceId: String(row.device_id),
    destination: String(row.destination),
    sourceKey: String(row.source_key),
    relPath: String(row.rel_path),
    sizeBytes: Number(row.size_bytes),
    dateModified: Number(row.date_modified),
    etag: row.etag === null || row.etag === undefined ? null : String(row.etag),
    localPath: String(row.local_path),
    backedUpAt: Number(row.backed_up_at),
  };
}

function rowToJob(row: Record<string, unknown>): JobRecord {
  return {
    id: String(row.id),
    type: String(row.type) as TransferJobType,
    deviceId: String(row.device_id),
    label: String(row.label),
    payloadJson: String(row.payload_json),
    status: String(row.status) as TransferJobStatus,
    bytesDone: Number(row.bytes_done),
    bytesTotal: Number(row.bytes_total),
    filesTotal: Number(row.files_total),
    filesDone: Number(row.files_done),
    filesFailed: Number(row.files_failed),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    finishedAt: row.finished_at === null || row.finished_at === undefined ? null : Number(row.finished_at),
    error: row.error === null || row.error === undefined ? null : String(row.error),
  };
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

export class AppDatabase {
  private readonly db: DatabaseSync;

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      mkdirSync(dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA foreign_keys = ON;');
    if (dbPath !== ':memory:') {
      this.db.exec('PRAGMA journal_mode = WAL;');
    }
    this.migrate();
  }

  close(): void {
    this.db.close();
  }

  private migrate(): void {
    const versionRow = this.db.prepare('PRAGMA user_version').get() as { user_version?: number } | undefined;
    const version = Number(versionRow?.user_version ?? 0);
    if (version >= 1) return;

    this.db.exec(`
      BEGIN;
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS devices (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        host TEXT NOT NULL,
        port INTEGER NOT NULL,
        cert_pem TEXT NOT NULL,
        cert_fingerprint TEXT NOT NULL,
        token_enc TEXT NOT NULL,
        client_id TEXT NOT NULL,
        paired_at INTEGER NOT NULL,
        last_seen_at INTEGER,
        info_json TEXT
      );

      CREATE TABLE IF NOT EXISTS media_items (
        device_id TEXT NOT NULL,
        id TEXT NOT NULL,
        kind TEXT NOT NULL,
        display_name TEXT NOT NULL,
        relative_path TEXT NOT NULL,
        bucket_name TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        date_modified INTEGER NOT NULL,
        date_taken INTEGER,
        width INTEGER,
        height INTEGER,
        duration_ms INTEGER,
        cached_at INTEGER NOT NULL,
        PRIMARY KEY (device_id, id)
      );
      CREATE INDEX IF NOT EXISTS idx_media_device_date
        ON media_items(device_id, date_modified DESC, id DESC);
      CREATE INDEX IF NOT EXISTS idx_media_device_kind_date
        ON media_items(device_id, kind, date_modified DESC, id DESC);
      CREATE INDEX IF NOT EXISTS idx_media_device_sort_date
        ON media_items(device_id, COALESCE(date_taken, date_modified) DESC, id DESC);

      CREATE TABLE IF NOT EXISTS backup_manifests (
        device_id TEXT NOT NULL,
        destination TEXT NOT NULL,
        source_key TEXT NOT NULL,
        rel_path TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        date_modified INTEGER NOT NULL,
        etag TEXT,
        local_path TEXT NOT NULL,
        backed_up_at INTEGER NOT NULL,
        PRIMARY KEY (device_id, destination, source_key)
      );

      CREATE TABLE IF NOT EXISTS jobs (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL,
        device_id TEXT NOT NULL,
        label TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        status TEXT NOT NULL,
        bytes_done INTEGER NOT NULL DEFAULT 0,
        bytes_total INTEGER NOT NULL DEFAULT 0,
        files_total INTEGER NOT NULL DEFAULT 0,
        files_done INTEGER NOT NULL DEFAULT 0,
        files_failed INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        finished_at INTEGER,
        error TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_jobs_type_created ON jobs(type, created_at DESC);

      PRAGMA user_version = 1;
      COMMIT;
    `);
  }

  private tx<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE;');
    try {
      const result = fn();
      this.db.exec('COMMIT;');
      return result;
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }
  }

  // -------------------------------------------------------------------------
  // Settings
  // -------------------------------------------------------------------------
  getSetting(key: string): string | null {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
      | { value?: string }
      | undefined;
    return row?.value ?? null;
  }

  setSetting(key: string, value: string): void {
    this.db
      .prepare('INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, value);
  }

  getAppSettings(): AppSettings {
    const raw = this.getSetting('app_settings');
    if (!raw) return { ...DEFAULT_APP_SETTINGS, defaultBackupPresets: [...DEFAULT_APP_SETTINGS.defaultBackupPresets] };
    try {
      const parsed = JSON.parse(raw) as Partial<AppSettings>;
      const validPresets = new Set(MEDIA_BACKUP_PRESETS.map((p) => p.id));
      const presets = Array.isArray(parsed.defaultBackupPresets)
        ? parsed.defaultBackupPresets.filter((p): p is string => typeof p === 'string' && validPresets.has(p))
        : [...DEFAULT_APP_SETTINGS.defaultBackupPresets];
      const concurrencyRaw = Number(parsed.concurrency);
      const concurrency = Number.isFinite(concurrencyRaw)
        ? Math.min(8, Math.max(1, Math.round(concurrencyRaw)))
        : DEFAULT_APP_SETTINGS.concurrency;
      return {
        defaultBackupDestination:
          typeof parsed.defaultBackupDestination === 'string' && parsed.defaultBackupDestination.length > 0
            ? parsed.defaultBackupDestination
            : null,
        defaultBackupPresets: presets,
        concurrency,
      };
    } catch {
      return { ...DEFAULT_APP_SETTINGS, defaultBackupPresets: [...DEFAULT_APP_SETTINGS.defaultBackupPresets] };
    }
  }

  updateAppSettings(patch: Partial<AppSettings>): AppSettings {
    const current = this.getAppSettings();
    const validPresets = new Set(MEDIA_BACKUP_PRESETS.map((p) => p.id));
    const next: AppSettings = {
      defaultBackupDestination:
        patch.defaultBackupDestination === undefined
          ? current.defaultBackupDestination
          : patch.defaultBackupDestination,
      defaultBackupPresets:
        patch.defaultBackupPresets === undefined
          ? current.defaultBackupPresets
          : patch.defaultBackupPresets.filter((p) => validPresets.has(p)),
      concurrency:
        patch.concurrency === undefined
          ? current.concurrency
          : Math.min(8, Math.max(1, Math.round(patch.concurrency))),
    };
    this.setSetting('app_settings', JSON.stringify(next));
    return next;
  }

  getOrCreateClientId(): string {
    const existing = this.getSetting('client_id');
    if (existing) return existing;
    const id = crypto.randomUUID();
    this.setSetting('client_id', id);
    return id;
  }

  // -------------------------------------------------------------------------
  // Devices
  // -------------------------------------------------------------------------
  upsertDevice(record: DeviceRecord): void {
    this.db
      .prepare(
        `INSERT INTO devices (id, name, host, port, cert_pem, cert_fingerprint, token_enc, client_id, paired_at, last_seen_at, info_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           host = excluded.host,
           port = excluded.port,
           cert_pem = excluded.cert_pem,
           cert_fingerprint = excluded.cert_fingerprint,
           token_enc = excluded.token_enc,
           client_id = excluded.client_id,
           paired_at = excluded.paired_at,
           last_seen_at = excluded.last_seen_at,
           info_json = excluded.info_json`,
      )
      .run(
        record.id,
        record.name,
        record.host,
        record.port,
        record.certPem,
        record.certFingerprint,
        record.tokenEnc,
        record.clientId,
        record.pairedAt,
        record.lastSeenAt,
        record.infoJson,
      );
  }

  getDevice(id: string): DeviceRecord | null {
    const row = this.db.prepare('SELECT * FROM devices WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? rowToDevice(row) : null;
  }

  listDevices(): DeviceRecord[] {
    const rows = this.db.prepare('SELECT * FROM devices ORDER BY paired_at ASC').all() as Record<string, unknown>[];
    return rows.map(rowToDevice);
  }

  updateDeviceInfo(id: string, infoJson: string, lastSeenAt: number): void {
    this.db
      .prepare('UPDATE devices SET info_json = ?, last_seen_at = ? WHERE id = ?')
      .run(infoJson, lastSeenAt, id);
  }

  updateDeviceEndpoint(id: string, host: string, port: number): void {
    this.db.prepare('UPDATE devices SET host = ?, port = ? WHERE id = ?').run(host, port, id);
  }

  forgetDevice(id: string): void {
    this.tx(() => {
      this.db.prepare('DELETE FROM backup_manifests WHERE device_id = ?').run(id);
      this.db.prepare('DELETE FROM media_items WHERE device_id = ?').run(id);
      this.db.prepare('DELETE FROM jobs WHERE device_id = ?').run(id);
      this.db.prepare('DELETE FROM devices WHERE id = ?').run(id);
    });
  }

  // -------------------------------------------------------------------------
  // Media cache
  // -------------------------------------------------------------------------
  replaceMedia(deviceId: string, items: MediaItem[]): void {
    const now = Date.now();
    const insert = this.db.prepare(
      `INSERT INTO media_items
        (device_id, id, kind, display_name, relative_path, bucket_name, mime_type, size_bytes,
         date_modified, date_taken, width, height, duration_ms, cached_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    this.tx(() => {
      this.db.prepare('DELETE FROM media_items WHERE device_id = ?').run(deviceId);
      for (const item of items) {
        insert.run(
          deviceId,
          item.id,
          item.kind,
          item.displayName,
          item.relativePath,
          item.bucketName,
          item.mimeType,
          item.sizeBytes,
          item.dateModified,
          item.dateTaken,
          item.width,
          item.height,
          item.durationMs,
          now,
        );
      }
    });
  }

  /**
   * Simpan satu halaman hasil sinkronisasi (insert/update) dengan penanda `stamp`,
   * supaya item langsung bisa ditampilkan sebelum sinkronisasi selesai.
   */
  upsertMediaBatch(deviceId: string, items: MediaItem[], stamp: number): void {
    const upsert = this.db.prepare(
      `INSERT OR REPLACE INTO media_items
        (device_id, id, kind, display_name, relative_path, bucket_name, mime_type, size_bytes,
         date_modified, date_taken, width, height, duration_ms, cached_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    this.tx(() => {
      for (const item of items) {
        upsert.run(
          deviceId,
          item.id,
          item.kind,
          item.displayName,
          item.relativePath,
          item.bucketName,
          item.mimeType,
          item.sizeBytes,
          item.dateModified,
          item.dateTaken,
          item.width,
          item.height,
          item.durationMs,
          stamp,
        );
      }
    });
  }

  /** Hapus item yang tidak ikut tersinkron pada putaran `stamp` (sudah dihapus di HP). */
  pruneMediaBefore(deviceId: string, stamp: number): void {
    this.db.prepare('DELETE FROM media_items WHERE device_id = ? AND cached_at < ?').run(deviceId, stamp);
  }

  queryMedia(
    deviceId: string,
    options: { kind?: MediaKind | 'all'; query?: string; offset: number; limit: number },
  ): { items: MediaItem[]; total: number } {
    const where: string[] = ['device_id = ?'];
    const params: (string | number)[] = [deviceId];
    if (options.kind && options.kind !== 'all') {
      where.push('kind = ?');
      params.push(options.kind);
    } else {
      // Galeri desktop menampilkan foto & video; audio tetap tersedia lewat endpoint /media untuk backup.
      where.push("kind IN ('image', 'video')");
    }
    const search = options.query?.trim();
    if (search) {
      const like = `%${escapeLike(search)}%`;
      where.push("(display_name LIKE ? ESCAPE '\\' OR relative_path LIKE ? ESCAPE '\\')");
      params.push(like, like);
    }
    const whereSql = where.join(' AND ');
    const totalRow = this.db
      .prepare(`SELECT COUNT(*) AS total FROM media_items WHERE ${whereSql}`)
      .get(...params) as { total?: number } | undefined;
    const total = Number(totalRow?.total ?? 0);
    const limit = Math.min(500, Math.max(1, Math.round(options.limit)));
    const offset = Math.max(0, Math.round(options.offset));
    const rows = this.db
      .prepare(
        `SELECT * FROM media_items WHERE ${whereSql}
         ORDER BY COALESCE(date_taken, date_modified) DESC, id DESC LIMIT ? OFFSET ?`,
      )
      .all(...params, limit, offset) as Record<string, unknown>[];
    return { items: rows.map(rowToMedia), total };
  }

  getMediaById(deviceId: string, id: string): MediaItem | null {
    const row = this.db
      .prepare('SELECT * FROM media_items WHERE device_id = ? AND id = ?')
      .get(deviceId, id) as Record<string, unknown> | undefined;
    return row ? rowToMedia(row) : null;
  }

  getMediaByIds(deviceId: string, ids: string[]): MediaItem[] {
    if (ids.length === 0) return [];
    const placeholders = ids.map(() => '?').join(',');
    const rows = this.db
      .prepare(`SELECT * FROM media_items WHERE device_id = ? AND id IN (${placeholders})`)
      .all(deviceId, ...ids) as Record<string, unknown>[];
    return rows.map(rowToMedia);
  }

  /** Buang item media dari cache lokal setelah dihapus di HP. */
  deleteMedia(deviceId: string, ids: string[]): void {
    if (ids.length === 0) return;
    const chunkSize = 500;
    this.tx(() => {
      for (let i = 0; i < ids.length; i += chunkSize) {
        const chunk = ids.slice(i, i + chunkSize);
        const placeholders = chunk.map(() => '?').join(',');
        this.db
          .prepare(`DELETE FROM media_items WHERE device_id = ? AND id IN (${placeholders})`)
          .run(deviceId, ...chunk);
      }
    });
  }

  // -------------------------------------------------------------------------
  // Backup manifest
  // -------------------------------------------------------------------------
  getManifestMap(deviceId: string, destination: string): Map<string, ManifestRow> {
    const rows = this.db
      .prepare('SELECT * FROM backup_manifests WHERE device_id = ? AND destination = ?')
      .all(deviceId, destination) as Record<string, unknown>[];
    const map = new Map<string, ManifestRow>();
    for (const row of rows) {
      const entry = rowToManifest(row);
      map.set(entry.sourceKey, entry);
    }
    return map;
  }

  getManifestEntries(deviceId: string, destination: string): ManifestRow[] {
    const rows = this.db
      .prepare('SELECT * FROM backup_manifests WHERE device_id = ? AND destination = ?')
      .all(deviceId, destination) as Record<string, unknown>[];
    return rows.map(rowToManifest);
  }

  upsertManifest(entry: ManifestRow): void {
    this.db
      .prepare(
        `INSERT INTO backup_manifests
          (device_id, destination, source_key, rel_path, size_bytes, date_modified, etag, local_path, backed_up_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(device_id, destination, source_key) DO UPDATE SET
           rel_path = excluded.rel_path,
           size_bytes = excluded.size_bytes,
           date_modified = excluded.date_modified,
           etag = excluded.etag,
           local_path = excluded.local_path,
           backed_up_at = excluded.backed_up_at`,
      )
      .run(
        entry.deviceId,
        entry.destination,
        entry.sourceKey,
        entry.relPath,
        entry.sizeBytes,
        entry.dateModified,
        entry.etag,
        entry.localPath,
        entry.backedUpAt,
      );
  }

  // -------------------------------------------------------------------------
  // Jobs
  // -------------------------------------------------------------------------
  insertJob(job: NewJob): JobRecord {
    const now = job.createdAt ?? Date.now();
    const record: JobRecord = {
      id: job.id,
      type: job.type,
      deviceId: job.deviceId,
      label: job.label,
      payloadJson: job.payloadJson,
      status: job.status ?? 'queued',
      bytesDone: 0,
      bytesTotal: job.bytesTotal ?? 0,
      filesTotal: job.filesTotal ?? 0,
      filesDone: 0,
      filesFailed: 0,
      createdAt: now,
      updatedAt: now,
      finishedAt: null,
      error: null,
    };
    this.db
      .prepare(
        `INSERT INTO jobs
          (id, type, device_id, label, payload_json, status, bytes_done, bytes_total, files_total, files_done, files_failed, created_at, updated_at, finished_at, error)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.id,
        record.type,
        record.deviceId,
        record.label,
        record.payloadJson,
        record.status,
        record.bytesDone,
        record.bytesTotal,
        record.filesTotal,
        record.filesDone,
        record.filesFailed,
        record.createdAt,
        record.updatedAt,
        record.finishedAt,
        record.error,
      );
    return record;
  }

  getJob(id: string): JobRecord | null {
    const row = this.db.prepare('SELECT * FROM jobs WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? rowToJob(row) : null;
  }

  updateJob(id: string, patch: JobPatch): void {
    const current = this.getJob(id);
    if (!current) return;
    const next: JobRecord = {
      ...current,
      status: patch.status ?? current.status,
      bytesDone: patch.bytesDone ?? current.bytesDone,
      bytesTotal: patch.bytesTotal ?? current.bytesTotal,
      filesTotal: patch.filesTotal ?? current.filesTotal,
      filesDone: patch.filesDone ?? current.filesDone,
      filesFailed: patch.filesFailed ?? current.filesFailed,
      error: patch.error === undefined ? current.error : patch.error,
      payloadJson: patch.payloadJson ?? current.payloadJson,
      finishedAt: patch.finishedAt === undefined ? current.finishedAt : patch.finishedAt,
      updatedAt: Date.now(),
    };
    this.db
      .prepare(
        `UPDATE jobs SET status = ?, bytes_done = ?, bytes_total = ?, files_total = ?, files_done = ?,
           files_failed = ?, error = ?, payload_json = ?, updated_at = ?, finished_at = ? WHERE id = ?`,
      )
      .run(
        next.status,
        next.bytesDone,
        next.bytesTotal,
        next.filesTotal,
        next.filesDone,
        next.filesFailed,
        next.error,
        next.payloadJson,
        next.updatedAt,
        next.finishedAt,
        id,
      );
  }

  markInterruptedJobs(): number {
    const now = Date.now();
    const result = this.db
      .prepare(
        `UPDATE jobs SET status = 'interrupted', error = COALESCE(error, 'Aplikasi ditutup sebelum transfer selesai'),
           updated_at = ?, finished_at = ? WHERE status IN ('queued', 'running')`,
      )
      .run(now, now);
    return Number(result.changes ?? 0);
  }

  listBackupHistory(deviceId?: string, limit = 100): BackupHistoryEntry[] {
    const rows = deviceId
      ? (this.db
          .prepare("SELECT * FROM jobs WHERE type = 'backup' AND device_id = ? ORDER BY created_at DESC LIMIT ?")
          .all(deviceId, limit) as Record<string, unknown>[])
      : (this.db
          .prepare("SELECT * FROM jobs WHERE type = 'backup' ORDER BY created_at DESC LIMIT ?")
          .all(limit) as Record<string, unknown>[]);
    return rows.map((row) => {
      const job = rowToJob(row);
      let payload: {
        destination?: string;
        presets?: string[];
        includeSafRootIds?: string[];
        skippedCount?: number;
      } = {};
      try {
        payload = JSON.parse(job.payloadJson) as typeof payload;
      } catch {
        payload = {};
      }
      return {
        id: job.id,
        deviceId: job.deviceId,
        destination: payload.destination ?? '',
        presets: Array.isArray(payload.presets) ? payload.presets : [],
        includeSafRootIds: Array.isArray(payload.includeSafRootIds) ? payload.includeSafRootIds : [],
        status: job.status,
        startedAt: job.createdAt,
        finishedAt: job.finishedAt,
        filesTotal: job.filesTotal,
        filesDone: job.filesDone,
        filesFailed: job.filesFailed,
        bytesTotal: job.bytesTotal,
        bytesDone: job.bytesDone,
        error: job.error,
        skippedCount: Number(payload.skippedCount ?? 0),
      };
    });
  }
}

export type { FsRootKind };
