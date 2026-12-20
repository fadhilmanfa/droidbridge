import type {
  DeviceInfo,
  FsEntriesResponse,
  FsRootsResponse,
  MediaItem,
  MediaKind,
} from './types.js';

export type TransferJobType = 'import' | 'backup';
export type TransferJobStatus =
  | 'queued'
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'interrupted';

export type TransportKind = 'usb' | 'wifi';

export type UsbDeviceState =
  | 'device'
  | 'unauthorized'
  | 'offline'
  | 'no_permission'
  | 'waiting_app'
  | 'connecting'
  | 'error';

export interface UsbDeviceStatus {
  serial: string;
  state: UsbDeviceState;
  model: string | null;
  message: string;
  deviceId: string | null;
  name: string | null;
  transportId: string | null;
  /** Terisi saat perangkat siap: alamat lokal hasil adb forward. */
  localPort: number | null;
}

export interface DiscoveredDevice {
  id: string;
  name: string;
  host: string;
  port: number;
  addresses: string[];
  paired: boolean;
  transport: TransportKind;
  serial?: string;
}

export interface PairedDevice {
  id: string;
  name: string;
  host: string;
  port: number;
  online: boolean;
  certFingerprint: string;
  lastSeenAt: number | null;
  info: DeviceInfo | null;
  /** Transport yang sedang dipakai; null jika perangkat offline. */
  transport: TransportKind | null;
}

export interface PairInput {
  host: string;
  port: number;
  /** Tidak dipakai lagi: koneksi hanya lewat USB, tanpa kode. */
  code?: string;
  name: string;
}

export interface MediaQueryInput {
  deviceId: string;
  kind?: MediaKind | 'all';
  query?: string;
  offset: number;
  limit: number;
}

export interface MediaQueryResult {
  items: MediaItem[];
  total: number;
  hasMore: boolean;
}

export interface MediaSyncProgress {
  deviceId: string;
  phase: 'start' | 'page' | 'done' | 'error';
  loaded: number;
  message?: string;
}

export interface FsDownloadItem {
  rootId: string;
  docId: string;
  name: string;
}

export interface ImportInput {
  deviceId: string;
  destination: string;
  mediaIds?: string[];
  fsItems?: FsDownloadItem[];
}

export interface StartBackupInput {
  deviceId: string;
  destination: string;
  presets: string[];
  includeSafRootIds?: string[];
}

export interface TransferProgress {
  jobId: string;
  type: TransferJobType;
  deviceId: string;
  label: string;
  status: TransferJobStatus;
  bytesDone: number;
  bytesTotal: number;
  filesTotal: number;
  filesDone: number;
  filesFailed: number;
  currentFile: string | null;
  speedBps: number;
  etaSeconds: number | null;
  error: string | null;
}

export interface BackupHistoryEntry {
  id: string;
  deviceId: string;
  destination: string;
  presets: string[];
  includeSafRootIds: string[];
  status: TransferJobStatus;
  startedAt: number;
  finishedAt: number | null;
  filesTotal: number;
  filesDone: number;
  filesFailed: number;
  bytesTotal: number;
  bytesDone: number;
  error: string | null;
  skippedCount: number;
}

export interface PreviewResult {
  url: string;
  mimeType: string;
  sizeBytes: number;
}

export interface AppSettings {
  defaultBackupDestination: string | null;
  defaultBackupPresets: string[];
  concurrency: number;
}

export interface DesktopApi {
  platform: string;
  version: string;
  devices: {
    list(): Promise<PairedDevice[]>;
    discovered(): Promise<DiscoveredDevice[]>;
    pair(input: PairInput): Promise<PairedDevice>;
    forget(deviceId: string): Promise<void>;
  };
  usb: {
    status(): Promise<UsbDeviceStatus[]>;
  };
  device: {
    getInfo(deviceId: string, refresh?: boolean): Promise<DeviceInfo>;
  };
  media: {
    sync(deviceId: string): Promise<{ total: number }>;
    query(input: MediaQueryInput): Promise<MediaQueryResult>;
    preparePreview(deviceId: string, mediaId: string): Promise<PreviewResult>;
  };
  fs: {
    roots(deviceId: string): Promise<FsRootsResponse>;
    entries(deviceId: string, rootId: string, parentId?: string): Promise<FsEntriesResponse>;
  };
  transfers: {
    import(input: ImportInput): Promise<{ jobId: string }>;
    cancel(jobId: string): Promise<void>;
    listActive(): Promise<TransferProgress[]>;
  };
  backup: {
    start(input: StartBackupInput): Promise<{ jobId: string }>;
    cancel(jobId: string): Promise<void>;
    history(deviceId?: string): Promise<BackupHistoryEntry[]>;
  };
  settings: {
    get(): Promise<AppSettings>;
    update(patch: Partial<AppSettings>): Promise<AppSettings>;
  };
  dialog: {
    chooseFolder(title?: string): Promise<string | null>;
  };
  shell: {
    openPath(path: string): Promise<void>;
  };
  /** Kontrol jendela untuk title bar custom (jendela tanpa bingkai). */
  window: {
    minimize(): Promise<void>;
    toggleMaximize(): Promise<void>;
    close(): Promise<void>;
    isMaximized(): Promise<boolean>;
  };
  onWindowMaximized(cb: (maximized: boolean) => void): () => void;
  onDevicesDiscovered(cb: (devices: DiscoveredDevice[]) => void): () => void;
  onUsbStatus(cb: (statuses: UsbDeviceStatus[]) => void): () => void;
  onDeviceStatus(cb: (device: PairedDevice) => void): () => void;
  onMediaSyncProgress(cb: (progress: MediaSyncProgress) => void): () => void;
  onTransferProgress(cb: (progress: TransferProgress) => void): () => void;
}

export const IPC_INVOKE = {
  devicesList: 'devices:list',
  devicesDiscovered: 'devices:discovered',
  devicesPair: 'devices:pair',
  devicesForget: 'devices:forget',
  usbStatus: 'usb:status',
  deviceInfo: 'device:info',
  mediaSync: 'media:sync',
  mediaQuery: 'media:query',
  mediaPreparePreview: 'media:preparePreview',
  fsRoots: 'fs:roots',
  fsEntries: 'fs:entries',
  transfersImport: 'transfers:import',
  transfersCancel: 'transfers:cancel',
  transfersListActive: 'transfers:listActive',
  backupStart: 'backup:start',
  backupCancel: 'backup:cancel',
  backupHistory: 'backup:history',
  settingsGet: 'settings:get',
  settingsUpdate: 'settings:update',
  dialogChooseFolder: 'dialog:chooseFolder',
  shellOpenPath: 'shell:openPath',
  windowMinimize: 'window:minimize',
  windowToggleMaximize: 'window:toggleMaximize',
  windowClose: 'window:close',
  windowIsMaximized: 'window:isMaximized',
} as const;

export const IPC_EVENTS = {
  windowMaximized: 'event:windowMaximized',
  devicesDiscovered: 'event:devicesDiscovered',
  usbStatus: 'event:usbStatus',
  deviceStatus: 'event:deviceStatus',
  mediaSyncProgress: 'event:mediaSyncProgress',
  transferProgress: 'event:transferProgress',
} as const;

export type IpcInvokeChannel = (typeof IPC_INVOKE)[keyof typeof IPC_INVOKE];
export type IpcEventChannel = (typeof IPC_EVENTS)[keyof typeof IPC_EVENTS];
