import { create } from 'zustand';
import type {
  AppSettings,
  DiscoveredDevice,
  MediaSyncProgress,
  MtpDevice,
  PairedDevice,
  TransferProgress,
  UsbDeviceStatus,
} from '@droidbridge/protocol';
import { api } from './lib/api';

export type TabId = 'gallery' | 'files' | 'info' | 'backup';
export type ToastKind = 'success' | 'error' | 'info';

export interface ToastItem {
  id: string;
  kind: ToastKind;
  message: string;
}

export interface BackgroundTask {
  id: string;
  label: string;
  detail?: string;
  /** Bila ada, kartu proses menampilkan tombol silang untuk membatalkan. */
  onCancel?: () => void;
}

interface AppState {
  devices: PairedDevice[];
  currentDeviceId: string | null;
  discovered: DiscoveredDevice[];
  usbStatuses: UsbDeviceStatus[];
  /** HP dalam mode "Transfer file" (MTP), dipakai bila USB debugging belum aktif. */
  mtpDevices: MtpDevice[];
  activeTab: TabId;
  transfers: Record<string, TransferProgress>;
  transferOrder: string[];
  transferCenterOpen: boolean;
  syncProgress: MediaSyncProgress | null;
  settings: AppSettings | null;
  toasts: ToastItem[];
  ready: boolean;
  tasks: Record<string, BackgroundTask>;
  taskOrder: string[];

  init: () => Promise<void>;
  refreshDevices: () => Promise<PairedDevice[]>;
  setDevices: (devices: PairedDevice[]) => void;
  upsertDevice: (device: PairedDevice) => void;
  setCurrentDeviceId: (deviceId: string | null) => void;
  setDiscovered: (devices: DiscoveredDevice[]) => void;
  setUsbStatus: (statuses: UsbDeviceStatus[]) => void;
  setMtpDevices: (devices: MtpDevice[]) => void;
  setActiveTab: (tab: TabId) => void;
  setTransferCenterOpen: (open: boolean) => void;
  upsertTransfer: (progress: TransferProgress) => void;
  setSyncProgress: (progress: MediaSyncProgress | null) => void;
  setSettings: (settings: AppSettings) => void;
  pushToast: (kind: ToastKind, message: string) => void;
  dismissToast: (id: string) => void;
  beginTask: (task: BackgroundTask) => void;
  endTask: (id: string) => void;
}

const CURRENT_DEVICE_KEY = 'droidbridge.currentDeviceId';

/**
 * Pilih perangkat aktif: pertahankan pilihan sekarang bila masih online,
 * kalau tidak pindah ke HP lain yang online. Bila tidak ada yang online,
 * pilihan lama dipertahankan (App menampilkan layar awal sampai HP terhubung lagi).
 */
function pickCurrentDevice(devices: PairedDevice[], preferredId: string | null): string | null {
  const preferred = devices.find((d) => d.id === preferredId) ?? null;
  if (preferred?.online) return preferred.id;
  const online = devices.find((d) => d.online);
  if (online) return online.id;
  return preferred?.id ?? devices[0]?.id ?? null;
}

