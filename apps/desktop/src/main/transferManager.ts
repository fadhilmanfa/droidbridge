import { randomUUID } from 'node:crypto';
import { mkdirSync, rmSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import {
  type BackupHistoryEntry,
  type FsRootsResponse,
  type ImportInput,
  type MediaItem,
  type StartBackupInput,
  type TransferJobStatus,
  type TransferJobType,
  type TransferProgress,
} from '@droidbridge/protocol';
import {
  assignBackupDestinations,
  buildBackupDiff,
  mediaToSourceItem,
  safToSourceItem,
  selectMediaForPresets,
  type BackupSourceItem,
} from './backupPlan.js';
import type { ApiClient } from './api.js';
import type { AppDatabase, ManifestRow } from './db.js';
import { downloadToFile, type OpenStream } from './downloader.js';
import type { DeviceManager } from './deviceManager.js';
import { DroidBridgeError, errorMessage, isAbortError } from './errors.js';
import type { EventBus } from './events.js';
import { sanitizeSegment, uniqueDestinationPath } from './pathUtils.js';
import { writeZip, type ZipSource } from './zipWriter.js';

export interface TransferManagerOptions {
  db: AppDatabase;
  devices: DeviceManager;
  events: EventBus;
  downloader?: typeof downloadToFile;
  now?: () => number;
}

interface TaskState {
  totalBytes: number;
  bytesDone: number;
  done: boolean;
  failed: boolean;
}

interface ActiveJob {
  state: TransferProgress;
  controller: AbortController;
  tasks: Map<string, TaskState>;
  lastEmitAt: number;
  lastSampleAt: number;
  lastSampleBytes: number;
  speedBps: number;
  trailingTimer: NodeJS.Timeout | null;
  payloadJson: string;
  finishedAt: number | null;
  skippedCount: number;
}

interface DownloadTask {
  key: string;
  name: string;
  sourceSizeBytes: number;
  /** Untuk import: tulis ke folder tujuan dengan nama unik. Untuk backup: path sudah dialokasikan. */
  destination?: string;
  openStream: (client: ApiClient) => OpenStream;
  /** Backup: manifest info setelah sukses. */
  backup?: {
    sourceKey: string;
    relPath: string;
    dateModified: number;
    existingEtag: string | null;
  };
}

interface BackupPayload {
  destination: string;
  presets: string[];
  includeSafRootIds: string[];
  skippedCount?: number;
}

const EMIT_INTERVAL_MS = 125;
/** Impor lebih dari jumlah ini dibungkus menjadi satu file ZIP. */
const ZIP_THRESHOLD = 2;

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function zipFileName(deviceName: string, at: Date): string {
  const stamp = `${at.getFullYear()}-${pad2(at.getMonth() + 1)}-${pad2(at.getDate())} ${pad2(at.getHours())}.${pad2(at.getMinutes())}.${pad2(at.getSeconds())}`;
  return sanitizeSegment(`DroidBridge ${deviceName} ${stamp}.zip`);
}

function abortError(): DOMException {
  return new DOMException('Aborted', 'AbortError');
}

async function runPool<T>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<void>,
  signal: AbortSignal,
): Promise<void> {
  let nextIndex = 0;
  const workerCount = Math.max(1, Math.min(limit, items.length));
  const workers = Array.from({ length: workerCount }, async () => {
    for (;;) {
      if (signal.aborted) throw abortError();
      const index = nextIndex;
      nextIndex += 1;
      if (index >= items.length) return;
      await worker(items[index] as T, index);
    }
  });
  await Promise.all(workers);
}

export class TransferManager {
  private readonly db: AppDatabase;
  private readonly devices: DeviceManager;
  private readonly events: EventBus;
  private readonly downloader: typeof downloadToFile;
  private readonly now: () => number;
  private readonly active = new Map<string, ActiveJob>();

