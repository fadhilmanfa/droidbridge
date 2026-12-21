import { useRef } from 'react';
import { X } from 'lucide-react';
import { useAppStore, type BackgroundTask } from '../store';
import { clsx } from '../lib/format';
import { PresenceItem, useCappedListHeight, usePresence } from './ui';

const MAX_VISIBLE = 3;

/**
 * Tumpukan progress di kanan bawah (gaya Android Studio): setiap proses
 * pengambilan data — galeri, isi folder, dst. — tampil sebagai satu kartu kecil.
 */
export function TaskTray() {
  const tasks = useAppStore((state) => state.tasks);
  const order = useAppStore((state) => state.taskOrder);
  const endTask = useAppStore((state) => state.endTask);
  const currentDeviceId = useAppStore((state) => state.currentDeviceId);
  const syncProgress = useAppStore((state) => state.syncProgress);
  const transferCenterOpen = useAppStore((state) => state.transferCenterOpen);
  const listRef = useRef<HTMLDivElement>(null);
  const maxHeight = useCappedListHeight(listRef, MAX_VISIBLE);

  const list: BackgroundTask[] = order.map((id) => tasks[id]).filter((t): t is BackgroundTask => Boolean(t));

  // Sinkronisasi galeri berjalan di proses utama; tampilkan dari event progress-nya.
  if (
    syncProgress &&
    syncProgress.deviceId === currentDeviceId &&
    (syncProgress.phase === 'start' || syncProgress.phase === 'page')
  ) {
    list.unshift({
      id: 'gallery-sync',
      label: 'Mengambil data galeri',
      detail: syncProgress.loaded ? `${syncProgress.loaded.toLocaleString('id-ID')} item` : undefined,
    });
  }

  // Kartu yang selesai tetap dirender sebentar untuk animasi keluar (turun).
  const entries = usePresence(list, (task) => task.id);
  if (entries.length === 0) return null;

  return (
    <div
      className={clsx(
        'pointer-events-none fixed bottom-3 z-30 w-[264px] transition-[right] duration-300 ease-out',
        // Jangan menimpa panel Transfer yang juga ada di kanan bawah.
        transferCenterOpen ? 'right-[424px]' : 'right-4',
      )}
    >
      {/* Lebih dari 3 kartu: tinggi dibatasi dan sisanya di-scroll. Padding kecil agar bayangan kartu tidak terpotong. */}
      <div
        ref={listRef}
        className={clsx('flex flex-col-reverse px-1 pb-1', maxHeight !== undefined && 'pointer-events-auto overflow-y-auto')}
        style={{ maxHeight }}
      >
      {entries.map(({ key, item: task, ...entry }) => (
        <PresenceItem key={key} entry={entry} className="pt-2">
        <div className="pointer-events-auto rounded-lg bg-[#161618] px-3 py-2.5 ring-1 ring-white/[0.07] shadow-lg shadow-black/40">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="truncate text-zinc-300">{task.label}</span>
            <div className="flex shrink-0 items-center gap-1.5">
              {task.detail && <span className="tabular-nums text-zinc-600">{task.detail}</span>}
              {task.onCancel && (
                <button
                  type="button"
                  aria-label="Batalkan proses"
                  title="Batalkan"
                  onClick={() => {
                    task.onCancel?.();
                    endTask(task.id);
                  }}
                  className="-mr-1 flex h-5 w-5 items-center justify-center rounded text-zinc-500 transition-colors hover:bg-white/[0.08] hover:text-zinc-200"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          </div>
          {task.note && (
            <p className="mt-0.5 truncate text-[11px] text-zinc-600" title={task.note}>
              {task.note}
            </p>
          )}
          <div className="relative mt-2 h-[3px] w-full overflow-hidden rounded-full bg-white/[0.06] indeterminate-bar" />
        </div>
        </PresenceItem>
      ))}
      </div>
    </div>
  );
}
