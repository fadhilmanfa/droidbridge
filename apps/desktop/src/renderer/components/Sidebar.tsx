import { useEffect, useRef, type ForwardRefExoticComponent, type RefAttributes } from 'react';
import {
  ArrowDownUp,
  Battery,
  BatteryCharging,
  BatteryFull,
  BatteryLow,
  BatteryMedium,
  ChevronsUpDown,
  CircleAlert,
  Smartphone,
  Usb,
} from 'lucide-react';
import type { TabId } from '../store';
import { useAppStore, useCurrentDevice } from '../store';
import { api } from '../lib/api';
import { Tooltip } from './ui';
import { clsx, formatBytes } from '../lib/format';
import { ArchiveIcon, FolderOpenIcon, ImageIcon, SmartphoneIcon } from '@animateicons/react/lucide';

/** Ikon beranimasi dari AnimateIcons (animateicons.in): dipicu lewat ref (saat diklik), bukan saat hover. */
interface AnimatedIconHandle {
  startAnimation: () => void;
  stopAnimation: () => void;
}
type AnimatedIcon = ForwardRefExoticComponent<
  { size?: number; className?: string } & RefAttributes<AnimatedIconHandle>
>;

const NAV_ITEMS: { id: TabId; label: string; icon: AnimatedIcon }[] = [
  { id: 'gallery', label: 'Galeri', icon: ImageIcon },
  { id: 'files', label: 'File', icon: FolderOpenIcon },
  { id: 'backup', label: 'Backup', icon: ArchiveIcon },
  { id: 'info', label: 'Info perangkat', icon: SmartphoneIcon },
];

/** Lama animasi ikon sebelum dikembalikan ke posisi awal. */
const ICON_ANIMATION_MS = 700;

function NavButton({
  label,
  icon: Icon,
  active,
  onSelect,
}: {
  label: string;
  icon: AnimatedIcon;
  active: boolean;
  onSelect: () => void;
}) {
  const iconRef = useRef<AnimatedIconHandle>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const handleClick = () => {
    onSelect();
    iconRef.current?.startAnimation();
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => iconRef.current?.stopAnimation(), ICON_ANIMATION_MS);
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      className={clsx(
        'flex h-8 w-full items-center gap-2.5 rounded-md px-2 text-left text-[13px] transition-colors',
        active ? 'bg-white/[0.07] font-medium text-zinc-50' : 'text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-100',
      )}
    >
      <Icon
        ref={iconRef}
        size={16}
        className={clsx('flex shrink-0 items-center', active ? 'text-zinc-200' : 'text-zinc-500')}
      />
      {label}
    </button>
  );
}