  constructor(options: TransferManagerOptions) {
    this.db = options.db;
    this.devices = options.devices;
    this.events = options.events;
    this.downloader = options.downloader ?? downloadToFile;
    this.now = options.now ?? Date.now;
  }

  listActive(): TransferProgress[] {
    return [...this.active.values()].map((job) => ({ ...job.state }));
  }

  cancelJob(jobId: string): void {
    const job = this.active.get(jobId);
    if (!job) return;
    job.controller.abort();
  }

  history(deviceId?: string): BackupHistoryEntry[] {
    return this.db.listBackupHistory(deviceId);
  }

  // -------------------------------------------------------------------------
  // Progress helpers
  // -------------------------------------------------------------------------
  private recomputeFromTasks(job: ActiveJob): void {
    let bytesDone = 0;
    let bytesTotal = 0;
    let filesDone = 0;
    let filesFailed = 0;
    for (const task of job.tasks.values()) {
      bytesDone += Math.min(task.bytesDone, task.totalBytes > 0 ? task.totalBytes : task.bytesDone);
      bytesTotal += Math.max(task.totalBytes, task.bytesDone);
      if (task.done) filesDone += 1;
      if (task.failed) filesFailed += 1;
    }
    job.state.bytesDone = bytesDone;
    job.state.bytesTotal = bytesTotal;
    job.state.filesDone = filesDone;
    job.state.filesFailed = filesFailed;
    job.state.filesTotal = job.tasks.size;
  }

  private emitProgress(job: ActiveJob, force = false): void {
    if (job.state.status !== 'completed' && job.state.status !== 'failed' && job.state.status !== 'cancelled') {
      this.recomputeFromTasks(job);
    }
    const now = this.now();
    if (!force && now - job.lastEmitAt < EMIT_INTERVAL_MS) {
      if (!job.trailingTimer) {
        job.trailingTimer = setTimeout(() => {
          job.trailingTimer = null;
          if (this.active.has(job.state.jobId)) this.emitProgress(job, false);
        }, EMIT_INTERVAL_MS);
      }
      return;
    }
    if (job.trailingTimer) {
      clearTimeout(job.trailingTimer);
      job.trailingTimer = null;
    }

    // Kecepatan & ETA
    if (job.lastEmitAt > 0 && now > job.lastSampleAt) {
      const elapsedSec = (now - job.lastSampleAt) / 1000;
      const deltaBytes = Math.max(0, job.state.bytesDone - job.lastSampleBytes);
      if (elapsedSec > 0) {
        const instant = deltaBytes / elapsedSec;
        job.speedBps = job.speedBps === 0 ? instant : job.speedBps * 0.65 + instant * 0.35;
      }
      job.lastSampleAt = now;
      job.lastSampleBytes = job.state.bytesDone;
    } else {
      job.lastSampleAt = now;
      job.lastSampleBytes = job.state.bytesDone;
    }

    job.lastEmitAt = now;
    const remaining = Math.max(0, job.state.bytesTotal - job.state.bytesDone);
    const active = job.state.status === 'running';
    job.state.speedBps = active ? Math.round(job.speedBps) : 0;
    job.state.etaSeconds =
      active && job.speedBps > 1 && remaining > 0 ? Math.max(0, Math.round(remaining / job.speedBps)) : null;

    this.events.emit('transferProgress', { ...job.state });
    this.db.updateJob(job.state.jobId, {
      status: job.state.status,
      bytesDone: job.state.bytesDone,
      bytesTotal: job.state.bytesTotal,
      filesTotal: job.state.filesTotal,
      filesDone: job.state.filesDone,
      filesFailed: job.state.filesFailed,
      error: job.state.error,
      payloadJson: job.payloadJson,
      ...(job.finishedAt !== null ? { finishedAt: job.finishedAt } : {}),
    });
  }

