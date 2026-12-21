import { contextBridge, ipcRenderer } from 'electron';
import type {
  BackupHistoryEntry,
  DesktopApi,
  DiscoveredDevice,
  MediaSyncProgress,
  MtpDevice,
  MtpMediaScanProgress,
  PairedDevice,
  TransferProgress,
  UsbDeviceStatus,
} from '@droidbridge/protocol';

const meta = ipcRenderer.sendSync('app:meta') as { platform?: string; version?: string; mtpSupported?: boolean };

function subscribe<T>(channel: string, callback: (payload: T) => void): () => void {
  const listener = (_event: Electron.IpcRendererEvent, payload: T) => {
    callback(payload);
  };
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

const api: DesktopApi = {
  platform: meta.platform ?? 'unknown',
  version: meta.version ?? '0.0.0',
  devices: {
    list: () => ipcRenderer.invoke('devices:list'),
    discovered: () => ipcRenderer.invoke('devices:discovered'),
    pair: (input) => ipcRenderer.invoke('devices:pair', input),
    forget: (deviceId) => ipcRenderer.invoke('devices:forget', { deviceId }),
  },
  usb: {
    status: () => ipcRenderer.invoke('usb:status'),
  },
  device: {
    getInfo: (deviceId, refresh) => ipcRenderer.invoke('device:info', { deviceId, refresh }),
  },
  media: {
    sync: (deviceId) => ipcRenderer.invoke('media:sync', { deviceId }),
    query: (input) => ipcRenderer.invoke('media:query', input),
    preparePreview: (deviceId, mediaId) => ipcRenderer.invoke('media:preparePreview', { deviceId, mediaId }),
    delete: (deviceId, mediaIds) => ipcRenderer.invoke('media:delete', { deviceId, mediaIds }),
  },
  fs: {
    roots: (deviceId) => ipcRenderer.invoke('fs:roots', { deviceId }),
    entries: (deviceId, rootId, parentId) => ipcRenderer.invoke('fs:entries', { deviceId, rootId, parentId }),
    delete: (deviceId, rootId, docIds) => ipcRenderer.invoke('fs:delete', { deviceId, rootId, docIds }),
  },
  transfers: {
    import: (input) => ipcRenderer.invoke('transfers:import', input),
    cancel: (jobId) => ipcRenderer.invoke('transfers:cancel', { jobId }),
    listActive: () => ipcRenderer.invoke('transfers:listActive'),
  },
  backup: {
    start: (input) => ipcRenderer.invoke('backup:start', input),
    cancel: (jobId) => ipcRenderer.invoke('backup:cancel', { jobId }),
    history: (deviceId) => ipcRenderer.invoke('backup:history', { deviceId }),
  },
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    update: (patch) => ipcRenderer.invoke('settings:update', patch),
  },
  dialog: {
    chooseFolder: (title) => ipcRenderer.invoke('dialog:chooseFolder', { title }),
  },
  shell: {
    openPath: (path) => ipcRenderer.invoke('shell:openPath', { path }),
  },
  window: {
    minimize: () => ipcRenderer.invoke('window:minimize'),
    toggleMaximize: () => ipcRenderer.invoke('window:toggleMaximize'),
    close: () => ipcRenderer.invoke('window:close'),
    isMaximized: () => ipcRenderer.invoke('window:isMaximized'),
  },
  mtp: {
    supported: meta.mtpSupported ?? false,
    devices: () => ipcRenderer.invoke('mtp:devices'),
    list: (id) => ipcRenderer.invoke('mtp:list', { id }),
    import: (input) => ipcRenderer.invoke('mtp:import', input),
    cancel: (jobId) => ipcRenderer.invoke('mtp:cancel', { jobId }),
    thumbnail: (id, modified) => ipcRenderer.invoke('mtp:thumbnail', { id, modified }),
    cancelThumbnails: () => ipcRenderer.invoke('mtp:cancelThumbnails'),
    preview: (id, name, size) => ipcRenderer.invoke('mtp:preview', { id, name, size }),
    scanMedia: (scanId, deviceId) => ipcRenderer.invoke('mtp:scanMedia', { scanId, deviceId }),
    cancelScan: (scanId) => ipcRenderer.invoke('mtp:cancelScan', { scanId }),
    info: (deviceId) => ipcRenderer.invoke('mtp:info', { deviceId }),
    startBackup: (input) => ipcRenderer.invoke('mtp:startBackup', input),
    delete: (ids) => ipcRenderer.invoke('mtp:delete', { ids }),
  },
  onMtpDevices: (cb) => subscribe<MtpDevice[]>('event:mtpDevices', cb),
  onMtpMediaScan: (cb) => subscribe<MtpMediaScanProgress>('event:mtpMediaScan', cb),
  onWindowMaximized: (cb) => subscribe<boolean>('event:windowMaximized', cb),
  onDevicesDiscovered: (cb) => subscribe<DiscoveredDevice[]>('event:devicesDiscovered', cb),
  onUsbStatus: (cb) => subscribe<UsbDeviceStatus[]>('event:usbStatus', cb),
  onDeviceStatus: (cb) => subscribe<PairedDevice>('event:deviceStatus', cb),
  onMediaSyncProgress: (cb) => subscribe<MediaSyncProgress>('event:mediaSyncProgress', cb),
  onTransferProgress: (cb) => subscribe<TransferProgress>('event:transferProgress', cb),
};

contextBridge.exposeInMainWorld('droidbridge', api);
