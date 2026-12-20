import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ArchiveRestore, ArrowRight, FolderOpen } from 'lucide-react';
import {
  MEDIA_BACKUP_PRESETS,
  type BackupHistoryEntry,
  type FsRoot,
  type PairedDevice,
  type TransferProgress,
} from '@droidbridge/protocol';
import { api } from '../lib/api';
import {
  basename,
  cleanError,
  clsx,
  formatBytes,
  formatDateTime,
  formatDurationLabel,
  formatEta,
  formatSpeed,
} from '../lib/format';
import { useAppStore } from '../store';
import { Button, Checkbox, PageHeader, ProgressBar, SectionLabel, Spinner, StatusDot } from '../components/ui';

const STATUS_META: Record<
  BackupHistoryEntry['status'],
  { label: string; tone: 'success' | 'danger' | 'warning' | 'neutral' | 'accent' }
> = {
  completed: { label: 'Selesai', tone: 'success' },
  failed: { label: 'Sebagian gagal', tone: 'danger' },
  cancelled: { label: 'Dibatalkan', tone: 'warning' },
  interrupted: { label: 'Terputus', tone: 'warning' },
  running: { label: 'Berjalan', tone: 'accent' },
  queued: { label: 'Menunggu', tone: 'neutral' },
};

export function BackupScreen({ device }: { device: PairedDevice }) {
  const pushToast = useAppStore((state) => state.pushToast);
  const transfers = useAppStore((state) => state.transfers);
  const transferOrder = useAppStore((state) => state.transferOrder);
  const settings = useAppStore((state) => state.settings);
  const setSettings = useAppStore((state) => state.setSettings);
  const setTransferCenterOpen = useAppStore((state) => state.setTransferCenterOpen);

  const [destination, setDestination] = useState(settings?.defaultBackupDestination ?? '');
  const [presets, setPresets] = useState<Set<string>>(
    () => new Set(settings?.defaultBackupPresets ?? ['dcim', 'pictures', 'movies', 'download']),
  );
  const [safRoots, setSafRoots] = useState<FsRoot[]>([]);
  const [selectedRoots, setSelectedRoots] = useState<Set<string>>(new Set());
  const [rootsLoading, setRootsLoading] = useState(false);
  const [starting, setStarting] = useState(false);
  const [history, setHistory] = useState<BackupHistoryEntry[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const backupJobs = useMemo(
    () =>
      transferOrder
        .map((id) => transfers[id])
        .filter((job): job is TransferProgress => Boolean(job) && job.type === 'backup'),
    [transfers, transferOrder],
  );
  const activeBackup = backupJobs.find((job) => ['queued', 'running'].includes(job.status)) ?? null;
  const latestBackup = backupJobs[0] ?? null;

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    try {
      setHistory(await api.backup.history(device.id));
    } catch {
      // riwayat opsional untuk ditampilkan
    } finally {
      setHistoryLoading(false);
    }
  }, [device.id]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  useEffect(() => {
    // Muat ulang riwayat setiap status job backup berubah.
    void loadHistory();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [latestBackup?.jobId, latestBackup?.status]);

  useEffect(() => {
    if (settings?.defaultBackupDestination) setDestination(settings.defaultBackupDestination);
    if (settings?.defaultBackupPresets) setPresets(new Set(settings.defaultBackupPresets));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings]);

  useEffect(() => {
    setSelectedRoots(new Set());
    setSafRoots([]);
    if (!device.online) return;
    setRootsLoading(true);
    api.fs
      .roots(device.id)
      .then((res) => setSafRoots(res.roots.filter((r) => r.kind === 'saf')))
      .catch(() => setSafRoots([]))
      .finally(() => setRootsLoading(false));
  }, [device.id, device.online]);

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
      await api.backup.start({
        deviceId: device.id,
        destination: destination.trim(),
        presets: presetList,
        includeSafRootIds: rootList,
      });
      setTransferCenterOpen(true);
      pushToast('info', 'Backup dimulai. File yang tidak berubah akan dilewati otomatis.');
    } catch (err) {
      setError(cleanError(err));
    } finally {
      setStarting(false);
    }
  };

  const handleCancel = async (jobId: string) => {
    try {
      await api.backup.cancel(jobId);
    } catch (err) {
      pushToast('error', cleanError(err));
    }
  };

  const currentJob = activeBackup ?? latestBackup;

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto">
      <div className="mx-auto w-full max-w-5xl px-8 pb-12 pt-8">
        <PageHeader title="Backup" description={`Salin media dari ${device.name} ke komputer — hanya file baru atau berubah.`} />

        <div className="mt-8 grid gap-12 lg:grid-cols-[1fr_320px]">
          <div className="min-w-0">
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
          </div>

          <div className="min-w-0">
            <SectionLabel>{activeBackup ? 'Sedang berjalan' : currentJob ? 'Backup terakhir' : 'Status'}</SectionLabel>

            {currentJob ? (
              (() => {
                const job = currentJob;
                const active = job.status === 'queued' || job.status === 'running';
                const ratio = job.bytesTotal > 0 ? job.bytesDone / job.bytesTotal : undefined;
                return (
                  <div className="mt-3">
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate text-[13px] text-zinc-200">{job.label}</p>
                      <span className="flex shrink-0 items-center gap-1.5 text-xs text-zinc-500">
                        <StatusDot
                          tone={
                            job.status === 'completed'
                              ? 'success'
                              : job.status === 'failed'
                                ? 'danger'
                                : job.status === 'cancelled' || job.status === 'interrupted'
                                  ? 'warning'
                                  : 'accent'
                          }
                        />
                        {STATUS_META[job.status].label}
                      </span>
                    </div>
                    <ProgressBar className="mt-3" value={ratio} indeterminate={active && job.bytesTotal === 0} />
                    <div className="mt-2 flex flex-wrap justify-between gap-2 text-[11px] tabular-nums text-zinc-500">
                      <span>
                        {formatBytes(job.bytesDone)}
                        {job.bytesTotal > 0 ? ` / ${formatBytes(job.bytesTotal)}` : ''}
                      </span>
                      <span>
                        {job.filesDone}/{job.filesTotal} file
                        {job.filesFailed > 0 ? ` · ${job.filesFailed} gagal` : ''}
                      </span>
                    </div>
                    {active && (
                      <div className="mt-1 flex justify-between text-[11px] tabular-nums text-zinc-500">
                        <span>{formatSpeed(job.speedBps)}</span>
                        <span>Sisa {formatEta(job.etaSeconds)}</span>
                      </div>
                    )}
                    {active && job.currentFile && (
                      <p className="mt-2 truncate text-[11px] text-zinc-600" title={job.currentFile}>
                        {job.currentFile}
                      </p>
                    )}
                    {job.error && !active && <p className="mt-2 text-[11px] text-rose-300">{job.error}</p>}
                    {active && (
                      <button
                        type="button"
                        onClick={() => void handleCancel(job.jobId)}
                        className="mt-3 text-xs text-zinc-500 transition-colors hover:text-rose-300"
                      >
                        Batalkan backup
                      </button>
                    )}
                  </div>
                );
              })()
            ) : (
              <p className="mt-3 text-[13px] text-zinc-500">Belum pernah backup dari perangkat ini.</p>
            )}

            {error && (
              <p className="mt-4 flex items-start gap-2 text-xs leading-relaxed text-rose-300">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                {error}
              </p>
            )}

            <Button
              variant="primary"
              size="lg"
              className="mt-6 w-full"
              disabled={Boolean(activeBackup) || !device.online || presets.size + selectedRoots.size === 0 || !destination}
              loading={starting}
              onClick={() => void handleStart()}
              icon={<ArchiveRestore className="h-4 w-4" />}
            >
              {activeBackup ? 'Backup berjalan...' : 'Mulai backup'}
            </Button>
            {!device.online && (
              <p className="mt-2 text-center text-[11px] text-amber-300/80">Perangkat offline — sambungkan dulu.</p>
            )}

            <div className="mt-12">
              <div className="flex items-center justify-between">
                <SectionLabel>Riwayat</SectionLabel>
                {historyLoading && <Spinner className="h-3.5 w-3.5" />}
              </div>
              <div className="mt-2 max-h-[420px] divide-y divide-white/[0.05] overflow-y-auto">
                {!historyLoading && history.length === 0 && (
                  <p className="py-3 text-xs text-zinc-600">Belum ada riwayat.</p>
                )}
                {history.map((entry) => {
                  const meta = STATUS_META[entry.status];
                  return (
                    <div key={entry.id} className="group py-3">
                      <div className="flex items-center justify-between gap-2">
                        <p className="truncate text-[13px] text-zinc-200">{formatDateTime(entry.startedAt)}</p>
                        <span className="flex shrink-0 items-center gap-1.5 text-[11px] text-zinc-500">
                          <StatusDot tone={meta.tone} />
                          {meta.label}
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] tabular-nums text-zinc-600">
                        {entry.filesDone} file · {formatBytes(entry.bytesDone)}
                        {entry.filesFailed > 0 ? ` · ${entry.filesFailed} gagal` : ''}
                        {entry.skippedCount > 0 ? ` · ${entry.skippedCount} dilewati` : ''}
                        {' · '}
                        {formatDurationLabel(entry.startedAt, entry.finishedAt)}
                      </p>
                      {entry.error && <p className="mt-1 text-[11px] text-rose-300/90">{entry.error}</p>}
                      {entry.destination && (
                        <button
                          type="button"
                          onClick={() => void api.shell.openPath(entry.destination).catch((err) => pushToast('error', cleanError(err)))}
                          className="mt-1 inline-flex items-center gap-1 text-[11px] text-zinc-500 transition-colors hover:text-zinc-200"
                          title={entry.destination}
                        >
                          Buka {basename(entry.destination) || 'folder'}
                          <ArrowRight className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
