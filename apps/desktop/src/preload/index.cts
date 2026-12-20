import { contextBridge, ipcRenderer } from 'electron';
import type {
  BackupHistoryEntry,
  DesktopApi,
  DiscoveredDevice,
  MediaSyncProgress,
  PairedDevice,
  TransferProgress,
  UsbDeviceStatus,
} from '@droidbridge/protocol';

const meta = ipcRenderer.sendSync('app:meta') as { platform?: string; version?: string };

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
  },
  fs: {
    roots: (deviceId) => ipcRenderer.invoke('fs:roots', { deviceId }),
    entries: (deviceId, rootId, parentId) => ipcRenderer.invoke('fs:entries', { deviceId, rootId, parentId }),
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
  onWindowMaximized: (cb) => subscribe<boolean>('event:windowMaximized', cb),
  onDevicesDiscovered: (cb) => subscribe<DiscoveredDevice[]>('event:devicesDiscovered', cb),
  onUsbStatus: (cb) => subscribe<UsbDeviceStatus[]>('event:usbStatus', cb),
  onDeviceStatus: (cb) => subscribe<PairedDevice>('event:deviceStatus', cb),
  onMediaSyncProgress: (cb) => subscribe<MediaSyncProgress>('event:mediaSyncProgress', cb),
  onTransferProgress: (cb) => subscribe<TransferProgress>('event:transferProgress', cb),
};

contextBridge.exposeInMainWorld('droidbridge', api);
