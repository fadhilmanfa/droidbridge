import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { delimiter, join } from 'node:path';

export interface AdbDevice {
  serial: string;
  state: string;
  props: Record<string, string>;
  transportId: string | null;
}

export interface AdbExecOptions {
  timeoutMs?: number;
}

export interface RunResult {
  stdout: string;
  stderr: string;
}

export class AdbError extends Error {
  constructor(
    message: string,
    readonly code: string = 'ADB_ERROR',
  ) {
    super(message);
    this.name = 'AdbError';
  }
}

export interface AdbLike {
  startServer(): Promise<void>;
  listDevices(): Promise<AdbDevice[]>;
  readServerPort(serial: string, portFile: string): Promise<number | null>;
  forward(serial: string, remotePort: number): Promise<number>;
  removeForward(serial: string, localPort: number): Promise<void>;
}

/** Cari binary adb: env → kandidat bundled → PATH. */
export function resolveAdbPath(candidates: string[]): { command: string; source: string } {
  for (const candidate of candidates) {
    if (candidate && existsSync(candidate)) return { command: candidate, source: 'bundled' };
  }
  return { command: process.platform === 'win32' ? 'adb.exe' : 'adb', source: 'path' };
}

export function adbCandidates(options: {
  envPath?: string;
  resourcesPath?: string;
  appPath?: string;
  platform?: NodeJS.Platform;
}): string[] {
  const platform = options.platform ?? process.platform;
  const binary = platform === 'win32' ? 'adb.exe' : 'adb';
  const list: string[] = [];
  if (options.envPath) list.push(options.envPath);
  if (options.resourcesPath) list.push(join(options.resourcesPath, 'platform-tools', binary));
  if (options.appPath) list.push(join(options.appPath, 'resources', 'platform-tools', binary));
  return list;
}

const USB_SERIAL_RE = /^[A-Za-z0-9_-]+$/;

export function isUsbAdbDevice(device: Pick<AdbDevice, 'serial' | 'props'>): boolean {
  const serial = device.serial;
  if (serial.startsWith('emulator-')) return false;
  if (serial.includes(':') || serial.includes('.') || serial.includes('_adb-tls')) return false;
  if (device.props.usb) return true;
  return USB_SERIAL_RE.test(serial);
}

export function parseAdbDevices(output: string): AdbDevice[] {
  const devices: AdbDevice[] = [];
  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('List of devices') || line.startsWith('*')) continue;
    const tokens = line.split(/\s+/).filter(Boolean);
    if (tokens.length < 2) continue;
    const serial = tokens[0] as string;
    let state = tokens[1] as string;
    let restStart = 2;
    if (state === 'no') {
      state = 'no_permission';
      restStart = 3; // lewati kata "permissions"
    }
    const props: Record<string, string> = {};
    let transportId: string | null = null;
    for (let i = restStart; i < tokens.length; i += 1) {
      const token = tokens[i] as string;
      const idx = token.indexOf(':');
      if (idx <= 0) continue;
      const key = token.slice(0, idx);
      const value = token.slice(idx + 1);
      props[key] = value;
      if (key === 'transport_id') transportId = value;
    }
    devices.push({ serial, state, props, transportId });
  }
  return devices;
}

export class AdbClient implements AdbLike {
  readonly command: string;
  readonly source: string;
  private serverStarted: Promise<void> | null = null;

  constructor(command: string, source = 'custom') {
    this.command = command;
    this.source = source;
  }

  run(args: string[], options: AdbExecOptions = {}): Promise<RunResult> {
    return new Promise<RunResult>((resolve, reject) => {
      execFile(
        this.command,
        args,
        {
          timeout: options.timeoutMs ?? 10_000,
          windowsHide: true,
          maxBuffer: 8 * 1024 * 1024,
          encoding: 'utf8',
        },
        (error, stdout, stderr) => {
          if (error) {
            const code = (error as NodeJS.ErrnoException).code;
            if (code === 'ENOENT') {
              reject(
                new AdbError(
                  `adb tidak ditemukan (${this.command}). Jalankan "pnpm adb:fetch" atau pasang Android platform-tools.`,
                  'ADB_NOT_FOUND',
                ),
              );
              return;
            }
            const detail = (stderr || stdout || error.message || '').trim();
            reject(new AdbError(detail || `adb gagal: ${args.join(' ')}`, code ?? 'ADB_FAILED'));
            return;
          }
          resolve({ stdout: String(stdout ?? ''), stderr: String(stderr ?? '') });
        },
      );
    });
  }

  startServer(): Promise<void> {
    if (!this.serverStarted) {
      this.serverStarted = this.run(['start-server'], { timeoutMs: 15_000 })
        .then(() => undefined)
        .catch((err) => {
          this.serverStarted = null;
          throw err;
        });
    }
    return this.serverStarted;
  }

  async listDevices(): Promise<AdbDevice[]> {
    const { stdout } = await this.run(['devices', '-l'], { timeoutMs: 8_000 });
    return parseAdbDevices(stdout);
  }

  async readServerPort(serial: string, portFile: string): Promise<number | null> {
    try {
      const { stdout } = await this.run(['-s', serial, 'shell', 'cat', portFile], { timeoutMs: 5_000 });
      const text = stdout.trim();
      const port = Number(text);
      if (Number.isInteger(port) && port >= 1024 && port <= 65535) return port;
      return null;
    } catch {
      return null;
    }
  }

  async forward(serial: string, remotePort: number): Promise<number> {
    const { stdout } = await this.run(
      ['-s', serial, 'forward', 'tcp:0', `tcp:${remotePort}`],
      { timeoutMs: 8_000 },
    );
    // Output bisa berisi baris tambahan (mis. "* daemon ..."); ambil baris angka terakhir.
    const lines = stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    const last = lines[lines.length - 1] ?? '';
    const localPort = Number(last);
    if (!Number.isInteger(localPort) || localPort <= 0 || localPort > 65535) {
      throw new AdbError(`Gagal membaca local port dari adb forward: "${stdout.trim()}"`, 'ADB_FORWARD_FAILED');
    }
    return localPort;
  }

  async removeForward(serial: string, localPort: number): Promise<void> {
    try {
      await this.run(['-s', serial, 'forward', '--remove', `tcp:${localPort}`], { timeoutMs: 5_000 });
    } catch {
      // abaikan
    }
  }
}

export function describeAdbSource(candidates: string[]): string {
  return candidates.join(delimiter);
}