  private finishJob(job: ActiveJob, status: TransferJobStatus, error: string | null): void {
    job.state.status = status;
    job.state.error = error;
    job.state.currentFile = null;
    job.state.speedBps = 0;
    job.state.etaSeconds = null;
    job.finishedAt = this.now();
    if (job.trailingTimer) {
      clearTimeout(job.trailingTimer);
      job.trailingTimer = null;
    }
    this.recomputeFromTasks(job);
    this.emitProgress(job, true);
    this.active.delete(job.state.jobId);
  }

  private createActiveJob(params: {
    jobId: string;
    type: TransferJobType;
    deviceId: string;
    label: string;
    payloadJson: string;
    filesTotal: number;
    bytesTotal: number;
  }): ActiveJob {
    const now = this.now();
    const job: ActiveJob = {
      state: {
        jobId: params.jobId,
        type: params.type,
        deviceId: params.deviceId,
        label: params.label,
        status: 'queued',
        bytesDone: 0,
        bytesTotal: params.bytesTotal,
        filesTotal: params.filesTotal,
        filesDone: 0,
        filesFailed: 0,
        currentFile: null,
        speedBps: 0,
        etaSeconds: null,
        error: null,
      },
      controller: new AbortController(),
      tasks: new Map(),
      lastEmitAt: 0,
      lastSampleAt: now,
      lastSampleBytes: 0,
      speedBps: 0,
      trailingTimer: null,
      payloadJson: params.payloadJson,
      finishedAt: null,
      skippedCount: 0,
    };
    this.active.set(params.jobId, job);
    return job;
  }

  private updateTaskProgress(
    job: ActiveJob,
    taskKey: string,
    bytesDone: number,
    totalBytes: number | null,
  ): void {
    const task = job.tasks.get(taskKey);
    if (!task) return;
    task.bytesDone = bytesDone;
    if (totalBytes !== null) task.totalBytes = totalBytes;
    this.emitProgress(job, false);
  }

  // -------------------------------------------------------------------------
  // Import (selected media / SAF files)
  // -------------------------------------------------------------------------
  async importItems(input: ImportInput): Promise<{ jobId: string }> {
    const destination = input.destination.trim();
    if (!destination) throw new DroidBridgeError('Folder tujuan belum dipilih.', 'INVALID_INPUT');
    const mediaIds = input.mediaIds ?? [];
    const fsItems = input.fsItems ?? [];
    if (mediaIds.length === 0 && fsItems.length === 0) {
      throw new DroidBridgeError('Tidak ada file yang dipilih untuk diimpor.', 'INVALID_INPUT');
    }

    const dbDevice = this.db.getDevice(input.deviceId);
    if (!dbDevice) throw new DroidBridgeError('Perangkat belum terhubung.', 'NOT_PAIRED');
    await this.devices.ensureOnlineClient(input.deviceId);
    mkdirSync(destination, { recursive: true });

    const tasks: DownloadTask[] = [];
    if (mediaIds.length > 0) {
      const media = this.db.getMediaByIds(input.deviceId, mediaIds);
      if (media.length === 0) {
        throw new DroidBridgeError('Media yang dipilih tidak ditemukan di cache lokal.', 'NOT_CACHED');
      }
      const seen = new Set<string>();
      for (const item of media) {
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        tasks.push(this.mediaImportTask(item));
      }
    }
    for (const fsItem of fsItems) {
      const key = `fs:${fsItem.rootId}:${fsItem.docId}`;
      if (tasks.some((t) => t.key === key)) continue;
      tasks.push({
        key,
        name: fsItem.name,
        sourceSizeBytes: 0,
        openStream: (client) => (opts) =>
          client.openStream(
            `/fs/content?rootId=${encodeURIComponent(fsItem.rootId)}&docId=${encodeURIComponent(fsItem.docId)}`,
            { headers: opts.headers, signal: opts.signal },
          ),
      });
    }

    const jobId = randomUUID();
    const bytesTotal = tasks.reduce((sum, t) => sum + Math.max(0, t.sourceSizeBytes), 0);
    const zipName = tasks.length > ZIP_THRESHOLD ? zipFileName(dbDevice.name, new Date(this.now())) : null;
    const label = zipName ? `Impor ${tasks.length} file ke PC (ZIP)` : `Impor ${tasks.length} file ke PC`;
    const payloadJson = JSON.stringify({ destination, mediaIds, fsItems, zipName });
    this.db.insertJob({
      id: jobId,
      type: 'import',
      deviceId: input.deviceId,
      label,
      payloadJson,
      status: 'queued',
      bytesTotal,
      filesTotal: tasks.length,
    });
    const job = this.createActiveJob({
      jobId,
      type: 'import',
      deviceId: input.deviceId,
      label,
      payloadJson,
      filesTotal: tasks.length,
      bytesTotal,
    });
    for (const task of tasks) {
      job.tasks.set(task.key, {
        totalBytes: task.sourceSizeBytes,
        bytesDone: 0,
        done: false,
        failed: false,
      });
    }
    this.emitProgress(job, true);
    void this.runImport(input.deviceId, destination, tasks, job, zipName).catch((err) => {
      // Jaring pengaman terakhir; runImport sudah menangani error.
      if (this.active.has(jobId)) {
        this.finishJob(job, job.controller.signal.aborted ? 'cancelled' : 'failed', errorMessage(err));
      }
    });
    return { jobId };
  }

