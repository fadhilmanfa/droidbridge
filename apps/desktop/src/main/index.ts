import { app, BrowserWindow, dialog, ipcMain, Menu, protocol, safeStorage, shell } from 'electron';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { IPC_EVENTS } from '@droidbridge/protocol';
import { AdbClient, adbCandidates, resolveAdbPath } from './adb.js';
import { AppDatabase } from './db.js';
import { DeviceManager } from './deviceManager.js';
import { EventBus } from './events.js';
import { forwardEvents, registerIpc, sendToWindows } from './ipc.js';
import { MediaCache } from './mediaCache.js';
import { MtpManager, mtpHelperCandidates } from './mtpManager.js';
import { createElectronCodec } from './secrets.js';
import { TransferManager } from './transferManager.js';
import { UsbTransportManager } from './usbManager.js';
import { registerWindowControls } from './windowControls.js';

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app-media',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      corsEnabled: true,
    },
  },
]);

let mainWindow: BrowserWindow | null = null;
let db: AppDatabase | null = null;
let devices: DeviceManager | null = null;
let mtp: MtpManager | null = null;
let cleanedUp = false;

const devServerUrl = process.env.VITE_DEV_SERVER_URL;

function createWindow(): BrowserWindow {
  const preloadPath = fileURLToPath(new URL('../preload/index.cjs', import.meta.url));
  const win = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 1040,
    minHeight: 680,
    backgroundColor: '#0b0f1a',
    title: 'DroidBridge',
    show: false,
    // Bingkai bawaan OS disembunyikan; title bar dibuat sendiri di renderer.
    // macOS tetap memakai tombol "lampu lalu lintas" bawaan.
    ...(process.platform === 'darwin'
      ? { titleBarStyle: 'hidden' as const, trafficLightPosition: { x: 14, y: 11 } }
      : { frame: false }),
    autoHideMenuBar: true,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false,
    },
  });

  win.once('ready-to-show', () => win.show());
  const emitMaximized = () => win.webContents.send(IPC_EVENTS.windowMaximized, win.isMaximized());
  win.on('maximize', emitMaximized);
  win.on('unmaximize', emitMaximized);

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, url) => {
    if (devServerUrl && url.startsWith(devServerUrl)) return;
    event.preventDefault();
  });

  if (devServerUrl) {
    void win.loadURL(devServerUrl);
  } else {
    const indexHtml = join(app.getAppPath(), 'dist', 'renderer', 'index.html');
    void win.loadFile(indexHtml);
  }

  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });
  return win;
}

async function initAutoUpdater(): Promise<void> {
  const feedUrl = process.env.DROIDBRIDGE_UPDATE_URL;
  if (!app.isPackaged || !feedUrl) return;
  try {
    const updater = await import('electron-updater');
    const autoUpdater = updater.autoUpdater;
    autoUpdater.setFeedURL({ provider: 'generic', url: feedUrl });
    await autoUpdater.checkForUpdatesAndNotify();
  } catch (err) {
    console.warn('[updater] Gagal memeriksa update:', err);
  }
}

async function bootstrap(): Promise<void> {
  const dataDir = process.env.DROIDBRIDGE_DATA_DIR || app.getPath('userData');
  mkdirSync(dataDir, { recursive: true });

  db = new AppDatabase(join(dataDir, 'droidbridge.db'));
  const codec = createElectronCodec(safeStorage);
  const events = new EventBus();

  const adb = resolveAdbPath(
    adbCandidates({
      envPath: process.env.DROIDBRIDGE_ADB_PATH,
      resourcesPath: process.resourcesPath,
      appPath: app.getAppPath(),
    }),
  );
  const adbClient = new AdbClient(adb.command, adb.source);
  const usb = new UsbTransportManager({ adb: adbClient });

  devices = new DeviceManager({
    db,
    codec,
    events,
    cacheDir: join(dataDir, 'cache'),
    usb,
  });
  const transfers = new TransferManager({ db, devices, events });
  const mediaCache = new MediaCache(db, devices);
  mtp = new MtpManager({
    helperCandidates: mtpHelperCandidates({ resourcesPath: process.resourcesPath, appRoot: app.getAppPath() }),
    events,
    thumbDir: join(devices.thumbDir, 'mtp'),
    previewDir: join(devices.previewDir, 'mtp'),
    db,
  });

  protocol.handle('app-media', mediaCache.handleRequest);

  registerIpc({
    ipcMain,
    dialog,
    shell,
    db,
    devices,
    transfers,
    getUsbStatuses: () => usb.getStatuses(),
    mtp,
  });
  registerWindowControls(ipcMain);
  ipcMain.on('app:meta', (event) => {
    event.returnValue = { platform: process.platform, version: app.getVersion(), mtpSupported: mtp?.supported ?? false };
  });

  forwardEvents(events, (channel, payload) => {
    sendToWindows(BrowserWindow.getAllWindows(), channel, payload);
  });

  Menu.setApplicationMenu(null);
  mainWindow = createWindow();
  devices.initialize();
  mtp.start();
  void initAutoUpdater();
}

function cleanup(): void {
  if (cleanedUp) return;
  cleanedUp = true;
  try {
    devices?.shutdown();
    mtp?.stop();
  } catch {
    // abaikan
  }
  try {
    db?.close();
  } catch {
    // abaikan
  }
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.setAppUserModelId('com.droidbridge.app');

  void app.whenReady().then(async () => {
    if (!existsSync(app.getAppPath())) return;
    try {
      await bootstrap();
    } catch (err) {
      dialog.showErrorBox('DroidBridge gagal dimulai', err instanceof Error ? err.message : String(err));
      app.quit();
    }

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0 && db && devices) {
        mainWindow = createWindow();
      }
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  app.on('before-quit', cleanup);
}
