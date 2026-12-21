import { useState } from 'react';
import { Cable, RefreshCw, Trash2, Zap } from 'lucide-react';
import type { PairedDevice } from '@droidbridge/protocol';
import { api } from '../lib/api';
import {
  cleanError,
  clsx,
  formatBytes,
  formatDateTime,
} from '../lib/format';
import { useAppStore } from '../store';
import { Button, EmptyState, Modal, PageHeader, SectionLabel, StatusDot, Tooltip } from '../components/ui';

export function InfoRow({ label, value, mono = false }: { label: string; value: React.ReactNode; mono?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-6 py-2.5">
      <span className="shrink-0 text-[13px] text-zinc-500">{label}</span>
      <span className={clsx('min-w-0 break-words text-right text-[13px] text-zinc-200', mono && 'font-mono text-xs')}>
        {value}
      </span>
    </div>
  );
}

export interface StorageSummary {
  name?: string;
  usedBytes: number;
  totalBytes: number;
  freeBytes: number;
}

function StatCard({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <section
      aria-label={label}
      className="flex flex-col justify-center rounded-xl bg-white/[0.025] p-5 ring-1 ring-white/[0.06]"
    >
      {children}
    </section>
  );
}

/** Kartu ringkasan level baterai untuk halaman Info perangkat. */
export function BatteryCard({
  level,
  powered,
  emptyText,
}: {
  level: number | null;
  powered: boolean;
  emptyText: string;
}) {
  const low = level !== null && level <= 15;
  const medium = level !== null && !low && level <= 35;
  const fillTone = powered ? 'bg-emerald-400' : low ? 'bg-rose-400' : medium ? 'bg-amber-400' : 'bg-zinc-200';
  const hint = powered
    ? null
    : low
      ? 'Baterai hampir habis, segera isi daya.'
      : medium
        ? 'Baterai mulai rendah.'
        : null;

  return (
    <StatCard label="Baterai">
      {level === null ? (
        <p className="text-[13px] text-zinc-500">{emptyText}</p>
      ) : (
        <>
          <div className="flex items-center justify-between gap-6">
            <span className="text-4xl font-light leading-none tracking-tight tabular-nums text-zinc-50">
              {level}
              <span className="ml-0.5 text-xl text-zinc-500">%</span>
            </span>
            <BatteryGlyph level={level} fillTone={fillTone} charging={powered} />
          </div>
          {hint && (
            <p className={clsx('mt-auto pt-4 text-xs', low ? 'text-rose-300' : 'text-amber-300')}>{hint}</p>
          )}
        </>
      )}
    </StatCard>
  );
}

/** Ikon baterai besar dengan isi sesuai level. */
function BatteryGlyph({ level, fillTone, charging }: { level: number; fillTone: string; charging: boolean }) {
  const percent = Math.max(3, Math.min(100, level));
  return (
    <div className="flex shrink-0 items-center" aria-hidden>
      <div className="relative h-11 w-24 rounded-[10px] p-[3px] ring-[1.5px] ring-white/20">
        <div
          className={clsx('h-full rounded-[7px] transition-[width] duration-300', fillTone)}
          style={{ width: `${percent}%` }}
        />
        {charging && (
          <Zap
            className="absolute inset-0 m-auto h-5 w-5 text-zinc-950 drop-shadow-[0_0_2px_rgba(255,255,255,0.6)]"
            fill="currentColor"
            strokeWidth={0}
          />
        )}
      </div>
      <div className="ml-[3px] h-4 w-[4px] rounded-r-sm bg-white/20" />
    </div>
  );
}

/** Kartu ringkasan penyimpanan (bisa satu atau beberapa lokasi) untuk halaman Info perangkat. */
export function StorageCard({
  storages,
  emptyText,
}: {
  storages: StorageSummary[];
  emptyText: string;
}) {
  return (
    <StatCard label="Penyimpanan">
      {storages.length === 0 ? (
        <p className="text-[13px] text-zinc-500">{emptyText}</p>
      ) : (
        <div className="space-y-5">
          {storages.map((storage, index) => (
            <StorageItem
              key={`${storage.name ?? 'storage'}-${index}`}
              storage={storage}
              showName={storages.length > 1}
              divided={index > 0}
            />
          ))}
        </div>
      )}
    </StatCard>
  );
}

