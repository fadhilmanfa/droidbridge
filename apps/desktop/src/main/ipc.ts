import type { BrowserWindow, Dialog, IpcMain, Shell } from 'electron';
import { z } from 'zod';
import type { MtpManager } from './mtpManager.js';
import { IPC_EVENTS, IPC_INVOKE, type AppSettings, type UsbDeviceStatus } from '@droidbridge/protocol';
import type { AppDatabase } from './db.js';
import type { DeviceManager } from './deviceManager.js';
import { errorMessage } from './errors.js';
import type { EventBus } from './events.js';
import type { TransferManager } from './transferManager.js';

export interface IpcDependencies {
  ipcMain: IpcMain;
  dialog: Dialog;
  shell: Shell;
  db: AppDatabase;
  devices: DeviceManager;
  transfers: TransferManager;
  getUsbStatuses: () => UsbDeviceStatus[];
  mtp: MtpManager;
}

const deviceIdObject = z.object({ deviceId: z.string().min(1) });

const pairSchema = z.object({
  host: z.string().trim().min(1),
  port: z.number().int().min(1).max(65535),
  // Tidak dipakai lagi (koneksi hanya lewat USB, tanpa kode).
  code: z.string().optional(),
  name: z.string().trim().min(1).max(120),
});

const infoSchema = z.object({
  deviceId: z.string().min(1),
  refresh: z.boolean().optional(),
});

const mediaQuerySchema = z.object({
  deviceId: z.string().min(1),
  kind: z.enum(['all', 'image', 'video', 'audio']).optional(),
  query: z.string().max(200).optional(),
  offset: z.number().int().min(0),
  limit: z.number().int().min(1).max(500),
});

const previewSchema = z.object({
  deviceId: z.string().min(1),
  mediaId: z.string().min(1),
});

const fsEntriesSchema = z.object({
  deviceId: z.string().min(1),
  rootId: z.string().min(1),
  parentId: z.string().optional(),
});

const mediaDeleteSchema = z.object({
  deviceId: z.string().min(1),
  mediaIds: z.array(z.string().min(1)).min(1).max(10_000),
});

const fsDeleteSchema = z.object({
  deviceId: z.string().min(1),
  rootId: z.string().min(1),
  docIds: z.array(z.string().min(1)).min(1).max(10_000),
});

const importSchema = z
  .object({
    deviceId: z.string().min(1),
    destination: z.string().min(1),
    mediaIds: z.array(z.string().min(1)).optional(),
    fsItems: z
      .array(
        z.object({
          rootId: z.string().min(1),
          docId: z.string().min(1),
          name: z.string().min(1),
        }),
      )
      .optional(),
  })
  .refine((val) => (val.mediaIds?.length ?? 0) + (val.fsItems?.length ?? 0) > 0, {
    message: 'Pilih minimal satu file',
  });

const startBackupSchema = z.object({
  deviceId: z.string().min(1),
  destination: z.string().min(1),
  presets: z.array(z.string()),
  includeSafRootIds: z.array(z.string()).optional(),
});

const cancelSchema = z.object({ jobId: z.string().min(1) });

const historySchema = z.object({ deviceId: z.string().optional() }).optional();

const settingsUpdateSchema = z.object({
  defaultBackupDestination: z.string().nullable().optional(),
  defaultBackupPresets: z.array(z.string()).optional(),
  concurrency: z.number().int().min(1).max(8).optional(),
});

const chooseFolderSchema = z.object({ title: z.string().max(120).optional() }).optional();

const openPathSchema = z.object({ path: z.string().min(1) });

