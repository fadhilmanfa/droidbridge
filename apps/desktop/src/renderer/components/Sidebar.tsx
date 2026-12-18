import { ArchiveRestore, ArrowDownUp, ChevronDown, FolderOpen, Images, Plus, Smartphone, Waypoints } from 'lucide-react';
import type { TabId } from '../store';
import { useAppStore, useCurrentDevice } from '../store';
import { api } from '../lib/api';
import { clsx, formatBytes } from '../lib/format';
import { StatusDot } from './ui';

const NAV_ITEMS: { id: TabId; label: string; icon: typeof Images }[] = [
  { id: 'gallery', label: 'Galeri', icon: Images },
  { id: 'files', label: 'File', icon: FolderOpen },
  { id: 'backup', label: 'Backup', icon: ArchiveRestore },
  { id: 'info', label: 'Info perangkat', icon: Smartphone },
];

export function Sidebar() {
  const devices = useAppStore((state) => state.devices);
  const currentDeviceId = useAppStore((state) => state.currentDeviceId);
  const activeTab = useAppStore((state) => state.activeTab);
  const transfers = useAppStore((state) => state.transfers);
  const transferCenterOpen = useAppStore((state) => state.transferCenterOpen);
  const setActiveTab = useAppStore((state) => state.setActiveTab);
  const setCurrentDeviceId = useAppStore((state) => state.setCurrentDeviceId);
  const setPairingOpen = useAppStore((state) => state.setPairingOpen);
  const setTransferCenterOpen = useAppStore((state) => state.setTransferCenterOpen);
  const device = useCurrentDevice();

  const activeJobs = Object.values(transfers).filter((t) =>
    ['queued', 'running'].includes(t.status),
  ).length;

  const storageUsed =
    device?.info ? Math.max(0, device.info.storageTotalBytes - device.info.storageFreeBytes) : 0;
  const storageRatio = device?.info?.storageTotalBytes
    ? storageUsed / device.info.storageTotalBytes
    : 0;

  const connection = device
    ? device.online
      ? device.transport === 'usb'
        ? { label: 'USB', tone: 'info' as const }
        : { label: 'Wi-Fi', tone: 'success' as const }
      : { label: 'Offline', tone: 'warning' as const }
    : null;

  return (
    <aside className="flex h-full w-[232px] shrink-0 flex-col border-r border-white/[0.05] bg-[#0b0b0d]">
      <div className="flex items-center gap-2 px-5 pb-6 pt-6">
        <Waypoints className="h-4 w-4 text-indigo-400" strokeWidth={2.4} />
        <span className="text-sm font-semibold tracking-tight text-zinc-100">DroidBridge</span>
      </div>

      <div className="px-3">
        {devices.length > 0 ? (
          <>
            <div className="relative">
              <select
                value={currentDeviceId ?? ''}
                onChange={(event) => {
                  if (event.target.value) setCurrentDeviceId(event.target.value);
                }}
                className="h-9 w-full cursor-pointer appearance-none truncate rounded-md bg-transparent pl-2 pr-7 text-[13px] font-medium text-zinc-100 outline-none transition-colors hover:bg-white/[0.04] focus-visible:bg-white/[0.04]"
              >
                {devices.map((item) => (
                  <option key={item.id} value={item.id} className="bg-zinc-900">
                    {item.name}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
            </div>

            {device && connection && (
              <div className="px-2 pb-1">
                <div className="flex items-center gap-1.5 text-xs text-zinc-500">
                  <StatusDot tone={connection.tone} />
                  <span className="truncate">
                    {connection.label}
                    {device.info ? ` · ${device.info.batteryLevel}%${device.info.isCharging ? ' ⚡' : ''}` : ''}
                  </span>
                </div>
                {device.info && (
                  <div className="mt-2.5">
                    <div className="h-[3px] w-full overflow-hidden rounded-full bg-white/[0.06]">
                      <div
                        className={clsx(
                          'h-full rounded-full',
                          storageRatio > 0.9 ? 'bg-rose-400' : storageRatio > 0.75 ? 'bg-amber-400' : 'bg-zinc-400',
                        )}
                        style={{ width: `${Math.min(100, Math.max(2, storageRatio * 100))}%` }}
                      />
                    </div>
                    <p className="mt-1.5 truncate text-[11px] text-zinc-600">
                      {formatBytes(device.info.storageFreeBytes)} bebas dari {formatBytes(device.info.storageTotalBytes)}
                    </p>
                  </div>
                )}
              </div>
            )}
          </>
        ) : (
          <p className="px-2 text-xs leading-relaxed text-zinc-500">Belum ada perangkat terpasang.</p>
        )}

        <button
          type="button"
          onClick={() => setPairingOpen(true)}
          className="mt-2 flex h-8 w-full items-center gap-2 rounded-md px-2 text-xs text-zinc-500 transition-colors hover:bg-white/[0.04] hover:text-zinc-200"
        >
          <Plus className="h-3.5 w-3.5" />
          {devices.length > 0 ? 'Tambah perangkat' : 'Pairing perangkat'}
        </button>
      </div>

      <nav className="mt-6 flex-1 space-y-0.5 overflow-y-auto px-3">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={clsx(
                'flex h-8 w-full items-center gap-2.5 rounded-md px-2 text-left text-[13px] transition-colors',
                active
                  ? 'bg-white/[0.07] font-medium text-zinc-50'
                  : 'text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-100',
              )}
            >
              <Icon
                className={clsx('h-4 w-4 shrink-0', active ? 'text-zinc-200' : 'text-zinc-500')}
                strokeWidth={1.8}
              />
              {item.label}
            </button>
          );
        })}
      </nav>

      <div className="px-3 pb-4">
        <button
          type="button"
          onClick={() => setTransferCenterOpen(!transferCenterOpen)}
          className={clsx(
            'flex h-8 w-full items-center justify-between rounded-md px-2 text-[13px] transition-colors',
            transferCenterOpen
              ? 'bg-white/[0.07] text-zinc-50'
              : 'text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-100',
          )}
        >
          <span className="flex items-center gap-2.5">
            <ArrowDownUp className="h-4 w-4 text-zinc-500" strokeWidth={1.8} />
            Transfer
          </span>
          {activeJobs > 0 && (
            <span className="flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-indigo-400 px-1.5 text-[10px] font-semibold text-zinc-950">
              {activeJobs}
            </span>
          )}
        </button>
        <div className="mt-3 px-2 text-[10px] text-zinc-700">
          v{api.version} · {api.platform === 'darwin' ? 'macOS' : api.platform === 'win32' ? 'Windows' : api.platform}
        </div>
      </div>
    </aside>
  );
}