function StorageItem({
  storage,
  showName,
  divided,
}: {
  storage: StorageSummary;
  showName: boolean;
  divided: boolean;
}) {
  const hasCapacity = storage.totalBytes > 0;
  const ratio = hasCapacity ? Math.min(1, Math.max(0, storage.usedBytes / storage.totalBytes)) : 0;
  const percent = Math.round(ratio * 100);
  const fillTone = ratio > 0.9 ? 'bg-rose-400' : ratio > 0.75 ? 'bg-amber-400' : 'bg-indigo-400';

  return (
    <div className={clsx(divided && 'border-t border-white/[0.05] pt-5')}>
      {showName && (
        <p className="mb-2 truncate text-xs font-medium text-zinc-400" title={storage.name}>
          {storage.name ?? 'Penyimpanan'}
        </p>
      )}
      {!hasCapacity ? (
        <p className="text-[13px] text-zinc-500">Kapasitas tidak terbaca.</p>
      ) : (
        <>
          <div className="flex min-w-0 items-baseline gap-1.5">
            <span className="text-4xl font-light leading-none tracking-tight tabular-nums text-zinc-50">
              {formatBytes(storage.freeBytes)}
            </span>
            <span className="text-base text-zinc-500 tabular-nums">/ {formatBytes(storage.totalBytes)}</span>
          </div>
          <div className="mt-4 h-2 w-full overflow-hidden rounded-full bg-white/[0.07]">
            <div
              className={clsx('h-full rounded-full transition-[width] duration-300', fillTone)}
              style={{ width: `${Math.max(2, percent)}%` }}
            />
          </div>
          <div className="mt-2 flex items-center gap-4 text-[11px] text-zinc-500">
            <span className="flex items-center gap-1.5">
              <span className={clsx('h-1.5 w-1.5 rounded-full', fillTone)} />
              Terpakai {formatBytes(storage.usedBytes)}
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-white/20" />
              Bebas {formatBytes(storage.freeBytes)}
            </span>
          </div>
        </>
      )}
    </div>
  );
}

