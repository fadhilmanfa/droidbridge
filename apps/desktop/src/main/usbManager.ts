import {
  ANDROID_PORT_FILE,
  API_PREFIX,
  HandshakeResponseSchema,
  PROTOCOL_VERSION,
  type HandshakeResponse,
  type UsbDeviceStatus,
} from '@droidbridge/protocol';
import { isUsbAdbDevice, type AdbDevice, type AdbLike } from './adb.js';
import { errorMessage } from './errors.js';
import { httpsRequest, readResponseBuffer } from './tls.js';

export interface UsbReadyDevice {
  deviceId: string;
  name: string;
  appVersion: string;
  protocolVersion: number;
  serial: string;
  /** Alamat lokal hasil `adb forward` yang mengarah ke server HTTPS di HP. */
  host: '127.0.0.1';
  port: number;
}

interface UsbSession {
  remotePort: number;
  localPort: number;
  forwardOk: boolean;
  handshake: HandshakeResponse | null;
  handshakeError: string | null;
  handshakeAt: number;
  handshakePort: number | null;
}

export interface UsbTransportOptions {
  adb: AdbLike;
  pollIntervalMs?: number;
  portFile?: string;
  /** Dapat di-inject untuk test. */
  handshake?: (host: string, port: number) => Promise<HandshakeResponse>;
  onStatus?: (statuses: UsbDeviceStatus[]) => void;
  onReadyDevices?: (devices: UsbReadyDevice[]) => void;
  logger?: Pick<Console, 'warn' | 'error'>;
}

export async function fetchUsbHandshake(host: string, port: number): Promise<HandshakeResponse> {
  const res = await httpsRequest({
    host,
    port,
    method: 'GET',
    path: `${API_PREFIX}/handshake`,
    headers: { Accept: 'application/json', 'X-Protocol-Version': String(PROTOCOL_VERSION) },
    allowUntrusted: true,
    timeoutMs: 4_000,
  });
  const buffer = await readResponseBuffer(res.stream, 256 * 1024);
  if (res.status !== 200) {
    throw new Error(`Handshake gagal (HTTP ${res.status})`);
  }
  let json: unknown;
  try {
    json = JSON.parse(buffer.toString('utf8'));
  } catch {
    throw new Error('Handshake bukan JSON yang valid');
  }
  const parsed = HandshakeResponseSchema.safeParse(json);
  if (!parsed.success) throw new Error('Handshake tidak sesuai protokol');
  return parsed.data;
}

/**
 * Mengelola transport USB lewat ADB forwarding:
 * - polling `adb devices -l`
 * - membaca port server dari file di HP
 * - `adb forward tcp:0 tcp:<remotePort>` agar desktop bisa bicara HTTPS ke 127.0.0.1
 * - handshake tanpa token untuk identitas perangkat, lalu memberi tahu DeviceManager.
 */
export class UsbTransportManager {
  private readonly adb: AdbLike;
  private readonly pollIntervalMs: number;
  private readonly portFile: string;
  private readonly handshakeFn: (host: string, port: number) => Promise<HandshakeResponse>;
  private readonly logger: Pick<Console, 'warn' | 'error'>;
  onStatus?: (statuses: UsbDeviceStatus[]) => void;
  onReadyDevices?: (devices: UsbReadyDevice[]) => void;

  private readonly sessions = new Map<string, UsbSession>();
  private statusList: UsbDeviceStatus[] = [];
  private readyList: UsbReadyDevice[] = [];
  private timer: NodeJS.Timeout | null = null;
  private polling = false;
  private running = false;
  private serverReady = false;

  constructor(options: UsbTransportOptions) {
    this.adb = options.adb;
    this.pollIntervalMs = options.pollIntervalMs ?? 1500;
    this.portFile = options.portFile ?? ANDROID_PORT_FILE;
    this.handshakeFn = options.handshake ?? fetchUsbHandshake;
    this.onStatus = options.onStatus;
    this.onReadyDevices = options.onReadyDevices;
    this.logger = options.logger ?? console;
  }

  getStatuses(): UsbDeviceStatus[] {
    return this.statusList.map((status) => ({ ...status }));
  }

