import type {
  DiscoveredDevice,
  MediaSyncProgress,
  MtpDevice,
  MtpMediaScanProgress,
  PairedDevice,
  TransferProgress,
  UsbDeviceStatus,
} from '@droidbridge/protocol';

export interface AppEvents {
  devicesDiscovered: DiscoveredDevice[];
  usbStatus: UsbDeviceStatus[];
  deviceStatus: PairedDevice;
  mediaSyncProgress: MediaSyncProgress;
  transferProgress: TransferProgress;
  mtpDevices: MtpDevice[];
  mtpMediaScan: MtpMediaScanProgress;
}

type Listener<T> = (payload: T) => void;
type AnyListener = (payload: never) => void;

export class EventBus {
  private readonly listeners = new Map<keyof AppEvents, Set<AnyListener>>();

  on<K extends keyof AppEvents>(event: K, callback: Listener<AppEvents[K]>): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set<AnyListener>();
      this.listeners.set(event, set);
    }
    const listener = callback as unknown as AnyListener;
    set.add(listener);
    return () => {
      set?.delete(listener);
    };
  }

  emit<K extends keyof AppEvents>(event: K, payload: AppEvents[K]): void {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const callback of [...set]) {
      try {
        (callback as unknown as Listener<AppEvents[K]>)(payload);
      } catch (err) {
        console.error(`[events] listener ${String(event)} error:`, err);
      }
    }
  }
}
