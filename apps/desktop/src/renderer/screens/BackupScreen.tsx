import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ArchiveRestore, FolderOpen } from 'lucide-react';
import { MEDIA_BACKUP_PRESETS, type FsRoot, type TransferProgress } from '@droidbridge/protocol';
import { api } from '../lib/api';
import { cleanError, clsx } from '../lib/format';
import { useAppStore } from '../store';
import { Button, Checkbox, EmptyState, PageHeader, SectionLabel, Spinner } from '../components/ui';
import { ChargingOnlyNotice, SlowModeNotice } from '../components/MtpShared';
import usbTransferModeImage from '../assets/usb-transfer-mode.png';

/** HP yang di-backup; cukup id, nama, dan status online (dipakai mode cepat maupun mode dasar MTP). */
interface BackupDevice {
  id: string;
  name: string;
  online: boolean;
}

/**
 * `mtp`: mode dasar (tanpa USB debugging). File disalin lewat MTP; folder dibagikan (SAF) tidak tersedia
 * karena butuh aplikasi DroidBridge di HP.
 */
export function BackupScreen({ device, mtp = false }: { device: BackupDevice; mtp?: boolean }) {
  const pushToast = useAppStore((state) => state.pushToast);
  const transfers = useAppStore((state) => state.transfers);
  const transferOrder = useAppStore((state) => state.transferOrder);
  const settings = useAppStore((state) => state.settings);
  const setSettings = useAppStore((state) => state.setSettings);
  const setTransferCenterOpen = useAppStore((state) => state.setTransferCenterOpen);
  const chargingOnly = useAppStore((state) => mtp && state.mtpChargingOnly);

  const [destination, setDestination] = useState(settings?.defaultBackupDestination ?? '');
  const [presets, setPresets] = useState<Set<string>>(
    () => new Set(settings?.defaultBackupPresets ?? ['dcim', 'pictures', 'movies', 'download']),
  );
  const [safRoots, setSafRoots] = useState<FsRoot[]>([]);
  const [selectedRoots, setSelectedRoots] = useState<Set<string>>(new Set());
  const [rootsLoading, setRootsLoading] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const activeBackup = useMemo(
    () =>
      transferOrder
        .map((id) => transfers[id])
        .filter((job): job is TransferProgress => Boolean(job) && job.type === 'backup' && job.deviceId === device.id)
        .find((job) => ['queued', 'running'].includes(job.status)) ?? null,
    [transfers, transferOrder, device.id],
  );

  useEffect(() => {
    if (settings?.defaultBackupDestination) setDestination(settings.defaultBackupDestination);
    if (settings?.defaultBackupPresets) setPresets(new Set(settings.defaultBackupPresets));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings]);

  useEffect(() => {
    setSelectedRoots(new Set());
    setSafRoots([]);
    if (!device.online || mtp) return;
    setRootsLoading(true);
    api.fs
      .roots(device.id)
      .then((res) => setSafRoots(res.roots.filter((r) => r.kind === 'saf')))
      .catch(() => setSafRoots([]))
      .finally(() => setRootsLoading(false));
  }, [device.id, device.online, mtp]);

  const togglePreset = (id: string, checked: boolean) => {
    setPresets((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const toggleRoot = (id: string, checked: boolean) => {
    setSelectedRoots((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const chooseDestination = async () => {
    try {
      const folder = await api.dialog.chooseFolder('Pilih folder tujuan backup');
      if (!folder) return;
      setDestination(folder);
      const updated = await api.settings.update({ defaultBackupDestination: folder });
      setSettings(updated);
    } catch (err) {
      pushToast('error', cleanError(err));
    }
  };

  const allPresetsSelected = presets.size === MEDIA_BACKUP_PRESETS.length;

  const handleStart = async () => {
    if (!destination.trim()) {
      setError('Pilih folder tujuan backup terlebih dahulu.');
      return;
    }
    if (presets.size === 0 && selectedRoots.size === 0) {
      setError('Pilih minimal satu kategori media atau folder dibagikan.');
      return;
    }
    setError(null);
    setStarting(true);
    try {
      const presetList = [...presets];
      const rootList = [...selectedRoots];
      const updated = await api.settings.update({
        defaultBackupDestination: destination.trim(),
        defaultBackupPresets: presetList,
      });
      setSettings(updated);
      if (mtp) {
        await api.mtp.startBackup({
          deviceId: device.id,
          deviceName: device.name,
          destination: destination.trim(),
          presets: presetList,
        });
      } else {
        await api.backup.start({
          deviceId: device.id,
          destination: destination.trim(),
          presets: presetList,
          includeSafRootIds: rootList,
        });
      }
      setTransferCenterOpen(true);
      pushToast('info', 'Backup dimulai. File yang tidak berubah akan dilewati otomatis.');
    } catch (err) {
      setError(cleanError(err));
    } finally {
      setStarting(false);
    }
  };

  if (chargingOnly) {
    return (
      <div className="flex h-full min-h-0 flex-col overflow-y-auto">
        <div className="w-full px-8 pb-12 pt-8">
          <PageHeader title="Backup" description={`Salin media dari ${device.name} ke komputer — hanya file baru atau berubah.`} />
          <div className="mt-5">
            <ChargingOnlyNotice />
          </div>
          <EmptyState
            className="py-16"
            icon={<img src={usbTransferModeImage} alt="Pengaturan USB di HP: pilih Transfer file" className="h-40 w-auto max-w-full object-contain" />}
            title="Menunggu mode Transfer file"
            description='HP sedang dalam mode mengisi daya. Pilih "Transfer file" di notifikasi USB HP; halaman backup akan aktif otomatis.'
          />
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto">
      <div className="w-full px-8 pb-12 pt-8">
        <PageHeader title="Backup" description={`Salin media dari ${device.name} ke komputer — hanya file baru atau berubah.`} />
        {mtp && (
          <div className="mt-5">
            <SlowModeNotice />
          </div>
        )}

        <div className="mt-8 min-w-0">
          <div className="flex items-center justify-between">
            <SectionLabel>Yang di-backup</SectionLabel>
            <button
              type="button"
              onClick={() =>
                setPresets(allPresetsSelected ? new Set() : new Set(MEDIA_BACKUP_PRESETS.map((p) => p.id)))
              }
              className="text-xs text-zinc-500 transition-colors hover:text-zinc-200"
            >
              {allPresetsSelected ? 'Kosongkan' : 'Pilih semua'}
            </button>
          </div>

          <div className="mt-2 divide-y divide-white/[0.05]">
            {MEDIA_BACKUP_PRESETS.map((preset) => {
              const checked = presets.has(preset.id);
              return (
                <div
                  key={preset.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => togglePreset(preset.id, !checked)}
                  onKeyDown={(event) => {
                    if (event.key === ' ' || event.key === 'Enter') {
                      event.preventDefault();
                      togglePreset(preset.id, !checked);
                    }
                  }}
                  className="flex cursor-pointer items-start gap-3 py-3 outline-none"
                >
                  <span className="mt-0.5" onClick={(event) => event.stopPropagation()}>
                    <Checkbox checked={checked} onChange={(value) => togglePreset(preset.id, value)} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className={clsx('block text-[13px]', checked ? 'text-zinc-100' : 'text-zinc-400')}>{preset.label}</span>
                    <span className="mt-0.5 block text-xs leading-relaxed text-zinc-600">{preset.description}</span>
                  </span>
                </div>
              );
            })}
          </div>

          {(rootsLoading || safRoots.length > 0) && (
            <div className="mt-8">
              <SectionLabel>Folder dibagikan</SectionLabel>
              {rootsLoading ? (
                <div className="mt-3 flex items-center gap-2 text-xs text-zinc-500">
                  <Spinner className="h-3.5 w-3.5" /> Memuat folder...
                </div>
              ) : (
                <div className="mt-2 divide-y divide-white/[0.05]">
                  {safRoots.map((root) => {
                    const checked = selectedRoots.has(root.rootId);
                    return (
                      <div key={root.rootId} className="py-3">
                        <Checkbox
                          checked={checked}
                          onChange={(value) => toggleRoot(root.rootId, value)}
                          label={<span className={clsx('truncate text-[13px]', checked ? 'text-zinc-100' : 'text-zinc-400')}>{root.name}</span>}
                        />
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          <div className="mt-8">
            <SectionLabel>Folder tujuan</SectionLabel>
            <div className="mt-3 flex items-center gap-3">
              <FolderOpen className="h-4 w-4 shrink-0 text-zinc-600" />
              <div className="min-w-0 flex-1">
                {destination ? (
                  <p className="truncate text-[13px] text-zinc-200" title={destination}>
                    {destination}
                  </p>
                ) : (
                  <p className="text-[13px] text-zinc-600">Belum dipilih</p>
                )}
              </div>
              <Button variant="secondary" size="sm" onClick={() => void chooseDestination()}>
                {destination ? 'Ganti' : 'Pilih folder'}
              </Button>
            </div>
            <p className="mt-2 pl-7 text-[11px] text-zinc-600">
              <code>&lt;tujuan&gt;\{device.name.replace(/[<>:"/\\|?*]/g, '_')}\Media\...</code>
            </p>
          </div>

          {error && (
            <p className="mt-8 flex items-start gap-2 text-xs leading-relaxed text-rose-300">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              {error}
            </p>
          )}
        </div>
      </div>
      <div className="sticky bottom-0 mt-auto flex shrink-0 items-center justify-end gap-4 border-t border-white/[0.05] bg-[#0e0e10]/95 px-8 py-4 backdrop-blur">
        {!device.online && <p className="text-[11px] text-amber-300/80">Perangkat offline — sambungkan dulu.</p>}
        <Button
          variant="primary"
          size="sm"
          disabled={Boolean(activeBackup) || !device.online || presets.size + selectedRoots.size === 0 || !destination}
          loading={starting}
          onClick={() => void handleStart()}
          icon={<ArchiveRestore className="h-4 w-4" />}
        >
          {activeBackup ? 'Backup berjalan...' : 'Mulai backup'}
        </Button>
      </div>
    </div>
  );
}
