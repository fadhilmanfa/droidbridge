import { useRef } from 'react';
import { X } from 'lucide-react';
import type { TransferProgress } from '@droidbridge/protocol';
import { useAppStore } from '../store';
import { api } from '../lib/api';
import { cleanError, formatBytes, formatEta, formatSpeed } from '../lib/format';
import { clsx } from '../lib/format';
import { PresenceItem, ProgressBar, StatusDot, useCappedListHeight, usePresence, usePresenceFlag } from './ui';

const MAX_VISIBLE = 3;

const STATUS_LABEL: Record<TransferProgress['status'], string> = {
  queued: 'Menunggu',
  running: 'Berjalan',
  completed: 'Selesai',
  failed: 'Gagal',
  cancelled: 'Dibatalkan',
  interrupted: 'Terputus',
};

function statusTone(status: TransferProgress['status']): 'neutral' | 'success' | 'warning' | 'danger' | 'accent' {
  switch (status) {
    case 'completed':
      return 'success';
    case 'failed':
      return 'danger';
    case 'cancelled':
    case 'interrupted':
      return 'warning';
    case 'running':
      return 'accent';
    default:
      return 'neutral';
  }
}

export function TransferCenter() {
  const open = useAppStore((state) => state.transferCenterOpen);
  // Panel tetap terpasang sebentar setelah ditutup agar animasi turun sempat berjalan.
  const { mounted, leaving } = usePresenceFlag(open);
  if (!mounted) return null;
  return <TransferPanel leaving={leaving} />;
}

function TransferPanel({ leaving }: { leaving: boolean }) {
  const transfers = useAppStore((state) => state.transfers);
  const order = useAppStore((state) => state.transferOrder);
  const devices = useAppStore((state) => state.devices);
  const setOpen = useAppStore((state) => state.setTransferCenterOpen);
  const pushToast = useAppStore((state) => state.pushToast);
  const listRef = useRef<HTMLDivElement>(null);
  // Maksimal 3 kartu transfer terlihat; sisanya di-scroll.
  const maxHeight = useCappedListHeight(listRef, MAX_VISIBLE);

  const jobs = order.map((id) => transfers[id]).filter((job): job is TransferProgress => Boolean(job));
  // Kartu transfer baru naik masuk; yang dihapus turun keluar.
  const entries = usePresence(jobs, (job) => job.jobId);
  const activeCount = jobs.filter((job) => ['queued', 'running'].includes(job.status)).length;

  const handleCancel = async (job: TransferProgress) => {
    try {
      await api.transfers.cancel(job.jobId);
    } catch (err) {
      pushToast('error', cleanError(err));
    }
  };

  return (
    <div
      className={clsx(
        'fixed bottom-4 right-4 z-40 flex max-h-[80vh] w-[400px] flex-col overflow-hidden rounded-xl bg-[#161618] ring-1 ring-white/[0.07] shadow-2xl shadow-black/50',
        leaving ? 'animate-card-out' : 'animate-card-in',
      )}
    >
      <div className="flex items-center justify-between px-4 pb-2 pt-3">
        <h3 className="text-[13px] font-medium text-zinc-100">
          Transfer
          {activeCount > 0 && <span className="ml-1.5 font-normal text-zinc-500">{activeCount} aktif</span>}
        </h3>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="-mr-1.5 rounded-md p-1.5 text-zinc-500 transition-colors hover:bg-white/[0.06] hover:text-zinc-100"
          aria-label="Tutup panel transfer"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div
        ref={listRef}
        className="min-h-0 flex-1 divide-y divide-white/[0.05] overflow-y-auto px-4 pb-2"
        style={{ maxHeight }}
      >
        {jobs.length === 0 && (
          <p className="py-8 text-center text-xs text-zinc-600">
            Belum ada transfer. Impor dari Galeri/File atau jalankan Backup.
          </p>
        )}
        {entries.map(({ key, item: job, ...entry }) => {
          const active = job.status === 'queued' || job.status === 'running';
          const deviceName = devices.find((d) => d.id === job.deviceId)?.name ?? 'Perangkat';
          const ratio = job.bytesTotal > 0 ? job.bytesDone / job.bytesTotal : undefined;
          return (
            <PresenceItem key={key} entry={entry} className="py-3">
              <div className="flex items-center justify-between gap-3">
                <p className="min-w-0 truncate text-[13px] text-zinc-200">{job.label}</p>
                <span className="flex shrink-0 items-center gap-1.5 text-[11px] text-zinc-500">
                  <StatusDot tone={statusTone(job.status)} />
                  {STATUS_LABEL[job.status]}
                  {active && (
                    <button
                      type="button"
                      onClick={() => void handleCancel(job)}
                      className="ml-1 rounded p-0.5 text-zinc-500 transition-colors hover:text-rose-300"
                      title="Batalkan"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </span>
              </div>

              {active && (
                <ProgressBar className="mt-2.5" value={ratio} indeterminate={job.bytesTotal === 0} />
              )}

              <p className="mt-1.5 truncate text-[11px] tabular-nums text-zinc-600">
                {deviceName} · {formatBytes(job.bytesDone)}
                {job.bytesTotal > 0 ? ` / ${formatBytes(job.bytesTotal)}` : ''} · {job.filesDone}/{job.filesTotal} file
                {job.filesFailed > 0 ? ` · ${job.filesFailed} gagal` : ''}
                {active ? ` · ${formatSpeed(job.speedBps)} · sisa ${formatEta(job.etaSeconds)}` : ''}
              </p>
              {active && job.currentFile && (
                <p className="mt-0.5 truncate text-[11px] text-zinc-700" title={job.currentFile}>
                  {job.currentFile}
                </p>
              )}
              {job.error && !active && <p className="mt-1 text-[11px] text-rose-300">{job.error}</p>}
            </PresenceItem>
          );
        })}
      </div>
    </div>
  );
}
