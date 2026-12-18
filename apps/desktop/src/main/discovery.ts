import Bonjour from 'bonjour-service';
import {
  MDNS_SERVICE_PROTOCOL,
  MDNS_SERVICE_TYPE,
  type DiscoveredDevice,
} from '@droidbridge/protocol';

interface MdnsServiceLike {
  name: string;
  host: string;
  port: number;
  addresses?: string[];
  fqdn?: string;
  txt?: Record<string, unknown>;
}

interface BrowserLike {
  on(event: 'up', cb: (service: MdnsServiceLike) => void): void;
  on(event: 'down', cb: (service: MdnsServiceLike) => void): void;
  stop(): void;
  services?: MdnsServiceLike[];
}

interface BonjourLike {
  find(opts: { type: string; protocol: 'tcp' | 'udp' }): BrowserLike;
  destroy(callback?: () => void): void;
}

export class DeviceDiscovery {
  private bonjour: BonjourLike | null = null;
  private browser: BrowserLike | null = null;
  private readonly known = new Map<string, DiscoveredDevice>();
  private listener: ((devices: DiscoveredDevice[]) => void) | null = null;
  private started = false;

  onDevicesChanged(listener: (devices: DiscoveredDevice[]) => void): void {
    this.listener = listener;
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    try {
      const bonjour = new Bonjour() as unknown as BonjourLike;
      this.bonjour = bonjour;
      const browser = bonjour.find({ type: MDNS_SERVICE_TYPE, protocol: MDNS_SERVICE_PROTOCOL });
      this.browser = browser;
      browser.on('up', (service) => this.handleUp(service));
      browser.on('down', (service) => this.handleDown(service));
    } catch (err) {
      console.error('[discovery] Gagal memulai mDNS:', err);
      this.started = false;
    }
  }

  stop(): void {
    this.started = false;
    try {
      this.browser?.stop();
    } catch {
      // abaikan
    }
    try {
      this.bonjour?.destroy();
    } catch {
      // abaikan
    }
    this.browser = null;
    this.bonjour = null;
    this.known.clear();
  }

  current(): DiscoveredDevice[] {
    return [...this.known.values()];
  }

  private handleUp(service: MdnsServiceLike): void {
    const device = mapService(service);
    if (!device) return;
    this.known.set(serviceKey(service), device);
    this.emit();
  }

  private handleDown(service: MdnsServiceLike): void {
    this.known.delete(serviceKey(service));
    this.emit();
  }

  private emit(): void {
    this.listener?.(this.current());
  }
}

function serviceKey(service: MdnsServiceLike): string {
  return service.fqdn ?? `${service.name}.${service.host}:${service.port}`;
}

function txtValue(txt: Record<string, unknown> | undefined, key: string): string | undefined {
  if (!txt) return undefined;
  const raw = txt[key];
  if (typeof raw === 'string') return raw;
  if (Buffer.isBuffer(raw)) return raw.toString('utf8');
  if (raw instanceof Uint8Array) return Buffer.from(raw).toString('utf8');
  if (raw === undefined || raw === null) return undefined;
  return String(raw);
}

export function mapService(service: MdnsServiceLike): DiscoveredDevice | null {
  const id = txtValue(service.txt, 'id');
  const proto = txtValue(service.txt, 'proto');
  if (!id || (proto && proto !== '1')) return null;
  if (!Number.isInteger(service.port) || service.port <= 0) return null;

  const addresses = (service.addresses ?? []).filter((addr) => !addr.includes(':'));
  const host = pickHost(addresses, service.host);
  if (!host) return null;
  const name = txtValue(service.txt, 'name') ?? service.name ?? 'Perangkat Android';
  return {
    id,
    name,
    host,
    port: service.port,
    addresses,
    paired: false,
    transport: 'wifi',
  };
}

function pickHost(addresses: string[], fallbackHost: string | undefined): string | null {
  const ipv4 = addresses.find((addr) => /^\d{1,3}(\.\d{1,3}){3}$/.test(addr) && !addr.startsWith('169.254.'));
  if (ipv4) return ipv4;
  if (fallbackHost) return fallbackHost.replace(/\.$/, '');
  return addresses[0] ?? null;
}