  private mediaImportTask(item: MediaItem): DownloadTask {
    return {
      key: `media:${item.id}`,
      name: item.displayName,
      sourceSizeBytes: item.sizeBytes,
      openStream: (client) => (opts) =>
        client.openStream(`/media/${encodeURIComponent(item.id)}/content`, {
          headers: opts.headers,
          signal: opts.signal,
        }),
    };
  }

  private async runImport(
    deviceId: string,
    destination: string,
    tasks: DownloadTask[],
    job: ActiveJob,
    zipName: string | null = null,
  ): Promise<void> {
    const signal = job.controller.signal;
    const client = this.devices.getClient(deviceId);
    const tuning = this.computeTuning(deviceId, tasks.length);
    const concurrency = tuning.concurrency;
    // Mode ZIP: unduh dulu ke folder sementara di tujuan, lalu bungkus jadi satu arsip.
    const staging = zipName ? join(destination, `.droidbridge-${job.state.jobId}`) : null;
    const downloadDir = staging ?? destination;
    const staged: Array<{ index: number; source: ZipSource }> = [];
    const reserved = new Set<string>();
    const allocate = (name: string): string => {
      // uniqueDestinationPath memeriksa existsSync + reserved (mencegah tabrakan antar worker).
      const candidate = uniqueDestinationPath(downloadDir, sanitizeSegment(name), (p) =>
        reserved.has(p.toLowerCase()),
      );
      reserved.add(candidate.toLowerCase());
      return candidate;
    };

    try {
      if (staging) mkdirSync(staging, { recursive: true });
      job.state.status = 'running';
      this.emitProgress(job, true);
      await runPool(
        tasks,
        concurrency,
        async (task, index) => {
          if (signal.aborted) throw abortError();
          const destinationPath = allocate(task.name);
          job.state.currentFile = task.name;
          this.emitProgress(job, false);
          try {
            const result = await this.downloader({
              destination: destinationPath,
              expectedSize: task.sourceSizeBytes > 0 ? task.sourceSizeBytes : undefined,
              parallelism: tuning.fileParallelism,
              signal,
              maxRetries: 3,
              retryDelayMs: 600,
              openStream: task.openStream(client),
              onProgress: (bytesDone, totalBytes) => this.updateTaskProgress(job, task.key, bytesDone, totalBytes),
            });
            const t = job.tasks.get(task.key);
            if (t) {
              t.bytesDone = result.totalBytes;
              t.totalBytes = result.totalBytes;
              t.done = true;
            }
            if (staging) staged.push({ index, source: { path: destinationPath, name: basename(destinationPath) } });
            this.emitProgress(job, false);
          } catch (err) {
            if (signal.aborted || isAbortError(err)) throw err;
            const t = job.tasks.get(task.key);
            if (t) t.failed = true;
            this.emitProgress(job, false);
          }
        },
        signal,
      );
      if (zipName && staged.length > 0) {
        const zipPath = uniqueDestinationPath(destination, zipName);
        job.state.currentFile = `Membuat ${basename(zipPath)}`;
        this.emitProgress(job, true);
        const sources = staged.sort((a, b) => a.index - b.index).map((entry) => entry.source);
        await writeZip(zipPath, sources, {
          signal,
          // Hapus file sementara begitu masuk arsip agar ruang disk tidak terpakai dua kali.
          onEntryDone: (source) => rm(source.path, { force: true }),
        });
      }
      const failed = job.state.filesFailed;
      this.finishJob(
        job,
        failed > 0 ? 'failed' : 'completed',
        failed > 0 ? `${failed} file gagal diimpor` : null,
      );
    } catch (err) {
      if (signal.aborted || isAbortError(err)) {
        this.finishJob(job, 'cancelled', 'Dibatalkan oleh pengguna');
      } else {
        this.finishJob(job, 'failed', errorMessage(err));
      }
    } finally {
      if (staging) rmSync(staging, { recursive: true, force: true });
    }
  }

