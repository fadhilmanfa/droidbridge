import { execFile, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import type { MtpDevice, MtpEntry, MtpImportInput, PreviewResult, TransferProgress } from '@droidbridge/protocol';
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
  private readonly thumbDir: string;
  private readonly previewDir: string;
  private thumbWorker: ReturnType<typeof spawn> | null = null;
  private readonly thumbQueue: ThumbRequest[] = [];
  private thumbInFlight: ThumbRequest | null = null;
  private readonly thumbWaiting = new Map<string, Promise<string | null>>();

  constructor(options: { helperCandidates: string[]; events: EventBus; thumbDir: string; previewDir: string }) {
    this.helper =
      process.platform === 'win32' ? (options.helperCandidates.find((p) => existsSync(p)) ?? null) : null;
    this.events = options.events;
    this.thumbDir = options.thumbDir;
    this.previewDir = options.previewDir;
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
    for (const job of this.jobs.values()) {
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
    const state: TransferProgress = {
      jobId,
      type: 'import',
      deviceId: input.deviceId,
      label: `Impor ${input.items.length} item ke PC (MTP)`,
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

  private async runImport(input: MtpImportInput, job: ActiveJob, state: TransferProgress): Promise<void> {
    const startedAt = Date.now();
    let lastEmit = 0;
    const emit = (force = false) => {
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
      const targets = tasks.map((task) => {
        mkdirSync(task.directory, { recursive: true });
        const target = uniqueDestinationPath(task.directory, sanitizeSegment(task.entry.name), (c) =>
          reserved.has(c.toLowerCase()),
        );
        reserved.add(target.toLowerCase());
        return target;
      });

      if (tasks.length > 0 && !job.cancelled) {
        let base = 0;
        let current = -1;
        const startFile = (index: number) => {
          if (index === current) return;
          current = index;
          base = state.bytesDone;
          state.currentFile = tasks[index]?.entry.name ?? null;
          emit(true);
        };
        startFile(0);
        await this.copyBatch(
          tasks.map((task, i) => ({ id: task.entry.id, target: targets[i]! })),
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
              emit(true);
              startFile(index + 1);
            },
            failed: (index, message) => {
              startFile(index);
              void rm(`${targets[index]}.part`, { force: true });
              state.bytesDone = base;
              state.filesFailed += 1;
              state.error = message;
              emit(true);
              startFile(index + 1);
            },
          },
        );
        if (job.cancelled && current >= 0 && targets[current]) {
          await rm(`${targets[current]}.part`, { force: true });
        }
      }

      state.currentFile = null;
      if (job.cancelled) {
        state.status = 'cancelled';
      } else if (state.filesFailed > 0) {
        state.status = state.filesDone > 0 ? 'completed' : 'failed';
        state.error = `${state.filesFailed} file gagal disalin. ${state.error ?? ''}`.trim();
      } else {
        state.status = 'completed';
        state.error = null;
      }
    } catch (err) {
      state.status = job.cancelled ? 'cancelled' : 'failed';
      state.error = job.cancelled ? null : errorMessage(err);
    }
    state.etaSeconds = null;
    emit(true);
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
        } else if (!Array.isArray(parsed)) {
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