export const useAppStore = create<AppState>((set, get) => ({
  devices: [],
  currentDeviceId: null,
  discovered: [],
  usbStatuses: [],
  mtpDevices: [],
  activeTab: 'gallery',
  transfers: {},
  transferOrder: [],
  transferCenterOpen: false,
  syncProgress: null,
  settings: null,
  toasts: [],
  ready: false,
  tasks: {},
  taskOrder: [],

  init: async () => {
    try {
      const [devices, discovered, usbStatuses, settings, active, mtpDevices] = await Promise.all([
        api.devices.list(),
        api.devices.discovered(),
        api.usb.status(),
        api.settings.get(),
        api.transfers.listActive(),
        api.mtp.supported ? api.mtp.devices().catch(() => []) : Promise.resolve([]),
      ]);
      const stored = localStorage.getItem(CURRENT_DEVICE_KEY);
      const currentDeviceId = pickCurrentDevice(devices, stored);
      const transfers: Record<string, TransferProgress> = {};
      const transferOrder: string[] = [];
      for (const job of active) {
        transfers[job.jobId] = job;
        transferOrder.push(job.jobId);
      }
      set({
        devices,
        discovered,
        usbStatuses,
        mtpDevices,
        settings,
        currentDeviceId,
        transfers,
        transferOrder,
        ready: true,
      });
    } catch (err) {
      console.error('init error', err);
      set({ ready: true });
    }
  },

  refreshDevices: async () => {
    const devices = await api.devices.list();
    set((state) => {
      const currentDeviceId = pickCurrentDevice(devices, state.currentDeviceId);
      if (currentDeviceId) localStorage.setItem(CURRENT_DEVICE_KEY, currentDeviceId);
      return { devices, currentDeviceId };
    });
    return devices;
  },

  setDevices: (devices) =>
    set((state) => {
      const currentDeviceId = pickCurrentDevice(devices, state.currentDeviceId);
      if (currentDeviceId) localStorage.setItem(CURRENT_DEVICE_KEY, currentDeviceId);
      return { devices, currentDeviceId };
    }),

  upsertDevice: (device) =>
    set((state) => {
      const exists = state.devices.some((d) => d.id === device.id);
      const devices = exists
        ? state.devices.map((d) => (d.id === device.id ? device : d))
        : [...state.devices, device];
      const currentDeviceId = pickCurrentDevice(devices, state.currentDeviceId);
      if (currentDeviceId === state.currentDeviceId) return { devices };
      if (currentDeviceId) localStorage.setItem(CURRENT_DEVICE_KEY, currentDeviceId);
      return { devices, currentDeviceId, syncProgress: null };
    }),

  setCurrentDeviceId: (deviceId) => {
    if (deviceId) localStorage.setItem(CURRENT_DEVICE_KEY, deviceId);
    else localStorage.removeItem(CURRENT_DEVICE_KEY);
    set({ currentDeviceId: deviceId, syncProgress: null });
  },

  setDiscovered: (discovered) => set({ discovered }),
  setUsbStatus: (usbStatuses) => set({ usbStatuses }),
  setMtpDevices: (mtpDevices) => set({ mtpDevices }),
  setActiveTab: (activeTab) => set({ activeTab }),
  setTransferCenterOpen: (transferCenterOpen) => set({ transferCenterOpen }),

  upsertTransfer: (progress) =>
    set((state) => {
      const exists = Boolean(state.transfers[progress.jobId]);
      const isFinished = ['completed', 'failed', 'cancelled'].includes(progress.status);
      const transfers = { ...state.transfers, [progress.jobId]: progress };
      let transferOrder = exists ? state.transferOrder : [progress.jobId, ...state.transferOrder];
      // Batasi daftar transfer yang disimpan di UI (job lama sudah ada di riwayat backup).
      const finishedIds = transferOrder.filter((id) => {
        const job = transfers[id];
        return job && ['completed', 'failed', 'cancelled', 'interrupted'].includes(job.status);
      });
      const activeIds = transferOrder.filter((id) => !finishedIds.includes(id));
      const keepFinished = new Set(finishedIds.slice(0, 12));
      transferOrder = transferOrder.filter((id) => activeIds.includes(id) || keepFinished.has(id));
      for (const id of Object.keys(transfers)) {
        if (!transferOrder.includes(id)) delete transfers[id];
      }
      const autoOpen = !isFinished && !state.transferCenterOpen ? true : state.transferCenterOpen;
      return { transfers, transferOrder, transferCenterOpen: autoOpen };
    }),

  setSyncProgress: (syncProgress) => set({ syncProgress }),
  setSettings: (settings) => set({ settings }),

  pushToast: (kind, message) => {
    const id = crypto.randomUUID();
    set((state) => ({ toasts: [...state.toasts, { id, kind, message }] }));
    setTimeout(() => get().dismissToast(id), kind === 'error' ? 7000 : 4200);
  },

  dismissToast: (id) => set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) })),

  beginTask: (task) =>
    set((state) => ({
      tasks: { ...state.tasks, [task.id]: task },
      taskOrder: state.taskOrder.includes(task.id) ? state.taskOrder : [...state.taskOrder, task.id],
    })),

  endTask: (id) =>
    set((state) => {
      if (!state.tasks[id]) return state;
      const tasks = { ...state.tasks };
      delete tasks[id];
      return { tasks, taskOrder: state.taskOrder.filter((t) => t !== id) };
    }),
}));

export function useCurrentDevice(): PairedDevice | null {
  return useAppStore((state) => state.devices.find((d) => d.id === state.currentDeviceId) ?? null);
}