  // -------------------------------------------------------------------------
  // Backup
  // -------------------------------------------------------------------------
  async startBackup(input: StartBackupInput): Promise<{ jobId: string }> {
    const destination = input.destination.trim();
    const presets = [...new Set(input.presets)];
    const includeSafRootIds = [...new Set(input.includeSafRootIds ?? [])];
    if (!destination) throw new DroidBridgeError('Folder tujuan backup belum dipilih.', 'INVALID_INPUT');
    if (presets.length === 0 && includeSafRootIds.length === 0) {
      throw new DroidBridgeError('Pilih minimal satu kategori atau folder untuk di-backup.', 'INVALID_INPUT');
    }
    if (!this.db.getDevice(input.deviceId)) {
      throw new DroidBridgeError('Perangkat belum terhubung.', 'NOT_PAIRED');
    }
    await this.devices.ensureOnlineClient(input.deviceId);

    const jobId = randomUUID();
    const payload: BackupPayload = { destination, presets, includeSafRootIds, skippedCount: 0 };
    const payloadJson = JSON.stringify(payload);
    this.db.insertJob({
      id: jobId,
      type: 'backup',
      deviceId: input.deviceId,
      label: 'Backup media & file',
      payloadJson,
      status: 'queued',
    });
    const job = this.createActiveJob({
      jobId,
      type: 'backup',
      deviceId: input.deviceId,
      label: 'Backup media & file',
      payloadJson,
      filesTotal: 0,
      bytesTotal: 0,
    });
    this.emitProgress(job, true);
    void this.runBackup(input.deviceId, destination, presets, includeSafRootIds, job).catch((err) => {
      if (this.active.has(jobId)) {
        this.finishJob(job, job.controller.signal.aborted ? 'cancelled' : 'failed', errorMessage(err));
      }
    });
    return { jobId };
  }

  private async collectSafItems(
    client: ApiClient,
    rootId: string,
    rootName: string,
    signal: AbortSignal,
  ): Promise<BackupSourceItem[]> {
    const items: BackupSourceItem[] = [];
    const queue: { parentId: string | undefined; folderSegments: string[] }[] = [
      { parentId: undefined, folderSegments: [] },
    ];
    let visitedEntries = 0;
    const seenDirs = new Set<string>();
    while (queue.length > 0) {
      if (signal.aborted) throw abortError();
      const current = queue.shift() as { parentId: string | undefined; folderSegments: string[] };
      if (current.folderSegments.length > 32) continue;
      const res = await client.getFsEntries(rootId, current.parentId);
      for (const entry of res.entries) {
        visitedEntries += 1;
        if (visitedEntries > 50_000) {
          throw new DroidBridgeError('Terlalu banyak file di folder yang dibagikan (maksimal 50.000).', 'TOO_MANY_FILES');
        }
        if (entry.isDirectory) {
          const dirKey = `${entry.parentId}/${entry.docId}`;
          if (seenDirs.has(dirKey)) continue;
          seenDirs.add(dirKey);
          queue.push({
            parentId: entry.docId,
            folderSegments: [...current.folderSegments, entry.name],
          });
        } else {
          items.push(safToSourceItem(rootId, rootName, current.folderSegments, entry));
        }
      }
    }
    return items;
  }

