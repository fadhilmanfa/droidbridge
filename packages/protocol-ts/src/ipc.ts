import type {
  DeleteResult,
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

/** HP yang terbaca lewat mode "Transfer file" (MTP), tanpa USB debugging. Khusus Windows. */
export interface MtpDevice {
  /** Parsing name Shell Windows untuk perangkat ini. */
  id: string;
  name: string;
}

export interface MtpEntry {
  id: string;
  name: string;
  isFolder: boolean;
  /** Ukuran dalam byte; null bila tidak diketahui (folder atau HP tidak melaporkannya). */
  size: number | null;
  /** Waktu diubah (epoch ms); null bila tidak diketahui. */
  modified: number | null;
  /** Waktu dibuat (epoch ms); null bila tidak diketahui. */
  created: number | null;
}

/** Foto/video hasil pemindaian galeri MTP; `folder` = path tampilan, mis. "Penyimpanan internal/DCIM/Camera". */
export interface MtpMediaItem extends MtpEntry {
  folder: string;
}

/** Potongan hasil pemindaian galeri MTP, dikirim bertahap selama pemindaian berjalan. */
export interface MtpMediaScanProgress {
  scanId: string;
  items: MtpMediaItem[];
  /** Jumlah penyimpanan di HP; 0 berarti mode USB masih "Hanya mengisi daya". Null bila belum diketahui. */
  storages: number | null;
  /** Folder yang sedang dibaca. */
  folder: string | null;
}

/** Info HP yang bisa dibaca lewat MTP (properti WPD dari Windows). Versi Android tidak tersedia. */
export interface MtpDeviceInfo {
  name: string;
  manufacturer: string | null;
  model: string | null;
  serial: string | null;
  firmware: string | null;
  protocol: string | null;
  /** 0–100; null bila HP tidak melaporkannya. */
  batteryLevel: number | null;
  powerSource: 'battery' | 'external' | null;
  storages: { name: string; fileSystem: string | null; capacityBytes: number | null; freeBytes: number | null }[];
}

export interface MtpBackupInput {
  deviceId: string;
  deviceName: string;
  destination: string;
  /** ID dari MEDIA_BACKUP_PRESETS. */
  presets: string[];
}

export interface MtpImportInput {
  deviceId: string;
  deviceName: string;
  items: MtpEntry[];
  destination: string;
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
    delete(deviceId: string, mediaIds: string[]): Promise<DeleteResult>;
  };
  fs: {
    roots(deviceId: string): Promise<FsRootsResponse>;
    entries(deviceId: string, rootId: string, parentId?: string): Promise<FsEntriesResponse>;
    delete(deviceId: string, rootId: string, docIds: string[]): Promise<DeleteResult>;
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
  /** Mode dasar lewat MTP (tanpa USB debugging). `supported` false di luar Windows. */
  mtp: {
    supported: boolean;
    devices(): Promise<MtpDevice[]>;
    list(id: string): Promise<MtpEntry[]>;
    import(input: MtpImportInput): Promise<{ jobId: string }>;
    /** Thumbnail (data URL JPEG) dari Windows; null bila file tidak punya thumbnail. */
    thumbnail(id: string, modified: number | null): Promise<string | null>;
    /** Batalkan thumbnail yang masih mengantre (mis. saat pindah folder). */
    cancelThumbnails(): Promise<void>;
    /** Salin file ke cache sementara agar bisa ditampilkan penuh (gambar/video). */
    preview(id: string, name: string, size: number | null): Promise<PreviewResult>;
    cancel(jobId: string): Promise<void>;
    /** Pindai foto & video (DCIM, Pictures, Movies); hasil dikirim bertahap lewat onMtpMediaScan. */
    scanMedia(scanId: string, deviceId: string): Promise<{ total: number; storages: number }>;
    cancelScan(scanId: string): Promise<void>;
    info(deviceId: string): Promise<MtpDeviceInfo>;
    /** Backup bertahap (hanya file baru/berubah); riwayat lewat backup.history(deviceId), batal lewat backup.cancel. */
    startBackup(input: MtpBackupInput): Promise<{ jobId: string }>;
    /** Hapus file/folder di HP lewat Windows Shell (IFileOperation). */
    delete(ids: string[]): Promise<DeleteResult>;
  };
  onMtpDevices(cb: (devices: MtpDevice[]) => void): () => void;
  onMtpMediaScan(cb: (progress: MtpMediaScanProgress) => void): () => void;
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
  mediaDelete: 'media:delete',
  fsRoots: 'fs:roots',
  fsEntries: 'fs:entries',
  fsDelete: 'fs:delete',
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
  mtpDevices: 'mtp:devices',
  mtpList: 'mtp:list',
  mtpImport: 'mtp:import',
  mtpCancel: 'mtp:cancel',
  mtpThumbnail: 'mtp:thumbnail',
  mtpCancelThumbnails: 'mtp:cancelThumbnails',
  mtpPreview: 'mtp:preview',
  mtpScanMedia: 'mtp:scanMedia',
  mtpCancelScan: 'mtp:cancelScan',
  mtpInfo: 'mtp:info',
  mtpStartBackup: 'mtp:startBackup',
  mtpDelete: 'mtp:delete',
} as const;

export const IPC_EVENTS = {
  windowMaximized: 'event:windowMaximized',
  mtpDevices: 'event:mtpDevices',
  mtpMediaScan: 'event:mtpMediaScan',
  devicesDiscovered: 'event:devicesDiscovered',
  usbStatus: 'event:usbStatus',
  deviceStatus: 'event:deviceStatus',
  mediaSyncProgress: 'event:mediaSyncProgress',
  transferProgress: 'event:transferProgress',
} as const;

export type IpcInvokeChannel = (typeof IPC_INVOKE)[keyof typeof IPC_INVOKE];
export type IpcEventChannel = (typeof IPC_EVENTS)[keyof typeof IPC_EVENTS];
