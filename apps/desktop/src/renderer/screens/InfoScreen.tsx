import { useState } from 'react';
import { RefreshCw, Trash2, WifiOff, Zap } from 'lucide-react';
import type { PairedDevice } from '@droidbridge/protocol';
import { api } from '../lib/api';
import {
  cleanError,
  clsx,
  formatBytes,
  formatDateTime,
  formatFingerprintFull,
} from '../lib/format';
import { useAppStore } from '../store';
import { Button, EmptyState, Modal, PageHeader, ProgressBar, SectionLabel, StatusDot } from '../components/ui';

function InfoRow({ label, value, mono = false }: { label: string; value: React.ReactNode; mono?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-6 py-2.5">
      <span className="shrink-0 text-[13px] text-zinc-500">{label}</span>
      <span className={clsx('min-w-0 break-words text-right text-[13px] text-zinc-200', mono && 'font-mono text-xs')}>
        {value}
      </span>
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
      pushToast('success', 'Perangkat dilupakan. Kamu bisa pairing ulang kapan saja.');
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
          icon={<WifiOff className="h-6 w-6" />}
          title="Perangkat sedang offline"
          description="Aktifkan DroidBridge di HP dan pastikan keduanya di Wi-Fi yang sama, lalu muat ulang info."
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
  const storageRatio = info.storageTotalBytes > 0 ? used / info.storageTotalBytes : 0;
  const batteryTone = info.batteryLevel <= 15 ? 'bg-rose-400' : info.batteryLevel <= 35 ? 'bg-amber-400' : 'bg-emerald-400';

  return (
    <div className="flex h-full flex-col overflow-y-auto">
      <div className="mx-auto w-full max-w-3xl px-8 pb-12 pt-8">
        <ScreenHeader device={device} busy={busy} onRefresh={() => void handleRefresh()} />

        <div className="mt-8">
          <div className="flex items-center gap-2.5">
            <h2 className="text-2xl font-semibold tracking-tight text-zinc-50">{info.deviceName}</h2>
            <span className="flex items-center gap-1.5 text-xs text-zinc-500">
              <StatusDot tone={device.online ? 'success' : 'warning'} />
              {device.online ? 'Online' : 'Offline'}
            </span>
          </div>
          <p className="mt-1 text-[13px] text-zinc-500">
            {info.manufacturer} {info.model} · Android {info.androidVersion} · terakhir terhubung {formatDateTime(device.lastSeenAt)}
          </p>
        </div>

        <div className="mt-10 grid gap-10 sm:grid-cols-2">
          <div>
            <SectionLabel>Baterai</SectionLabel>
            <div className="mt-3 flex items-baseline gap-2">
              <span className="text-3xl font-semibold tracking-tight tabular-nums text-zinc-50">{info.batteryLevel}%</span>
              <span className="flex items-center gap-1 text-xs text-zinc-500">
                {info.isCharging && <Zap className="h-3 w-3 text-emerald-400" />}
                {info.isCharging ? 'Mengisi daya' : 'Tidak mengisi daya'}
              </span>
            </div>
            <ProgressBar className="mt-3" value={info.batteryLevel / 100} barClassName={batteryTone} />
          </div>

          <div>
            <SectionLabel>Penyimpanan</SectionLabel>
            <div className="mt-3 flex items-baseline gap-2">
              <span className="text-3xl font-semibold tracking-tight tabular-nums text-zinc-50">{formatBytes(used)}</span>
              <span className="text-xs text-zinc-500">dari {formatBytes(info.storageTotalBytes)}</span>
            </div>
            <ProgressBar
              className="mt-3"
              value={storageRatio}
              barClassName={storageRatio > 0.9 ? 'bg-rose-400' : storageRatio > 0.75 ? 'bg-amber-400' : undefined}
            />
            <p className="mt-2 text-xs text-zinc-600">{formatBytes(info.storageFreeBytes)} bebas</p>
          </div>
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
          <SectionLabel>Koneksi & keamanan</SectionLabel>
          <div className="mt-2 divide-y divide-white/[0.05]">
            <InfoRow label="Alamat" value={`${device.host}:${device.port}`} mono />
            <InfoRow label="Protokol" value={`DroidBridge API v${info.protocolVersion}`} />
            <InfoRow label="Aplikasi Android" value={`v${info.appVersion}`} />
            <InfoRow
              label="Sidik sertifikat"
              value={<span className="font-mono text-[11px] leading-relaxed">{formatFingerprintFull(device.certFingerprint)}</span>}
            />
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
            Kamu perlu melakukan pairing ulang untuk menghubungkan HP ini lagi. Cache galeri lokal
            akan dihapus, tetapi file backup di folder tujuan tetap aman.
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
        <Button variant="ghost" loading={busy} onClick={onRefresh} icon={<RefreshCw className="h-3.5 w-3.5" />}>
          Muat ulang
        </Button>
      }
    />
  );
}
