import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Smartphone } from 'lucide-react';
import type { MtpDevice, MtpDeviceInfo } from '@droidbridge/protocol';
import { api } from '../lib/api';
import { cleanError } from '../lib/format';
import { useAppStore } from '../store';
import { Button, EmptyState, PageHeader, SectionLabel, Spinner, StatusDot, Tooltip } from '../components/ui';
import { ChargingOnlyNotice, SlowModeNotice } from '../components/MtpShared';
import { BatteryCard, InfoRow, StorageCard } from './InfoScreen';

/** Info perangkat mode dasar (MTP): yang bisa dibaca Windows tanpa aplikasi di HP. */
export function MtpInfoScreen({ device }: { device: MtpDevice }) {
  const pushToast = useAppStore((state) => state.pushToast);
  const chargingOnly = useAppStore((state) => state.mtpChargingOnly);
  const [info, setInfo] = useState<MtpDeviceInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (manual = false) => {
      setLoading(true);
      setError(null);
      try {
        setInfo(await api.mtp.info(device.id));
        if (manual) pushToast('success', 'Info perangkat diperbarui.');
      } catch (err) {
        setError(cleanError(err));
      } finally {
        setLoading(false);
      }
    },
    [device.id, pushToast],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const header = (
    <PageHeader
      title="Info perangkat"
      description={`Detail dan penyimpanan ${device.name}`}
      actions={
        <Tooltip content="Muat ulang" side="bottom">
          <Button
            variant="ghost"
            size="icon"
            aria-label="Muat ulang"
            loading={loading}
            onClick={() => void load(true)}
            icon={<RefreshCw className="h-3.5 w-3.5" />}
          />
        </Tooltip>
      }
    />
  );

  if (!info) {
    return (
      <div className="flex h-full flex-col px-8 pt-8">
        {header}
        {loading ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3" role="status">
            <Spinner className="h-6 w-6" />
            <p className="text-xs text-zinc-500">Membaca info HP...</p>
          </div>
        ) : (
          <EmptyState
            className="flex-1"
            icon={<Smartphone className="h-6 w-6" />}
            title="Info HP belum bisa dibaca"
            description={`${error ?? 'Gagal membaca HP.'} Pastikan layar HP tidak terkunci.`}
            action={
              <Button variant="secondary" onClick={() => void load()} icon={<RefreshCw className="h-3.5 w-3.5" />}>
                Coba lagi
              </Button>
            }
          />
        )}
      </div>
    );
  }

  const battery = info.batteryLevel;
  const subtitle = [info.manufacturer, info.model].filter(Boolean).join(' ');

  return (
    <div className="flex h-full flex-col overflow-y-auto">
      <div className="w-full px-8 pb-12 pt-8">
        {header}
        <div className="mt-5">{chargingOnly ? <ChargingOnlyNotice /> : <SlowModeNotice />}</div>

        <div className="mt-8">
          <div className="flex items-center gap-2.5">
            <h2 className="text-2xl font-semibold tracking-tight text-zinc-50">{info.name}</h2>
            <span className="flex items-center gap-1.5 text-xs text-zinc-500">
              <StatusDot tone="warning" device />
              Mode lambat (MTP)
            </span>
          </div>
          {subtitle && <p className="mt-1 text-[13px] text-zinc-500">{subtitle}</p>}
        </div>

        <div className="mt-10 grid gap-4 sm:grid-cols-2">
          <BatteryCard
            level={battery}
            powered={info.powerSource === 'external'}
            emptyText="HP tidak melaporkan level baterai."
          />
          <StorageCard
            storages={info.storages.map((storage) => {
              const totalBytes = storage.capacityBytes ?? 0;
              const freeBytes = storage.freeBytes ?? 0;
              return {
                name: storage.name,
                totalBytes,
                freeBytes,
                usedBytes: totalBytes > 0 ? Math.max(0, totalBytes - freeBytes) : 0,
              };
            })}
            emptyText='Belum terbaca. Ubah mode USB di HP ke "Transfer file".'
          />
        </div>

        <div className="mt-12">
          <SectionLabel>Sistem</SectionLabel>
          <div className="mt-2 divide-y divide-white/[0.05]">
            <InfoRow label="Produsen" value={info.manufacturer ?? '—'} />
            <InfoRow label="Model" value={info.model ?? '—'} />
            <InfoRow label="Versi firmware" value={info.firmware ?? '—'} />
            <InfoRow label="Nomor seri" value={info.serial ?? '—'} mono />
          </div>
        </div>

        <div className="mt-10">
          <SectionLabel>Koneksi</SectionLabel>
          <div className="mt-2 divide-y divide-white/[0.05]">
            <InfoRow label="Jalur" value="Kabel USB" />
            <InfoRow label="Mode" value='Transfer file (MTP), tanpa USB debugging' />
            {info.protocol && <InfoRow label="Protokol" value={info.protocol} />}
          </div>
          <p className="mt-3 text-xs leading-relaxed text-zinc-600">
            Versi Android dan detail lain hanya tersedia di mode cepat (USB debugging + aplikasi DroidBridge).
          </p>
        </div>
      </div>
    </div>
  );
}