export function registerIpc(deps: IpcDependencies): void {
  const { ipcMain, dialog, shell, db, devices, transfers } = deps;

  const handle = <TInput, TResult>(
    channel: string,
    schema: z.ZodType<TInput> | null,
    fn: (input: TInput) => Promise<TResult> | TResult,
  ): void => {
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, async (_event, raw: unknown) => {
      try {
        const input = schema ? schema.parse(raw ?? {}) : (undefined as TInput);
        return await fn(input);
      } catch (err) {
        if (err instanceof z.ZodError) {
          const issue = err.issues[0];
          throw new Error(`Input tidak valid (${issue?.path.join('.') ?? '?'}): ${issue?.message ?? 'invalid'}`);
        }
        throw new Error(errorMessage(err));
      }
    });
  };

  handle(IPC_INVOKE.devicesList, null, () => devices.listDevices());
  handle(IPC_INVOKE.devicesDiscovered, null, () => devices.getDiscovered());
  handle(IPC_INVOKE.devicesPair, pairSchema, (input) => devices.pair(input));
  handle(IPC_INVOKE.devicesForget, deviceIdObject, (input) => {
    devices.forgetDevice(input.deviceId);
    return { ok: true };
  });
  handle(IPC_INVOKE.usbStatus, null, () => deps.getUsbStatuses());
  handle(IPC_INVOKE.deviceInfo, infoSchema, (input) => devices.getInfo(input.deviceId, input.refresh ?? false));
  handle(IPC_INVOKE.mediaSync, deviceIdObject, (input) => devices.syncMedia(input.deviceId));
  handle(IPC_INVOKE.mediaQuery, mediaQuerySchema, (input) => devices.queryMedia(input));
  handle(IPC_INVOKE.mediaPreparePreview, previewSchema, (input) =>
    devices.preparePreview(input.deviceId, input.mediaId),
  );
  handle(IPC_INVOKE.mediaDelete, mediaDeleteSchema, (input) =>
    devices.deleteMedia(input.deviceId, input.mediaIds),
  );
  handle(IPC_INVOKE.fsRoots, deviceIdObject, (input) => devices.getFsRoots(input.deviceId));
  handle(IPC_INVOKE.fsEntries, fsEntriesSchema, (input) =>
    devices.getFsEntries(input.deviceId, input.rootId, input.parentId),
  );
  handle(IPC_INVOKE.fsDelete, fsDeleteSchema, (input) =>
    devices.deleteFsEntries(input.deviceId, input.rootId, input.docIds),
  );

  handle(IPC_INVOKE.transfersImport, importSchema, (input) => transfers.importItems(input));
  handle(IPC_INVOKE.transfersCancel, cancelSchema, (input) => {
    transfers.cancelJob(input.jobId);
    deps.mtp.cancel(input.jobId);
    return { ok: true };
  });
  handle(IPC_INVOKE.transfersListActive, null, () => transfers.listActive());

  handle(IPC_INVOKE.backupStart, startBackupSchema, (input) =>
    transfers.startBackup({
      deviceId: input.deviceId,
      destination: input.destination,
      presets: input.presets,
      includeSafRootIds: input.includeSafRootIds ?? [],
    }),
  );
  handle(IPC_INVOKE.backupCancel, cancelSchema, (input) => {
    transfers.cancelJob(input.jobId);
    deps.mtp.cancel(input.jobId);
    return { ok: true };
  });
  handle(IPC_INVOKE.backupHistory, historySchema, (input) => transfers.history(input?.deviceId));

  handle(IPC_INVOKE.settingsGet, null, () => db.getAppSettings());
  handle(IPC_INVOKE.settingsUpdate, settingsUpdateSchema, (input) => db.updateAppSettings(input as Partial<AppSettings>));

  handle(IPC_INVOKE.dialogChooseFolder, chooseFolderSchema, async (input) => {
    const result = await dialog.showOpenDialog({
      title: input?.title ?? 'Pilih folder',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0] ?? null;
  });

  const mtpEntrySchema = z.object({
    id: z.string().min(1),
    name: z.string(),
    isFolder: z.boolean(),
    size: z.number().nullable(),
    modified: z.number().nullable(),
    created: z.number().nullable(),
  });
  handle(IPC_INVOKE.mtpDevices, null, () => deps.mtp.getDevices());
  handle(IPC_INVOKE.mtpList, z.object({ id: z.string().min(1) }), (input) => deps.mtp.list(input.id));
  handle(
    IPC_INVOKE.mtpImport,
    z.object({
      deviceId: z.string().min(1),
      deviceName: z.string(),
      items: z.array(mtpEntrySchema).min(1).max(10_000),
      destination: z.string().min(1),
    }),
    (input) => deps.mtp.startImport(input),
  );
  handle(
    IPC_INVOKE.mtpThumbnail,
    z.object({ id: z.string().min(1), modified: z.number().nullable() }),
    (input) => deps.mtp.thumbnail(input.id, input.modified),
  );
  handle(IPC_INVOKE.mtpCancelThumbnails, null, () => {
    deps.mtp.cancelThumbnails();
  });
  handle(
    IPC_INVOKE.mtpPreview,
    z.object({ id: z.string().min(1), name: z.string().min(1), size: z.number().nullable() }),
    (input) => deps.mtp.preview(input.id, input.name, input.size),
  );
  handle(
    IPC_INVOKE.mtpScanMedia,
    z.object({ scanId: z.string().min(1).max(64), deviceId: z.string().min(1) }),
    (input) => deps.mtp.scanMedia(input.scanId, input.deviceId),
  );
  handle(IPC_INVOKE.mtpInfo, z.object({ deviceId: z.string().min(1) }), (input) => deps.mtp.info(input.deviceId));
  handle(
    IPC_INVOKE.mtpStartBackup,
    z.object({
      deviceId: z.string().min(1),
      deviceName: z.string().min(1).max(200),
      destination: z.string().min(1),
      presets: z.array(z.string().min(1).max(40)).min(1).max(20),
    }),
    (input) => deps.mtp.startBackup(input),
  );
  handle(IPC_INVOKE.mtpCancelScan, z.object({ scanId: z.string().min(1).max(64) }), (input) => {
    deps.mtp.cancelScan(input.scanId);
    return { ok: true };
  });
  handle(IPC_INVOKE.mtpCancel, z.object({ jobId: z.string().min(1) }), (input) => {
    deps.mtp.cancel(input.jobId);
    return { ok: true };
  });
  handle(
    IPC_INVOKE.mtpDelete,
    z.object({ ids: z.array(z.string().min(1)).min(1).max(10_000) }),
    (input) => deps.mtp.deleteItems(input.ids),
  );

  handle(IPC_INVOKE.shellOpenPath, openPathSchema, async (input) => {
    const err = await shell.openPath(input.path);
    if (err) throw new Error(err);
    return { ok: true };
  });
}

export function forwardEvents(events: EventBus, send: (channel: string, payload: unknown) => void): () => void {
  const unsubscribers = [
    events.on('devicesDiscovered', (payload) => send(IPC_EVENTS.devicesDiscovered, payload)),
    events.on('usbStatus', (payload) => send(IPC_EVENTS.usbStatus, payload)),
    events.on('deviceStatus', (payload) => send(IPC_EVENTS.deviceStatus, payload)),
    events.on('mediaSyncProgress', (payload) => send(IPC_EVENTS.mediaSyncProgress, payload)),
    events.on('transferProgress', (payload) => send(IPC_EVENTS.transferProgress, payload)),
    events.on('mtpDevices', (payload) => send(IPC_EVENTS.mtpDevices, payload)),
    events.on('mtpMediaScan', (payload) => send(IPC_EVENTS.mtpMediaScan, payload)),
  ];
  return () => unsubscribers.forEach((unsub) => unsub());
}

export function sendToWindows(windows: BrowserWindow[], channel: string, payload: unknown): void {
  for (const win of windows) {
    if (!win.isDestroyed()) win.webContents.send(channel, payload);
  }
}