  private async collectBackupSourceItems(
    client: ApiClient,
    presets: string[],
    includeSafRootIds: string[],
    signal: AbortSignal,
  ): Promise<BackupSourceItem[]> {
    const sourceItems: BackupSourceItem[] = [];

    if (presets.length > 0) {
      const allMedia: MediaItem[] = [];
      let cursor: string | undefined;
      let pages = 0;
      for (;;) {
        if (signal.aborted) throw abortError();
        const page = await client.getMedia({ kind: 'all', cursor, limit: 500 });
        allMedia.push(...page.items);
        pages += 1;
        if (!page.nextCursor) break;
        cursor = page.nextCursor;
        if (pages > 2000) throw new DroidBridgeError('Terlalu banyak halaman media.', 'TOO_MANY_PAGES');
      }
      const selected = selectMediaForPresets(allMedia, presets);
      const seen = new Set<string>();
      for (const item of selected) {
        const src = mediaToSourceItem(item);
        if (seen.has(src.sourceKey)) continue;
        seen.add(src.sourceKey);
        sourceItems.push(src);
      }
    }

    if (includeSafRootIds.length > 0) {
      const roots: FsRootsResponse = await client.getFsRoots();
      for (const rootId of includeSafRootIds) {
        const root = roots.roots.find((r) => r.rootId === rootId);
        if (!root || root.kind !== 'saf') continue;
        const safItems = await this.collectSafItems(client, root.rootId, root.name, signal);
        sourceItems.push(...safItems);
      }
    }
    return sourceItems;
  }

