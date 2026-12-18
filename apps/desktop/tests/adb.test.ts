import { describe, expect, it } from 'vitest';
import { isUsbAdbDevice, parseAdbDevices, type AdbDevice, type AdbLike } from '../src/main/adb.js';
import { UsbTransportManager } from '../src/main/usbManager.js';
import type { HandshakeResponse } from '@droidbridge/protocol';

class FakeAdb implements AdbLike {
  devices: AdbDevice[] = [];
  ports = new Map<string, number>();
  forwards: { serial: string; remote: number; local: number }[] = [];
  removed: { serial: string; local: number }[] = [];
  private nextPort = 40000;

  async startServer(): Promise<void> {}
  async listDevices(): Promise<AdbDevice[]> {
    return this.devices;
  }
  async readServerPort(serial: string): Promise<number | null> {
    return this.ports.get(serial) ?? null;
  }
  async forward(serial: string, remotePort: number): Promise<number> {
    const local = this.nextPort++;
    this.forwards.push({ serial, remote: remotePort, local });
    return local;
  }
  async removeForward(serial: string, localPort: number): Promise<void> {
    this.removed.push({ serial, local: localPort });
  }
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 15));

describe('adb parser', () => {
  it('mem-parse output adb devices -l', () => {
    const out = `* daemon not running; starting now at tcp:5037
* daemon started successfully
List of devices attached
R58N123ABC     device usb:1-1 product:beyond1q model:SM_G973F device:beyond1q transport_id:3
192.168.1.20:5555      device product:x model:y device:z transport_id:4
emulator-5554  device product:sdk_gphone model:sdk transport_id:1
ABCDEF         unauthorized usb:1-2 transport_id:5
GHIJKL         offline usb:1-3 transport_id:6
????????????   no permissions (user in plugdev group; are your udev rules wrong?); see [http://developer.android.com/tools/device.html] usb:1-4 transport_id:7
`;
    const devices = parseAdbDevices(out);
    expect(devices.map((d) => [d.serial, d.state])).toEqual([
      ['R58N123ABC', 'device'],
      ['192.168.1.20:5555', 'device'],
      ['emulator-5554', 'device'],
      ['ABCDEF', 'unauthorized'],
      ['GHIJKL', 'offline'],
      ['????????????', 'no_permission'],
    ]);
    expect(devices[0]?.props.model).toBe('SM_G973F');
    expect(devices[0]?.transportId).toBe('3');
  });

  it('memfilter hanya perangkat USB (bukan emulator / adb Wi-Fi)', () => {
    expect(isUsbAdbDevice({ serial: 'R58N123ABC', props: { usb: '1-1' } })).toBe(true);
    expect(isUsbAdbDevice({ serial: 'emulator-5554', props: {} })).toBe(false);
    expect(isUsbAdbDevice({ serial: '192.168.1.20:5555', props: {} })).toBe(false);
    expect(isUsbAdbDevice({ serial: 'adb-R58N-abc._adb-tls-connect._tcp', props: {} })).toBe(false);
  });
});

describe('UsbTransportManager', () => {
  it('menerbitkan status unauthorized, waiting_app, lalu device siap + adb forward', async () => {
    const adb = new FakeAdb();
    adb.devices = [
      { serial: 'USB1', state: 'unauthorized', props: { usb: '1-1', model: 'Pixel_9' }, transportId: '1' },
    ];
    const handshakeCalls: { host: string; port: number }[] = [];
    const handshake = async (host: string, port: number): Promise<HandshakeResponse> => {
      handshakeCalls.push({ host, port });
      return { deviceId: 'dev-1', deviceName: 'Pixel 9', protocolVersion: 1, appVersion: '0.1.0' };
    };
    const manager = new UsbTransportManager({ adb, handshake, pollIntervalMs: 10_000 });
    const statuses: string[] = [];
    let ready: { deviceId: string; port: number; serial: string }[] = [];
    manager.onStatus = (list) => statuses.push(list.map((s) => s.state).join(','));
    manager.onReadyDevices = (list) =>
      (ready = list.map((d) => ({ deviceId: d.deviceId, port: d.port, serial: d.serial })));
    manager.start();
    await flush();
    expect(statuses[statuses.length - 1]).toBe('unauthorized');

    // Sudah authorized tapi aplikasi belum aktif → waiting_app
    adb.devices = [{ serial: 'USB1', state: 'device', props: { usb: '1-1', model: 'Pixel_9' }, transportId: '1' }];
    await (manager as unknown as { poll(): Promise<void> }).poll();
    expect(statuses[statuses.length - 1]).toBe('waiting_app');

    // Aplikasi aktif → port file ada → forward + handshake
    adb.ports.set('USB1', 51234);
    await (manager as unknown as { poll(): Promise<void> }).poll();
    expect(statuses[statuses.length - 1]).toBe('device');
    expect(adb.forwards).toEqual([{ serial: 'USB1', remote: 51234, local: 40000 }]);
    expect(handshakeCalls).toEqual([{ host: '127.0.0.1', port: 40000 }]);
    expect(ready).toEqual([{ deviceId: 'dev-1', port: 40000, serial: 'USB1' }]);
    expect(manager.getStatuses()[0]?.name).toBe('Pixel 9');

    // Poll lagi dengan state sama tidak memicu forward/handshake baru (cache).
    await (manager as unknown as { poll(): Promise<void> }).poll();
    expect(adb.forwards).toHaveLength(1);

    // Kabel dicabut → forward dibersihkan, ready kosong
    adb.devices = [];
    await (manager as unknown as { poll(): Promise<void> }).poll();
    expect(adb.removed).toEqual([{ serial: 'USB1', local: 40000 }]);
    expect(ready).toEqual([]);
    manager.stop();
  });
});