export function Sidebar() {
  const allDevices = useAppStore((state) => state.devices);
  // Hanya HP yang sedang terhubung yang ditampilkan; HP yang terputus hilang dari sidebar.
  const devices = allDevices.filter((d) => d.online);
  const currentDeviceId = useAppStore((state) => state.currentDeviceId);
  const activeTab = useAppStore((state) => state.activeTab);
  const transfers = useAppStore((state) => state.transfers);
  const transferCenterOpen = useAppStore((state) => state.transferCenterOpen);
  const setActiveTab = useAppStore((state) => state.setActiveTab);
  const setCurrentDeviceId = useAppStore((state) => state.setCurrentDeviceId);
  const setTransferCenterOpen = useAppStore((state) => state.setTransferCenterOpen);
  const currentDevice = useCurrentDevice();
  const device = currentDevice?.online ? currentDevice : null;
  // Tanpa HP mode cepat, HP yang terbaca lewat MTP ditampilkan sebagai mode dasar.
  const mtpDevice = useAppStore((state) => (device ? null : (state.mtpDevices[0] ?? null)));
  const mtpChargingOnly = useAppStore((state) => state.mtpChargingOnly);

  const activeJobs = Object.values(transfers).filter((t) =>
    ['queued', 'running'].includes(t.status),
  ).length;

  // Baterai & penyimpanan hanya ditampilkan saat HP benar-benar terhubung.
  const liveInfo = device?.online ? device.info : null;
  const storageUsed =
    liveInfo ? Math.max(0, liveInfo.storageTotalBytes - liveInfo.storageFreeBytes) : 0;
  const storageRatio = liveInfo?.storageTotalBytes
    ? storageUsed / liveInfo.storageTotalBytes
    : 0;

  const battery = liveInfo?.batteryLevel ?? 0;
  const BatteryIcon = liveInfo?.isCharging
    ? BatteryCharging
    : battery >= 80
      ? BatteryFull
      : battery >= 45
        ? BatteryMedium
        : battery > 15
          ? BatteryLow
          : Battery;

  return (
    <aside className="flex h-full w-[232px] shrink-0 flex-col border-r border-white/[0.05] bg-[#0b0b0d]">
      <div className="px-3 pt-4">
        {device ? (
          <div className="rounded-lg border border-white/[0.06] bg-white/[0.03] p-3">
            {/* Nama HP; bila ada lebih dari satu HP, seluruh baris berfungsi sebagai pemilih. */}
            <div className="relative -m-1 flex items-center gap-2.5 rounded-md p-1 focus-within:bg-white/[0.04] hover:bg-white/[0.04]">
              <Smartphone className="h-4 w-4 shrink-0 text-zinc-400" strokeWidth={1.8} />
              <p className="min-w-0 flex-1 truncate text-[13px] font-medium text-zinc-100">{device.name}</p>
              {devices.length > 1 && <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-zinc-500" />}
              {devices.length > 1 && (
                <select
                  aria-label="Pilih perangkat"
                  value={currentDeviceId ?? ''}
                  onChange={(event) => {
                    if (event.target.value) setCurrentDeviceId(event.target.value);
                  }}
                  className="absolute inset-0 cursor-pointer opacity-0"
                >
                  {devices.map((item) => (
                    <option key={item.id} value={item.id} className="bg-zinc-900">
                      {item.name}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="mt-2.5 flex divide-x divide-white/[0.08] text-[11px] text-zinc-500">
              <span className="flex flex-1 items-center justify-center gap-1.5 py-1.5">
                <Usb className="h-3 w-3" />
                USB
              </span>
              {liveInfo && (
                <span
                  className={clsx(
                    'flex flex-1 items-center justify-center gap-1.5 py-1.5 tabular-nums',
                    liveInfo.isCharging ? 'text-emerald-400' : battery <= 15 ? 'text-rose-400' : '',
                  )}
                  title={liveInfo.isCharging ? 'Sedang mengisi daya' : undefined}
                >
                  <BatteryIcon className="h-3.5 w-3.5" />
                  {battery}%
                </span>
              )}
            </div>

            {liveInfo && liveInfo.storageTotalBytes > 0 && (
              <div className="mt-3 border-t border-white/[0.05] pt-2.5">
                <div className="flex items-baseline justify-between text-[11px]">
                  <span className="text-zinc-500">Penyimpanan</span>
                  <span className="tabular-nums text-zinc-400">
                    {formatBytes(storageUsed)} <span className="text-zinc-600">/ {formatBytes(liveInfo.storageTotalBytes)}</span>
                  </span>
                </div>
                <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-white/[0.06]">
                  <div
                    className={clsx(
                      'h-full rounded-full',
                      storageRatio > 0.9 ? 'bg-rose-400' : storageRatio > 0.75 ? 'bg-amber-400' : 'bg-zinc-300',
                    )}
                    style={{ width: `${Math.min(100, Math.max(2, storageRatio * 100))}%` }}
                  />
                </div>
              </div>
            )}
          </div>
        ) : mtpDevice ? (
          <div className="rounded-lg border border-white/[0.06] bg-white/[0.03] p-3">
            <div className="flex items-center gap-2.5">
              <Smartphone className="h-4 w-4 shrink-0 text-zinc-400" strokeWidth={1.8} />
              <p className="min-w-0 flex-1 truncate text-[13px] font-medium text-zinc-100">{mtpDevice.name}</p>
              {/* Mode dasar (MTP): cukup tanda seru, penjelasan lengkap ada di kartu layar File. */}
              <Tooltip
                className="shrink-0"
                side="right"
                content={
                  mtpChargingOnly ? (
                    <span className="block w-[220px] py-0.5">
                      <span className="flex items-center gap-1.5 font-medium text-amber-300">
                        <CircleAlert className="h-3.5 w-3.5" />
                        Hanya mengisi daya
                      </span>
                      <span className="mt-1 block text-zinc-400">
                        File belum bisa dibaca. Di HP, ubah mode USB ke{' '}
                        <span className="text-zinc-200">"Transfer file"</span>.
                      </span>
                    </span>
                  ) : (
                    <span className="block w-[220px] py-0.5">
                      <span className="flex items-center gap-1.5 font-medium text-amber-300">
                        <CircleAlert className="h-3.5 w-3.5" />
                        Mode lambat
                      </span>
                      <span className="mt-1 block text-zinc-400">
                        USB debugging belum aktif, jadi transfer lebih lambat. Aktifkan untuk mode cepat.
                      </span>
                    </span>
                  )
                }
              >
                <CircleAlert className="h-3.5 w-3.5 text-amber-400" />
              </Tooltip>
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-2.5 rounded-lg border border-white/[0.06] bg-white/[0.03] px-3 py-2.5">
            <Smartphone className="h-4 w-4 shrink-0 text-zinc-500" strokeWidth={1.8} />
            <p className="text-[13px] font-medium text-zinc-200">Tidak terhubung</p>
          </div>
        )}

      </div>

      <nav className="mt-6 flex-1 space-y-0.5 overflow-y-auto px-3">
        {NAV_ITEMS.map((item) => (
          <NavButton
            key={item.id}
            label={item.label}
            icon={item.icon}
            active={activeTab === item.id}
            onSelect={() => setActiveTab(item.id)}
          />
        ))}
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