  private async runBackup(
    deviceId: string,
    destination: string,
    presets: string[],
    includeSafRootIds: string[],
    job: ActiveJob,
  ): Promise<void> {
    const signal = job.controller.signal;
    const client = this.devices.getClient(deviceId);
    const device = this.db.getDevice(deviceId);
    if (!device) throw new DroidBridgeError('Perangkat tidak ditemukan.', 'NOT_PAIRED');
    mkdirSync(destination, { recursive: true });

    try {
      job.state.status = 'running';
      job.state.currentFile = 'Memeriksa file di perangkat...';
      this.emitProgress(job, true);

      const sourceItems = await this.collectBackupSourceItems(client, presets, includeSafRootIds, signal);
      if (signal.aborted) throw abortError();

      const manifest = this.db.getManifestMap(deviceId, destination);
      const diff = buildBackupDiff(sourceItems, manifest);
      const assigned = assignBackupDestinations(destination, device.name, diff.toDownload, manifest);

      job.skippedCount = diff.skippedCount;
      job.payloadJson = JSON.stringify({
        destination,
        presets,
        includeSafRootIds,
        skippedCount: diff.skippedCount,
      } satisfies BackupPayload);
      job.state.filesTotal = assigned.length;
      job.state.bytesTotal = diff.totalBytesToDownload;
      job.state.label =
        assigned.length === 0
          ? `Backup — semua ${diff.skippedCount} file sudah terbaru`
          : `Backup ${assigned.length} file${diff.skippedCount > 0 ? ` (${diff.skippedCount} dilewati)` : ''}`;
      job.state.currentFile = null;
      this.tasksReset(job);
      for (const entry of assigned) {
        job.tasks.set(entry.item.sourceKey, {
          totalBytes: entry.item.sizeBytes,
          bytesDone: 0,
          done: false,
          failed: false,
        });
      }
      this.emitProgress(job, true);

      if (assigned.length === 0) {
        this.finishJob(job, 'completed', null);
        return;
      }

      const tuning = this.computeTuning(deviceId, assigned.length);
      await runPool(
        assigned,
        tuning.concurrency,
        async (assignment) => {
          if (signal.aborted) throw abortError();
          const { item } = assignment;
          job.state.currentFile = item.displayPath;
          this.emitProgress(job, false);
          mkdirSync(dirname(assignment.localPath), { recursive: true });
          const existing = manifest.get(item.sourceKey);
          const taskKey = item.sourceKey;
          try {
            const result = await this.downloader({
              destination: assignment.localPath,
              expectedSize: item.sizeBytes > 0 ? item.sizeBytes : undefined,
              expectedEtag: existing?.etag ?? null,
              parallelism: tuning.fileParallelism,
              signal,
              maxRetries: 3,
              retryDelayMs: 800,
              openStream: (opts) => {
                if (item.type === 'media' && item.mediaId) {
                  return client.openStream(`/media/${encodeURIComponent(item.mediaId)}/content`, {
                    headers: opts.headers,
                    signal: opts.signal,
                  });
                }
                if (item.rootId && item.docId) {
                  return client.openStream(
                    `/fs/content?rootId=${encodeURIComponent(item.rootId)}&docId=${encodeURIComponent(item.docId)}`,
                    { headers: opts.headers, signal: opts.signal },
                  );
                }
                throw new DroidBridgeError('Item backup tidak memiliki sumber yang valid.', 'INVALID_ITEM');
              },
              onProgress: (bytesDone, totalBytes) => this.updateTaskProgress(job, taskKey, bytesDone, totalBytes),
            });
            this.db.upsertManifest({
              deviceId,
              destination,
              sourceKey: item.sourceKey,
              relPath: assignment.relPath,
              sizeBytes: result.totalBytes,
              dateModified: item.dateModified,
              etag: result.etag,
              localPath: assignment.localPath,
              backedUpAt: this.now(),
            } satisfies ManifestRow);
            const t = job.tasks.get(taskKey);
            if (t) {
              t.bytesDone = result.totalBytes;
              t.totalBytes = result.totalBytes;
              t.done = true;
            }
            this.emitProgress(job, false);
          } catch (err) {
            if (signal.aborted || isAbortError(err)) throw err;
            const t = job.tasks.get(taskKey);
            if (t) t.failed = true;
            this.emitProgress(job, false);
          }
        },
        signal,
      );

      const failed = job.state.filesFailed;
      this.finishJob(
        job,
        failed > 0 ? 'failed' : 'completed',
        failed > 0 ? `${failed} dari ${assigned.length} file gagal di-backup` : null,
      );
    } catch (err) {
      if (signal.aborted || isAbortError(err)) {
        this.finishJob(job, 'cancelled', 'Dibatalkan oleh pengguna');
      } else {
        this.finishJob(job, 'failed', errorMessage(err));
      }
    }
  }

  /**
   * Tuning transfer berdasarkan transport:
   * - USB (ADB forward): total ~8 stream. Banyak file → 8 worker paralel;
   *   sedikit file besar → chunked Range paralel per file (8 / jumlah file).
   * - Wi-Fi: memakai concurrency dari pengaturan, single stream per file.
   */
  private computeTuning(deviceId: string, taskCount: number): { concurrency: number; fileParallelism: number } {
    const settingsConc = this.db.getAppSettings().concurrency;
    if (this.devices.getActiveTransport(deviceId) === 'usb') {
      const concurrentFiles = Math.max(1, Math.min(8, taskCount));
      const fileParallelism = Math.max(1, Math.floor(8 / concurrentFiles));
      return { concurrency: 8, fileParallelism };
    }
    return { concurrency: Math.min(8, Math.max(1, settingsConc)), fileParallelism: 1 };
  }

  private tasksReset(job: ActiveJob): void {
    job.tasks.clear();
  }
}