  getReadyDevices(): UsbReadyDevice[] {
    return this.readyList.map((device) => ({ ...device }));
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    void this.ensureServer();
    void this.poll();
    this.timer = setInterval(() => void this.poll(), this.pollIntervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    this.running = false;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    for (const [serial, session] of this.sessions) {
      if (session.forwardOk) void this.adb.removeForward(serial, session.localPort);
    }
    this.sessions.clear();
  }

  private async ensureServer(): Promise<void> {
    try {
      await this.adb.startServer();
      this.serverReady = true;
    } catch (err) {
      this.serverReady = false;
      this.logger.warn('[usb] adb server tidak bisa dijalankan:', errorMessage(err));
    }
  }

  private async destroySession(serial: string): Promise<void> {
    const session = this.sessions.get(serial);
    if (!session) return;
    this.sessions.delete(serial);
    if (session.forwardOk) await this.adb.removeForward(serial, session.localPort);
  }

  private async poll(): Promise<void> {
    if (!this.running || this.polling) return;
    this.polling = true;
    try {
      if (!this.serverReady) await this.ensureServer();
      let devices: AdbDevice[];
      try {
        devices = await this.adb.listDevices();
      } catch (err) {
        this.publishStatuses([]);
        this.publishReady([]);
        return;
      }
      const usbDevices = devices.filter((device) => isUsbAdbDevice(device));
      const presentSerials = new Set(usbDevices.map((device) => device.serial));
      for (const serial of [...this.sessions.keys()]) {
        if (!presentSerials.has(serial)) await this.destroySession(serial);
      }

      const statuses: UsbDeviceStatus[] = [];
      const now = Date.now();
      for (const device of usbDevices) {
        statuses.push(await this.inspectDevice(device, now));
      }

      const ready: UsbReadyDevice[] = [];
      for (const status of statuses) {
        if (status.state !== 'device' || !status.deviceId || status.localPort === null) continue;
        const session = this.sessions.get(status.serial);
        if (!session?.handshake) continue;
        ready.push({
          deviceId: status.deviceId,
          name: session.handshake.deviceName,
          appVersion: session.handshake.appVersion,
          protocolVersion: session.handshake.protocolVersion,
          serial: status.serial,
          host: '127.0.0.1',
          port: status.localPort,
        });
      }

      this.publishStatuses(statuses);
      this.publishReady(ready);
    } catch (err) {
      this.logger.warn('[usb] poll error:', errorMessage(err));
    } finally {
      this.polling = false;
    }
  }

  private async inspectDevice(device: AdbDevice, now: number): Promise<UsbDeviceStatus> {
    const serial = device.serial;
    const model = device.props.model ? device.props.model.replace(/_/g, ' ') : null;
    const base = {
      serial,
      model,
      deviceId: null,
      name: null,
      transportId: device.transportId,
      localPort: null,
    } as const;

    if (device.state === 'unauthorized') {
      return {
        ...base,
        state: 'unauthorized',
        message:
          'Setujui prompt "Izinkan USB debugging" di layar HP. Centang "Selalu izinkan dari komputer ini".',
      };
    }
    if (device.state === 'offline') {
      return {
        ...base,
        state: 'offline',
        message: 'Perangkat offline. Cabut lalu colok ulang kabel USB, atau buka kunci HP.',
      };
    }
    if (device.state === 'no_permission') {
      return {
        ...base,
        state: 'no_permission',
        message: 'Komputer tidak punya izin akses USB ke perangkat ini.',
      };
    }
    if (device.state !== 'device') {
      return {
        ...base,
        state: 'error',
        message: `Status ADB tidak dikenal: ${device.state}`,
      };
    }

    // Sudah authorized. Cari port server aplikasi DroidBridge di HP.
    const remotePort = await this.adb.readServerPort(serial, this.portFile);
    if (!remotePort) {
      await this.destroySession(serial);
      return {
        ...base,
        state: 'waiting_app',
        message:
          'USB debugging aktif. Buka aplikasi DroidBridge di HP dan nyalakan "Koneksi Desktop Aktif".',
      };
    }

    let session = this.sessions.get(serial);
    if (!session || session.remotePort !== remotePort || !session.forwardOk) {
      if (session) await this.destroySession(serial);
      try {
        const localPort = await this.adb.forward(serial, remotePort);
        session = {
          remotePort,
          localPort,
          forwardOk: true,
          handshake: null,
          handshakeError: null,
          handshakeAt: 0,
          handshakePort: null,
        };
        this.sessions.set(serial, session);
      } catch (err) {
        return {
          ...base,
          state: 'error',
          message: `Gagal membuat port forward ADB: ${errorMessage(err)}`,
        };
      }
    }

    const needsHandshake =
      !session.handshake ||
      session.handshakePort !== session.localPort ||
      now - session.handshakeAt > 10_000 ||
      Boolean(session.handshakeError);
    if (needsHandshake) {
      try {
        session.handshake = await this.handshakeFn('127.0.0.1', session.localPort);
        session.handshakeError = null;
      } catch (err) {
        session.handshakeError = errorMessage(err);
      }
      session.handshakeAt = now;
      session.handshakePort = session.localPort;
    }

    if (!session.handshake) {
      return {
        ...base,
        state: 'waiting_app',
        localPort: session.localPort,
        message:
          'Server DroidBridge di HP belum merespons. Pastikan aplikasi terbuka dan "Koneksi Desktop Aktif" menyala.',
      };
    }

    return {
      ...base,
      state: 'device',
      deviceId: session.handshake.deviceId,
      name: session.handshake.deviceName,
      localPort: session.localPort,
      message: 'Terhubung lewat USB — siap untuk transfer cepat.',
    };
  }

  private publishStatuses(statuses: UsbDeviceStatus[]): void {
    const signature = (list: UsbDeviceStatus[]) =>
      JSON.stringify(
        list.map((s) => [s.serial, s.state, s.model, s.message, s.deviceId, s.name, s.localPort]),
      );
    if (signature(statuses) === signature(this.statusList)) return;
    this.statusList = statuses;
    this.onStatus?.(this.getStatuses());
  }

  private publishReady(ready: UsbReadyDevice[]): void {
    const signature = (list: UsbReadyDevice[]) =>
      JSON.stringify(
        [...list]
          .sort((a, b) => a.deviceId.localeCompare(b.deviceId))
          .map((d) => [d.deviceId, d.serial, d.port, d.name]),
      );
    if (signature(ready) === signature(this.readyList)) return;
    this.readyList = ready;
    this.onReadyDevices?.(this.getReadyDevices());
  }
}
