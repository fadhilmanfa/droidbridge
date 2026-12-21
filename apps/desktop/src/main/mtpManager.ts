import { execFile, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import type {
  DeleteFailure,
  DeleteResult,
  MtpBackupInput,
  MtpDevice,
  MtpDeviceInfo,
  MtpEntry,
  MtpImportInput,
  MtpMediaItem,
  PreviewResult,
  TransferJobType,
  TransferProgress,
} from '@droidbridge/protocol';
import { assignBackupDestinations, buildBackupDiff, presetPrefixes, type BackupSourceItem } from './backupPlan.js';
import type { AppDatabase } from './db.js';
import { DroidBridgeError, errorMessage } from './errors.js';
import type { EventBus } from './events.js';
import { mimeFromFileName, sanitizeSegment, uniqueDestinationPath } from './pathUtils.js';

/**
 * Mode dasar lewat MTP ("Transfer file"), untuk HP yang belum mengaktifkan USB debugging.
 * Semua akses ke HP lewat mtp-helper.exe (Shell Windows / WPD), jadi khusus Windows.
 */

interface RawEntry {
  id: string;
  name: string;
  isFolder: boolean;
  size: number;
  modified: number;
  created: number;
}

interface CopyTask {
  entry: MtpEntry;
  directory: string;
}

interface ActiveJob {
  child: ReturnType<typeof spawn> | null;
  cancelled: boolean;
  /** Diisi untuk job backup: HP yang sedang di-backup (satu backup per HP). */
  backupDeviceId?: string;
}

interface RawInfo {
  name?: unknown;
  manufacturer?: unknown;
  model?: unknown;
  serial?: unknown;
  firmware?: unknown;
  protocol?: unknown;
  batteryLevel?: unknown;
  powerSource?: unknown;
  storages?: { name?: unknown; fileSystem?: unknown; capacity?: unknown; free?: unknown }[];
}

function newProgress(jobId: string, type: TransferJobType, deviceId: string, label: string): TransferProgress {
  return {
    jobId,
    type,
    deviceId,
    label,
    status: 'queued',
    bytesDone: 0,
    bytesTotal: 0,
    filesTotal: 0,
    filesDone: 0,
    filesFailed: 0,
    currentFile: null,
    speedBps: 0,
    etaSeconds: null,
    error: null,
  };
}

interface ThumbRequest {
  token: string;
  id: string;
  size: number;
  file: string;
  resolve: (ok: boolean) => void;
  reject: (err: Error) => void;
}

const THUMB_SIZE = 256;
const POLL_MS = 3_000;
const EMIT_INTERVAL_MS = 150;
/** Hasil pemindaian galeri dikirim ke renderer paling sering tiap selang ini. */
const SCAN_EMIT_MS = 300;

async function readThumb(file: string): Promise<string> {
  return `data:image/jpeg;base64,${(await readFile(file)).toString('base64')}`;
}

export function mtpHelperCandidates(options: { resourcesPath: string; appRoot: string }): string[] {
  return [
    join(options.resourcesPath, 'mtp-helper', 'mtp-helper.exe'),
    join(options.appRoot, 'resources', 'mtp-helper', 'mtp-helper.exe'),
  ];
}

export class MtpManager {
  private readonly helper: string | null;
  private readonly events: EventBus;
  private timer: NodeJS.Timeout | null = null;
  private polling = false;
  private devices: MtpDevice[] = [];
  private readonly jobs = new Map<string, ActiveJob>();
  private readonly scans = new Map<string, ActiveJob>();
  private readonly thumbDir: string;
  private readonly previewDir: string;
  private readonly db: AppDatabase | null;
  private thumbWorker: ReturnType<typeof spawn> | null = null;
  private readonly thumbQueue: ThumbRequest[] = [];
  private thumbInFlight: ThumbRequest | null = null;
  private readonly thumbWaiting = new Map<string, Promise<string | null>>();

  constructor(options: {
    helperCandidates: string[];
    events: EventBus;
    thumbDir: string;
    previewDir: string;
    /** Untuk backup: riwayat (tabel jobs) dan manifest file yang sudah di-backup. */
    db?: AppDatabase;
  }) {
    this.helper =
      process.platform === 'win32' ? (options.helperCandidates.find((p) => existsSync(p)) ?? null) : null;
    this.events = options.events;
    this.thumbDir = options.thumbDir;
    this.previewDir = options.previewDir;
    this.db = options.db ?? null;
  }

  get supported(): boolean {
    return this.helper !== null;
  }

  start(): void {
    if (!this.helper || this.timer) return;
    void this.poll();
    this.timer = setInterval(() => void this.poll(), POLL_MS);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.cancelThumbnails();
    this.thumbWorker?.kill();
    for (const job of [...this.jobs.values(), ...this.scans.values()]) {
      job.cancelled = true;
      job.child?.kill();
    }
  }

  getDevices(): MtpDevice[] {
    return this.devices;
  }

  async list(id: string): Promise<MtpEntry[]> {
    const raw = (await this.run(['list', id])) as RawEntry[];
    return raw
      .filter((e) => e && typeof e.id === 'string')
      .map((e) => ({
        id: e.id,
        name: e.name,
        isFolder: e.isFolder,
        size: e.size >= 0 ? e.size : null,
        modified: e.modified >= 0 ? e.modified : null,
        created: e.created >= 0 ? e.created : null,
      }));
  }

  async startImport(input: MtpImportInput): Promise<{ jobId: string }> {
    if (!this.helper) throw new DroidBridgeError('Mode MTP hanya tersedia di Windows.', 'MTP_UNSUPPORTED');
    if (input.items.length === 0) throw new DroidBridgeError('Pilih minimal satu file.', 'INVALID_INPUT');
    mkdirSync(input.destination, { recursive: true });

    const jobId = randomUUID();
    const job: ActiveJob = { child: null, cancelled: false };
    this.jobs.set(jobId, job);
    const state = newProgress(jobId, 'import', input.deviceId, `Impor ${input.items.length} item ke PC (MTP)`);
    this.events.emit('transferProgress', { ...state });
    void this.runImport(input, job, state).finally(() => this.jobs.delete(jobId));
    return { jobId };
  }

  cancel(jobId: string): void {
    const job = this.jobs.get(jobId);
    if (!job) return;
    job.cancelled = true;
    job.child?.kill();
  }

  /** Hapus file/folder di HP lewat mtp-helper (`delete-batch`). Hasil dilaporkan per item. */
  async deleteItems(ids: string[]): Promise<DeleteResult> {
    const helper = this.requireHelper();
    if (ids.length === 0) return { deleted: [], failed: [] };

    const result = await new Promise<DeleteResult>((resolve, reject) => {
      const child = spawn(helper, ['delete-batch'], { windowsHide: true });
      const deleted: string[] = [];
      const failed: DeleteFailure[] = [];
      const handled = new Set<number>();
      let fatal: string | null = null;
      const lines = createInterface({ input: child.stdout! });
      lines.on('line', (line) => {
        try {
          const msg = JSON.parse(line) as { type?: string; index?: number; message?: string };
          if (msg.type === 'error') {
            fatal = msg.message ?? 'Gagal menghapus item.';
            return;
          }
          if (msg.type !== 'done' && msg.type !== 'fileError') return;
          const index = msg.index ?? -1;
          const id = index >= 0 ? ids[index] : undefined;
          if (!id) return;
          handled.add(index);
          if (msg.type === 'done') deleted.push(id);
          else failed.push({ id, message: msg.message ?? 'Gagal menghapus item.' });
        } catch {
          // baris non-JSON diabaikan
        }
      });
      child.on('error', reject);
      child.on('close', (code) => {
        if (fatal) {
          reject(new DroidBridgeError(fatal, 'MTP_DELETE_FAILED'));
          return;
        }
        if (code !== 0) {
          reject(new DroidBridgeError(`mtp-helper keluar dengan kode ${code}.`, 'MTP_DELETE_FAILED'));
          return;
        }
        for (let index = 0; index < ids.length; index += 1) {
          if (!handled.has(index)) failed.push({ id: ids[index]!, message: 'Tidak ada respons dari mtp-helper.' });
        }
        resolve({ deleted, failed });
      });
      child.stdin?.on('error', () => {
        // proses sudah berhenti; ditangani di 'close'
      });
      child.stdin?.end(ids.join('\n') + '\n', 'utf8');
    });

    // Buang cache preview milik item yang sudah terhapus.
    if (existsSync(this.previewDir)) {
      for (const id of result.deleted) {
        const hash = createHash('sha1').update(id).digest('hex');
        try {
          for (const name of readdirSync(this.previewDir)) {
            if (name.startsWith(hash)) await rm(join(this.previewDir, name), { force: true });
          }
        } catch {
          // abaikan; cache boleh tertinggal
        }
      }
    }
    return result;
  }

  /**
   * Pindai foto & video HP (DCIM, Pictures, Movies) dalam satu proses mtp-helper (`media`).
   * Hasil dikirim bertahap lewat event `mtpMediaScan` agar galeri terisi sambil pemindaian berjalan.
   */
  scanMedia(scanId: string, deviceId: string): Promise<{ total: number; storages: number }> {
    this.cancelScan(scanId);
    const job: ActiveJob = { child: null, cancelled: false };
    this.scans.set(scanId, job);

    let pending: MtpMediaItem[] = [];
    let storages: number | null = null;
    let folder: string | null = null;
    let total = 0;
    let lastEmit = 0;
    const flush = (force = false) => {
      const now = Date.now();
      if (!force && now - lastEmit < SCAN_EMIT_MS) return;
      lastEmit = now;
      if (job.cancelled) return;
      this.events.emit('mtpMediaScan', { scanId, items: pending, storages, folder });
      pending = [];
    };

    return this.runMediaHelper(['media', deviceId], job, {
      storages: (names) => {
        storages = names.length;
        flush(true);
      },
      folder: (path) => {
        folder = path;
        flush();
      },
      item: (item) => {
        pending.push(item);
        total += 1;
        flush();
      },
    })
      .then((result) => ({ total, storages: result.storages.length }))
      .finally(() => {
        if (this.scans.get(scanId) === job) this.scans.delete(scanId);
        folder = null;
        flush(true);
      });
  }

  cancelScan(scanId: string): void {
    const job = this.scans.get(scanId);
    if (!job) return;
    job.cancelled = true;
    job.child?.kill();
    this.scans.delete(scanId);
  }

  /** Info HP lewat properti WPD (nama, produsen, model, baterai, penyimpanan). */
  async info(deviceId: string): Promise<MtpDeviceInfo> {
    const raw = (await this.run(['info', deviceId])) as RawInfo;
    const num = (value: unknown) => (typeof value === 'number' && value >= 0 ? value : null);
    const str = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : null);
    const power = num(raw.powerSource);
    return {
      name: str(raw.name) ?? 'HP Android',
      manufacturer: str(raw.manufacturer),
      model: str(raw.model),
      serial: str(raw.serial),
      firmware: str(raw.firmware),
      protocol: str(raw.protocol),
      batteryLevel: num(raw.batteryLevel) !== null ? Math.min(100, num(raw.batteryLevel)!) : null,
      powerSource: power === 0 ? 'battery' : power === 1 ? 'external' : null,
      storages: (Array.isArray(raw.storages) ? raw.storages : []).map((s) => ({
        name: str(s.name) ?? 'Penyimpanan',
        fileSystem: str(s.fileSystem),
        capacityBytes: num(s.capacity),
        freeBytes: num(s.free),
      })),
    };
  }

  /**
   * Backup bertahap lewat MTP: seperti backup mode cepat (preset folder, manifest, riwayat di tabel jobs),
   * hanya file baru/berubah yang disalin ke <tujuan>/<nama HP>/Media/...
   */
  async startBackup(input: MtpBackupInput): Promise<{ jobId: string }> {
    this.requireHelper();
    if (!this.db) throw new DroidBridgeError('Database belum siap.', 'NOT_READY');
    const destination = input.destination.trim();
    const presets = [...new Set(input.presets)];
    if (!destination) throw new DroidBridgeError('Folder tujuan backup belum dipilih.', 'INVALID_INPUT');
    if (presets.length === 0) throw new DroidBridgeError('Pilih minimal satu kategori untuk di-backup.', 'INVALID_INPUT');
    const running = [...this.jobs.values()].some((j) => j.backupDeviceId === input.deviceId);
    if (running) throw new DroidBridgeError('Backup untuk HP ini masih berjalan.', 'BUSY');
    mkdirSync(destination, { recursive: true });

    const jobId = randomUUID();
    const label = 'Backup media (mode lambat)';
    const payload = (skippedCount: number) =>
      JSON.stringify({ destination, presets, includeSafRootIds: [], skippedCount, mode: 'mtp' });
    this.db.insertJob({ id: jobId, type: 'backup', deviceId: input.deviceId, label, payloadJson: payload(0), status: 'queued' });
    const job: ActiveJob = { child: null, cancelled: false, backupDeviceId: input.deviceId };
    this.jobs.set(jobId, job);
    const state = newProgress(jobId, 'backup', input.deviceId, label);
    this.events.emit('transferProgress', { ...state });
    void this.runBackup({ ...input, destination, presets }, job, state, payload).finally(() => this.jobs.delete(jobId));
    return { jobId };
  }

  // ---------------------------------------------------------------------------

  private async poll(): Promise<void> {
    if (this.polling) return;
    this.polling = true;
    try {
      const next = ((await this.run(['devices'])) as MtpDevice[]).filter((d) => d && typeof d.id === 'string');
      const changed =
        next.length !== this.devices.length || next.some((d, i) => d.id !== this.devices[i]?.id || d.name !== this.devices[i]?.name);
      if (changed) {
        this.devices = next;
        this.events.emit('mtpDevices', next);
      }
    } catch {
      // Abaikan; dicoba lagi pada putaran berikutnya.
    } finally {
      this.polling = false;
    }
  }

  /** Pengirim progress transfer (dibatasi frekuensinya) beserta hitungan kecepatan & sisa waktu. */
  private progressEmitter(state: TransferProgress): (force?: boolean) => void {
    const startedAt = Date.now();
    let lastEmit = 0;
    return (force = false) => {
      const now = Date.now();
      if (!force && now - lastEmit < EMIT_INTERVAL_MS) return;
      lastEmit = now;
      const elapsed = Math.max(0.001, (now - startedAt) / 1000);
      state.speedBps = state.bytesDone / elapsed;
      state.etaSeconds =
        state.speedBps > 0 && state.bytesTotal > state.bytesDone
          ? (state.bytesTotal - state.bytesDone) / state.speedBps
          : null;
      this.events.emit('transferProgress', { ...state });
    };
  }

  /** Salin file satu per satu (satu proses copy-batch) sambil memperbarui progress job. */
  private async copyWithProgress(
    files: { id: string; target: string; name: string }[],
    job: ActiveJob,
    state: TransferProgress,
    emit: (force?: boolean) => void,
    onDone?: (index: number, bytes: number) => void,
  ): Promise<void> {
    if (files.length === 0 || job.cancelled) return;
    let base = 0;
    let current = -1;
    const startFile = (index: number) => {
      if (index === current) return;
      current = index;
      base = state.bytesDone;
      state.currentFile = files[index]?.name ?? null;
      emit(true);
    };
    startFile(0);
    await this.copyBatch(
      files.map(({ id, target }) => ({ id, target })),
      job,
      {
        progress: (index, done) => {
          startFile(index);
          state.bytesDone = base + done;
          emit();
        },
        done: (index, bytes) => {
          startFile(index);
          state.bytesDone = base + bytes;
          state.filesDone += 1;
          onDone?.(index, bytes);
          emit(true);
          startFile(index + 1);
        },
        failed: (index, message) => {
          startFile(index);
          void rm(`${files[index]?.target}.part`, { force: true });
          state.bytesDone = base;
          state.filesFailed += 1;
          state.error = message;
          emit(true);
          startFile(index + 1);
        },
      },
    );
    if (job.cancelled && current >= 0 && files[current]) {
      await rm(`${files[current]!.target}.part`, { force: true });
    }
  }

  /** Status akhir job dari hitungan berhasil/gagal. */
  private settle(state: TransferProgress, job: ActiveJob): void {
    state.currentFile = null;
    if (job.cancelled) {
      state.status = 'cancelled';
      state.error = null;
    } else if (state.filesFailed > 0) {
      state.status = state.filesDone > 0 ? 'completed' : 'failed';
      state.error = `${state.filesFailed} file gagal disalin. ${state.error ?? ''}`.trim();
    } else {
      state.status = 'completed';
      state.error = null;
    }
  }

  private async runImport(input: MtpImportInput, job: ActiveJob, state: TransferProgress): Promise<void> {
    const emit = this.progressEmitter(state);
    try {
      state.status = 'running';
      state.currentFile = 'Membaca daftar file...';
      emit(true);
      const tasks = await this.collect(input.items, input.destination, job);
      state.filesTotal = tasks.length;
      state.bytesTotal = tasks.reduce((sum, t) => sum + (t.entry.size ?? 0), 0);
      emit(true);

      // Tentukan nama tujuan di muka (unik juga di antara file dalam batch yang sama).
      const reserved = new Set<string>();
      const files = tasks.map((task) => {
        mkdirSync(task.directory, { recursive: true });
        const target = uniqueDestinationPath(task.directory, sanitizeSegment(task.entry.name), (c) =>
          reserved.has(c.toLowerCase()),
        );
        reserved.add(target.toLowerCase());
        return { id: task.entry.id, target, name: task.entry.name };
      });

      await this.copyWithProgress(files, job, state, emit);
      this.settle(state, job);
    } catch (err) {
      state.status = job.cancelled ? 'cancelled' : 'failed';
      state.error = job.cancelled ? null : errorMessage(err);
    }
    state.etaSeconds = null;
    emit(true);
  }

  private async runBackup(
    input: MtpBackupInput,
    job: ActiveJob,
    state: TransferProgress,
    payload: (skippedCount: number) => string,
  ): Promise<void> {
    const db = this.db!;
    const emit = this.progressEmitter(state);
    let skippedCount = 0;
    try {
      state.status = 'running';
      state.currentFile = 'Memeriksa file di HP...';
      db.updateJob(state.jobId, { status: 'running' });
      emit(true);

      // Folder akar dari preset ("DCIM/" → "DCIM"); dipindai di semua penyimpanan HP.
      const roots = [...new Set(presetPrefixes(input.presets).map((p) => p.replace(/\/+$/, '')))];
      const found: MtpMediaItem[] = [];
      let storageNames: string[] = [];
      await this.runMediaHelper(['media', input.deviceId, roots.join(',')], job, {
        storages: (names) => {
          storageNames = names;
        },
        folder: (path) => {
          state.currentFile = `Memeriksa ${path.split('/').slice(1).join('/') || path}`;
          emit();
        },
        item: (item) => found.push(item),
      });
      if (job.cancelled) throw new DroidBridgeError('Dibatalkan.', 'CANCELLED');
      if (storageNames.length === 0) {
        throw new DroidBridgeError('Penyimpanan HP belum terbaca. Ubah mode USB di HP ke "Transfer file".', 'MTP_NO_STORAGE');
      }

      // Penyimpanan pertama (internal) langsung di Media/...; penyimpanan lain (kartu SD) di Media/<nama>/...
      const primary = storageNames[0];
      const ids = new Map<string, string>();
      const sourceItems: BackupSourceItem[] = found.map((item) => {
        const [storage = '', ...folderSegments] = item.folder.split('/');
        const segments = storage === primary ? [...folderSegments, item.name] : [storage, ...folderSegments, item.name];
        const sourceKey = `mtp:${item.folder}/${item.name}`;
        ids.set(sourceKey, item.id);
        return {
          sourceKey,
          type: 'media',
          relSegments: segments,
          displayPath: segments.join('/'),
          sizeBytes: item.size ?? 0,
          dateModified: item.modified ?? item.created ?? 0,
          mimeType: mimeFromFileName(item.name),
        };
      });

      const manifest = db.getManifestMap(input.deviceId, input.destination);
      const diff = buildBackupDiff(sourceItems, manifest);
      const assigned = assignBackupDestinations(input.destination, input.deviceName, diff.toDownload, manifest);
      skippedCount = diff.skippedCount;
      state.filesTotal = assigned.length;
      state.bytesTotal = diff.totalBytesToDownload;
      state.label =
        assigned.length === 0
          ? `Backup — semua ${skippedCount} file sudah terbaru`
          : `Backup ${assigned.length} file${skippedCount > 0 ? ` (${skippedCount} dilewati)` : ''}`;
      state.currentFile = null;
      db.updateJob(state.jobId, { filesTotal: state.filesTotal, bytesTotal: state.bytesTotal, payloadJson: payload(skippedCount) });
      emit(true);

      for (const entry of assigned) mkdirSync(dirname(entry.localPath), { recursive: true });
      await this.copyWithProgress(
        assigned.map((entry) => ({ id: ids.get(entry.item.sourceKey)!, target: entry.localPath, name: entry.item.displayPath })),
        job,
        state,
        emit,
        (index, bytes) => {
          const entry = assigned[index];
          if (!entry) return;
          db.upsertManifest({
            deviceId: input.deviceId,
            destination: input.destination,
            sourceKey: entry.item.sourceKey,
            relPath: entry.relPath,
            sizeBytes: bytes,
            dateModified: entry.item.dateModified,
            etag: null,
            localPath: entry.localPath,
            backedUpAt: Date.now(),
          });
        },
      );
      this.settle(state, job);
    } catch (err) {
      state.status = job.cancelled ? 'cancelled' : 'failed';
      state.error = job.cancelled ? null : errorMessage(err);
    }
    state.currentFile = null;
    state.etaSeconds = null;
    // Lepas kunci "satu backup per HP" sebelum status akhir dikirim, agar backup baru bisa langsung dimulai.
    job.backupDeviceId = undefined;
    emit(true);
    db.updateJob(state.jobId, {
      status: state.status,
      bytesDone: state.bytesDone,
      bytesTotal: state.bytesTotal,
      filesTotal: state.filesTotal,
      filesDone: state.filesDone,
      filesFailed: state.filesFailed,
      error: state.status === 'cancelled' ? 'Dibatalkan oleh pengguna' : state.error,
      payloadJson: payload(skippedCount),
      finishedAt: Date.now(),
    });
  }

  /**
   * Jalankan `mtp-helper media ...` dan teruskan tiap baris hasilnya.
   * Selesai saat proses keluar; gagal bila dibatalkan atau helper melaporkan error.
   */
  private runMediaHelper(
    args: string[],
    job: ActiveJob,
    handlers: {
      storages: (names: string[]) => void;
      folder: (path: string) => void;
      item: (item: MtpMediaItem) => void;
    },
  ): Promise<{ storages: string[] }> {
    const helper = this.requireHelper();
    return new Promise((resolve, reject) => {
      const child = spawn(helper, args, { windowsHide: true });
      job.child = child;
      let storages: string[] = [];
      let finished = false;
      let fatal: string | null = null;
      const lines = createInterface({ input: child.stdout });
      lines.on('line', (line) => {
        let msg: { type?: string; count?: number; names?: string[]; path?: string; entry?: RawEntry & { folder?: string }; message?: string };
        try {
          msg = JSON.parse(line);
        } catch {
          return; // baris non-JSON diabaikan
        }
        if (msg.type === 'storages') {
          storages = Array.isArray(msg.names) ? msg.names : Array.from({ length: msg.count ?? 0 }, (_, i) => `Penyimpanan ${i + 1}`);
          handlers.storages(storages);
        } else if (msg.type === 'folder' && msg.path) {
          handlers.folder(msg.path);
        } else if (msg.type === 'item' && msg.entry && typeof msg.entry.id === 'string') {
          const e = msg.entry;
          handlers.item({
            id: e.id,
            name: e.name,
            isFolder: false,
            size: e.size >= 0 ? e.size : null,
            modified: e.modified >= 0 ? e.modified : null,
            created: e.created >= 0 ? e.created : null,
            folder: e.folder ?? '',
          });
        } else if (msg.type === 'done') {
          finished = true;
        } else if (msg.type === 'error') {
          fatal = msg.message ?? 'Gagal membaca HP.';
        }
      });
      child.on('error', (err) => reject(err));
      // 'close' (bukan 'exit') agar semua baris stdout sudah terbaca.
      child.on('close', (code) => {
        job.child = null;
        if (job.cancelled) reject(new DroidBridgeError('Dibatalkan.', 'CANCELLED'));
        else if (code === 0 && finished) resolve({ storages });
        else reject(new DroidBridgeError(fatal ?? `mtp-helper keluar dengan kode ${code}.`, 'MTP_FAILED'));
      });
    });
  }

  /** Jabarkan pilihan (file + folder, rekursif) menjadi daftar file beserta folder tujuannya. */
  private async collect(items: MtpEntry[], directory: string, job: ActiveJob): Promise<CopyTask[]> {
    const tasks: CopyTask[] = [];
    for (const item of items) {
      if (job.cancelled) break;
      if (item.isFolder) {
        const children = await this.list(item.id);
        tasks.push(...(await this.collect(children, join(directory, sanitizeSegment(item.name, 'folder')), job)));
      } else {
        tasks.push({ entry: item, directory });
      }
    }
    return tasks;
  }

/** Salin semua file dalam satu proses mtp-helper (`copy-batch`), agar penelusuran folder tidak diulang per file. */
  private copyBatch(
    items: { id: string; target: string }[],
    job: ActiveJob,
    handlers: {
      progress: (index: number, done: number) => void;
      done: (index: number, bytes: number) => void;
      failed: (index: number, message: string) => void;
    },
  ): Promise<void> {
    const helper = this.requireHelper();
    return new Promise((resolve, reject) => {
      const child = spawn(helper, ['copy-batch'], { windowsHide: true });
      job.child = child;
      let fatal: string | null = null;
      const lines = createInterface({ input: child.stdout });
      lines.on('line', (line) => {
        try {
          const msg = JSON.parse(line) as { type: string; index?: number; done?: number; bytes?: number; message?: string };
          const index = msg.index ?? -1;
          if (msg.type === 'progress' && index >= 0) handlers.progress(index, msg.done ?? 0);
          else if (msg.type === 'done' && index >= 0) handlers.done(index, msg.bytes ?? 0);
          else if (msg.type === 'fileError' && index >= 0) handlers.failed(index, msg.message ?? 'Gagal menyalin file.');
          else if (msg.type === 'error') fatal = msg.message ?? 'Gagal menyalin file.';
        } catch {
          // baris non-JSON diabaikan
        }
      });
      child.on('error', (err) => reject(err));
      child.on('close', (code) => {
        job.child = null;
        if (job.cancelled) resolve();
        else if (code === 0) resolve();
        else reject(new DroidBridgeError(fatal ?? `mtp-helper keluar dengan kode ${code}.`, 'MTP_COPY_FAILED'));
      });
      child.stdin.on('error', () => {
        // proses sudah berhenti (mis. dibatalkan); ditangani di 'close'
      });
      child.stdin.end(items.map((item) => `${item.id}\t${item.target}`).join('\n') + '\n', 'utf8');
    });
  }

  /**
   * Thumbnail satu file lewat pekerja thumbnail (Windows yang membuatnya, sama seperti Explorer).
   * Hasil di-cache di disk; permintaan yang sama digabung; antrean diproses satu per satu.
   */
  thumbnail(id: string, modified: number | null): Promise<string | null> {
    const key = createHash('sha1').update(`${id}|${modified ?? 0}|${THUMB_SIZE}`).digest('hex');
    const waiting = this.thumbWaiting.get(key);
    if (waiting) return waiting;

    const file = join(this.thumbDir, `${key}.jpg`);
    const promise = (async () => {
      try {
        if (existsSync(file)) return await readThumb(file);
        mkdirSync(this.thumbDir, { recursive: true });
        const ok = await new Promise<boolean>((resolve, reject) => {
          this.thumbQueue.push({ token: key, id, size: THUMB_SIZE, file, resolve, reject });
          this.pumpThumbs();
        });
        return ok ? await readThumb(file) : null;
      } catch (err) {
        // Dibatalkan: lempar ulang agar pemanggil tidak menganggapnya "tanpa thumbnail" lalu menyimpannya.
        if (err instanceof DroidBridgeError && err.code === 'CANCELLED') throw err;
        return null;
      } finally {
        this.thumbWaiting.delete(key);
      }
    })();
    this.thumbWaiting.set(key, promise);
    return promise;
  }

  /** Buang thumbnail yang belum diproses (mis. pengguna sudah pindah folder). */
  cancelThumbnails(): void {
    for (const request of this.thumbQueue.splice(0)) {
      request.reject(new DroidBridgeError('Thumbnail dibatalkan.', 'CANCELLED'));
    }
  }

  private pumpThumbs(): void {
    if (this.thumbInFlight || this.thumbQueue.length === 0) return;
    const worker = this.ensureThumbWorker();
    if (!worker) {
      for (const request of this.thumbQueue.splice(0)) request.resolve(false);
      return;
    }
    const request = this.thumbQueue.shift()!;
    this.thumbInFlight = request;
    worker.stdin?.write(`${request.token}\t${request.size}\t${request.file}\t${request.id}\n`, 'utf8');
  }

  private ensureThumbWorker(): ReturnType<typeof spawn> | null {
    if (this.thumbWorker) return this.thumbWorker;
    if (!this.helper) return null;
    const worker = spawn(this.helper, ['thumbs'], { windowsHide: true });
    this.thumbWorker = worker;
    const lines = createInterface({ input: worker.stdout! });
    lines.on('line', (line) => {
      try {
        const msg = JSON.parse(line) as { type?: string; token?: string; ok?: boolean };
        const current = this.thumbInFlight;
        if (msg.type === 'thumb' && current && msg.token === current.token) {
          this.thumbInFlight = null;
          current.resolve(Boolean(msg.ok));
          this.pumpThumbs();
        }
      } catch {
        // baris non-JSON diabaikan
      }
    });
    const reset = () => {
      if (this.thumbWorker !== worker) return;
      this.thumbWorker = null;
      const current = this.thumbInFlight;
      this.thumbInFlight = null;
      current?.resolve(false);
      for (const request of this.thumbQueue.splice(0)) request.resolve(false);
    };
    worker.on('error', reset);
    worker.on('close', reset);
    worker.stdin?.on('error', () => {
      // pekerja sudah berhenti; ditangani di 'close'
    });
    return worker;
  }

  /** Salin file ke cache preview (sekali saja) dan kembalikan URL app-media untuk ditampilkan penuh. */
  async preview(id: string, name: string, size: number | null): Promise<PreviewResult> {
    const ext = (name.match(/\.([A-Za-z0-9]{1,8})$/)?.[1] ?? '').toLowerCase();
    const fileName = `${createHash('sha1').update(id).digest('hex')}${ext ? `.${ext}` : ''}`;
    const destination = join(this.previewDir, fileName);
    mkdirSync(this.previewDir, { recursive: true });

    const cached = existsSync(destination) ? statSync(destination).size : -1;
    if (cached < 0 || (size !== null && cached !== size)) {
      const job: ActiveJob = { child: null, cancelled: false };
      let failure: string | null = null;
      await this.copyBatch([{ id, target: destination }], job, {
        progress: () => undefined,
        done: () => undefined,
        failed: (_index, message) => {
          failure = message;
        },
      });
      if (failure || !existsSync(destination)) {
        throw new DroidBridgeError(failure ?? 'Gagal membuka file dari HP.', 'MTP_COPY_FAILED');
      }
    }
    return {
      url: `app-media://file/mtp/${encodeURIComponent(fileName)}`,
      mimeType: mimeFromFileName(fileName),
      sizeBytes: statSync(destination).size,
    };
  }

  private run(args: string[]): Promise<unknown> {
    const helper = this.requireHelper();
    return new Promise((resolve, reject) => {
      execFile(helper, args, { windowsHide: true, maxBuffer: 64 * 1024 * 1024, timeout: 60_000 }, (err, stdout) => {
        const text = String(stdout ?? '').trim();
        let parsed: unknown = null;
        try {
          parsed = text ? JSON.parse(text) : null;
        } catch {
          // ditangani di bawah
        }
        const error = parsed as { type?: string; message?: string } | null;
        if (error && !Array.isArray(error) && error.type === 'error') {
          reject(new DroidBridgeError(error.message ?? 'Gagal membaca HP lewat MTP.', 'MTP_FAILED'));
        } else if (err) {
          reject(new DroidBridgeError(`Gagal menjalankan mtp-helper: ${err.message}`, 'MTP_FAILED'));
        } else if (parsed === null || typeof parsed !== 'object') {
          reject(new DroidBridgeError('Respons mtp-helper tidak valid.', 'MTP_FAILED'));
        } else {
          resolve(parsed);
        }
      });
    });
  }

  private requireHelper(): string {
    if (!this.helper) throw new DroidBridgeError('Mode MTP hanya tersedia di Windows.', 'MTP_UNSUPPORTED');
    return this.helper;
  }
}