export function InfoScreen({ device }: { device: PairedDevice }) {
  const pushToast = useAppStore((state) => state.pushToast);
  const refreshDevices = useAppStore((state) => state.refreshDevices);
  const [busy, setBusy] = useState(false);
  const [confirmForget, setConfirmForget] = useState(false);
  const [forgetting, setForgetting] = useState(false);
  const info = device.info;

  const handleRefresh = async () => {
    setBusy(true);
    try {
      await api.device.getInfo(device.id, true);
      await refreshDevices();
      pushToast('success', 'Info perangkat diperbarui.');
    } catch (err) {
      pushToast('error', cleanError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleForget = async () => {
    setForgetting(true);
    try {
      await api.devices.forget(device.id);
      await refreshDevices();
      setConfirmForget(false);
      pushToast('success', 'Perangkat dilupakan. Kamu bisa menghubungkan ulang kapan saja.');
    } catch (err) {
      pushToast('error', cleanError(err));
    } finally {
      setForgetting(false);
    }
  };

  if (!info) {
    return (
      <div className="flex h-full flex-col px-8 pt-8">
        <ScreenHeader device={device} busy={busy} onRefresh={() => void handleRefresh()} />
        <EmptyState
          className="flex-1"
          icon={<Cable className="h-6 w-6" />}
          title="Perangkat sedang offline"
          description="Colok kabel USB dan buka aplikasi DroidBridge di HP, lalu coba lagi."
          action={
            <Button variant="secondary" loading={busy} onClick={() => void handleRefresh()} icon={<RefreshCw className="h-3.5 w-3.5" />}>
              Coba hubungkan
            </Button>
          }
        />
      </div>
    );
  }

  const used = Math.max(0, info.storageTotalBytes - info.storageFreeBytes);

  return (
    <div className="flex h-full flex-col overflow-y-auto">
      <div className="w-full px-8 pb-12 pt-8">
        <ScreenHeader device={device} busy={busy} onRefresh={() => void handleRefresh()} />

        <div className="mt-8">
          <div className="flex items-center gap-2.5">
            <h2 className="text-2xl font-semibold tracking-tight text-zinc-50">{info.deviceName}</h2>
            <span className="flex items-center gap-1.5 text-xs text-zinc-500">
              <StatusDot tone={device.online ? 'success' : 'warning'} device />
              {device.online ? 'Online' : 'Offline'}
            </span>
          </div>
          <p className="mt-1 text-[13px] text-zinc-500">
            {info.manufacturer} {info.model} · Android {info.androidVersion} · terakhir terhubung {formatDateTime(device.lastSeenAt)}
          </p>
        </div>

        <div className="mt-10 grid gap-4 sm:grid-cols-2">
          <BatteryCard
            level={info.batteryLevel}
            powered={info.isCharging}
            emptyText="HP tidak melaporkan level baterai."
          />
          <StorageCard
            storages={[
              {
                name: 'Penyimpanan internal',
                usedBytes: used,
                totalBytes: info.storageTotalBytes,
                freeBytes: info.storageFreeBytes,
              },
            ]}
            emptyText="Penyimpanan belum terbaca."
          />
        </div>

        <div className="mt-12">
          <SectionLabel>Sistem</SectionLabel>
          <div className="mt-2 divide-y divide-white/[0.05]">
            <InfoRow label="Produsen" value={info.manufacturer} />
            <InfoRow label="Model" value={info.model} />
            <InfoRow label="Versi Android" value={`${info.androidVersion} (API ${info.sdkInt})`} />
            <InfoRow label="ID perangkat" value={info.deviceId} mono />
          </div>
        </div>

        <div className="mt-10">
          <SectionLabel>Koneksi</SectionLabel>
          <div className="mt-2 divide-y divide-white/[0.05]">
            <InfoRow label="Jalur" value={device.online ? 'Kabel USB' : 'Offline'} />
            <InfoRow label="Protokol" value={`DroidBridge API v${info.protocolVersion}`} />
            <InfoRow label="Aplikasi Android" value={`v${info.appVersion}`} />
          </div>
        </div>

        <div className="mt-12 flex flex-wrap items-center justify-between gap-4 border-t border-white/[0.05] pt-6">
          <div>
            <h3 className="text-[13px] font-medium text-zinc-200">Lupakan perangkat</h3>
            <p className="mt-0.5 max-w-md text-xs leading-relaxed text-zinc-500">
              Menghapus token, cache galeri, dan riwayat backup dari komputer ini. File backup tidak dihapus.
            </p>
          </div>
          <Button variant="danger" onClick={() => setConfirmForget(true)} icon={<Trash2 className="h-3.5 w-3.5" />}>
            Lupakan
          </Button>
        </div>
      </div>

      <Modal
        open={confirmForget}
        onClose={() => {
          if (!forgetting) setConfirmForget(false);
        }}
        title="Lupakan perangkat ini?"
        subtitle={device.name}
        maxWidth="max-w-md"
        closable={!forgetting}
      >
        <div className="px-6 pb-5 pt-2">
          <p className="text-[13px] leading-relaxed text-zinc-400">
            Kamu perlu menghubungkan ulang HP ini. Cache galeri lokal akan dihapus, tetapi file backup
            di folder tujuan tetap aman.
          </p>
          <div className="mt-6 flex justify-end gap-2">
            <Button variant="ghost" disabled={forgetting} onClick={() => setConfirmForget(false)}>
              Batal
            </Button>
            <Button variant="danger" loading={forgetting} onClick={() => void handleForget()} icon={<Trash2 className="h-3.5 w-3.5" />}>
              Ya, lupakan
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

function ScreenHeader({
  device,
  busy,
  onRefresh,
}: {
  device: PairedDevice;
  busy: boolean;
  onRefresh: () => void;
}) {
  return (
    <PageHeader
      title="Info perangkat"
      description={`Detail, penyimpanan, dan koneksi ${device.name}`}
      actions={
        <Tooltip content="Muat ulang" side="bottom">
          <Button
            variant="ghost"
            size="icon"
            aria-label="Muat ulang"
            loading={busy}
            onClick={onRefresh}
            icon={<RefreshCw className="h-3.5 w-3.5" />}
          />
        </Tooltip>
      }
    />
  );
}
