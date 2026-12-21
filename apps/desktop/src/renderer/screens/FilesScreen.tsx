import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronRight,
  Download,
  File,
  FileAudio,
  FileImage,
  FileText,
  FileVideo,
  Folder,
  FolderOpen,
  HardDrive,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type { FsEntry, FsRoot, FsRootKind, PairedDevice } from '@droidbridge/protocol';
import { api } from '../lib/api';
import { cleanError, clsx, formatBytes, formatDateTime } from '../lib/format';
import { useAppStore } from '../store';
import { Button, Checkbox, ConfirmDialog, EmptyState, PageHeader, SectionLabel, Spinner, Tooltip } from '../components/ui';

// Cache isi folder & lokasi per sesi aplikasi: data lama langsung ditampilkan,
// lalu diperbarui di belakang layar begitu respons dari HP masuk.
const rootsCache = new Map<string, FsRoot[]>();
const entriesCache = new Map<string, FsEntry[]>();
const entriesKey = (deviceId: string, rootId: string, parentId?: string) => `${deviceId}|${rootId}|${parentId ?? ''}`;

interface FolderCrumb {
  docId?: string;
  name: string;
}

function rootIcon(kind: FsRootKind) {
  return kind === 'saf' ? <ShieldCheck className="h-4 w-4" strokeWidth={1.8} /> : <HardDrive className="h-4 w-4" strokeWidth={1.8} />;
}

function entryIcon(entry: FsEntry) {
  if (entry.isDirectory) return <Folder className="h-4 w-4 text-zinc-400" fill="currentColor" fillOpacity={0.15} />;
  const mime = entry.mimeType ?? '';
  if (mime.startsWith('image/')) return <FileImage className="h-4 w-4 text-zinc-600" />;
  if (mime.startsWith('video/')) return <FileVideo className="h-4 w-4 text-zinc-600" />;
  if (mime.startsWith('audio/')) return <FileAudio className="h-4 w-4 text-zinc-600" />;
  if (mime.startsWith('text/') || mime === 'application/pdf') return <FileText className="h-4 w-4 text-zinc-600" />;
  return <File className="h-4 w-4 text-zinc-600" />;
}

export function FilesScreen({ device }: { device: PairedDevice }) {
  const pushToast = useAppStore((state) => state.pushToast);
  const setTransferCenterOpen = useAppStore((state) => state.setTransferCenterOpen);
  const beginTask = useAppStore((state) => state.beginTask);
  const endTask = useAppStore((state) => state.endTask);
  const [roots, setRoots] = useState<FsRoot[]>([]);
  const [rootsLoading, setRootsLoading] = useState(false);
  const [rootsError, setRootsError] = useState<string | null>(null);
  const [selectedRootId, setSelectedRootId] = useState<string | null>(null);
  const [crumbs, setCrumbs] = useState<FolderCrumb[]>([]);
  const [entries, setEntries] = useState<FsEntry[]>([]);
  const [entriesLoading, setEntriesLoading] = useState(false);
  const [entriesError, setEntriesError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [importing, setImporting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteIds, setDeleteIds] = useState<string[] | null>(null);
  const requestSeq = useRef(0);

  // Bersihkan kartu progress bila layar ditinggalkan saat masih memuat.
  useEffect(
    () => () => {
      endTask('files-roots');
      endTask('files-entries');
    },
    [endTask],
  );

  const selectedRoot = useMemo(() => roots.find((r) => r.rootId === selectedRootId) ?? null, [roots, selectedRootId]);

  const loadRoots = useCallback(async () => {
    const cached = rootsCache.get(device.id);
    if (cached) {
      setRoots(cached);
      setSelectedRootId((current) => current ?? cached[0]?.rootId ?? null);
    }
    setRootsLoading(!cached);
    setRootsError(null);
    beginTask({ id: 'files-roots', label: 'Memuat lokasi penyimpanan' });
    try {
      const res = await api.fs.roots(device.id);
      rootsCache.set(device.id, res.roots);
      setRoots(res.roots);
      setSelectedRootId((current) => {
        if (current && res.roots.some((r) => r.rootId === current)) return current;
        return res.roots[0]?.rootId ?? null;
      });
    } catch (err) {
      setRootsError(cleanError(err));
    } finally {
      setRootsLoading(false);
      endTask('files-roots');
    }
  }, [device.id, beginTask, endTask]);

  const loadEntries = useCallback(
    async (rootId: string, parentId: string | undefined) => {
      const seq = ++requestSeq.current;
      const key = entriesKey(device.id, rootId, parentId);
      const cached = entriesCache.get(key);
      // Tampilkan isi terakhir yang diketahui (bila ada) sambil mengambil yang terbaru.
      setEntries(cached ?? []);
      setEntriesLoading(true);
      setEntriesError(null);
      setSelected(new Set());
      beginTask({
        id: 'files-entries',
        label: 'Memuat isi folder',
        onCancel: () => {
          // Hasil pembacaan yang masih berjalan diabaikan.
          if (requestSeq.current !== seq) return;
          requestSeq.current += 1;
          setEntriesLoading(false);
          if (!cached) setEntriesError('Pembacaan dibatalkan.');
        },
      });
      try {
        const res = await api.fs.entries(device.id, rootId, parentId);
        if (requestSeq.current !== seq) return;
        const sorted = [...res.entries].sort(
          (a, b) => Number(b.isDirectory) - Number(a.isDirectory) || a.name.localeCompare(b.name, 'id-ID'),
        );
        entriesCache.set(key, sorted);
        setEntries(sorted);
        // Pilihan yang sudah dibuat pada data cache tetap dipertahankan bila item masih ada.
        setSelected((prev) => new Set([...prev].filter((id) => sorted.some((e) => e.docId === id))));
      } catch (err) {
        if (requestSeq.current !== seq) return;
        if (!cached) setEntries([]);
        setEntriesError(cached ? null : cleanError(err));
      } finally {
        if (requestSeq.current === seq) {
          setEntriesLoading(false);
          endTask('files-entries');
        }
      }
    },
    [device.id, beginTask, endTask],
  );

  useEffect(() => {
    setRoots([]);
    setSelectedRootId(null);
    setCrumbs([]);
    setEntries([]);
    if (device.online) void loadRoots();
    else {
      setRootsError('Perangkat sedang offline.');
    }
  }, [device.id, device.online, loadRoots]);

  useEffect(() => {
    if (!selectedRootId) {
      setEntries([]);
      return;
    }
    setCrumbs([{ docId: undefined, name: selectedRoot?.name ?? 'Root' }]);
    void loadEntries(selectedRootId, undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedRootId]);

  const openFolder = (entry: FsEntry) => {
    if (!selectedRootId) return;
    const crumb: FolderCrumb = { docId: entry.docId, name: entry.name };
    setCrumbs((prev) => [...prev, crumb]);
    void loadEntries(selectedRootId, entry.docId);
  };

  const goToCrumb = (index: number) => {
    if (!selectedRootId) return;
    const target = crumbs[index];
    if (!target) return;
    setCrumbs(crumbs.slice(0, index + 1));
    void loadEntries(selectedRootId, target.docId);
  };

  const selectRoot = (rootId: string) => {
    if (rootId === selectedRootId) return;
    setSelectedRootId(rootId);
  };

  const refreshCurrent = () => {
    if (!selectedRootId) {
      void loadRoots();
      return;
    }
    const current = crumbs[crumbs.length - 1];
    void loadEntries(selectedRootId, current?.docId);
  };

  const files = useMemo(() => entries.filter((e) => !e.isDirectory), [entries]);
  const selectedEntries = useMemo(() => files.filter((f) => selected.has(f.docId)), [files, selected]);
  const allFilesSelected = files.length > 0 && files.every((f) => selected.has(f.docId));

  const toggleEntry = (docId: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(docId)) next.delete(docId);
      else next.add(docId);
      return next;
    });
  };

  const toggleAllFiles = (checked: boolean) => {
    setSelected(checked ? new Set(files.map((f) => f.docId)) : new Set());
  };

  const handleDownload = async () => {
    if (!selectedRootId || selectedEntries.length === 0) return;
    const destination = await api.dialog.chooseFolder('Pilih folder tujuan di komputer');
    if (!destination) return;
    setImporting(true);
    try {
      await api.transfers.import({
        deviceId: device.id,
        destination,
        fsItems: selectedEntries.map((entry) => ({
          rootId: selectedRootId,
          docId: entry.docId,
          name: entry.name,
        })),
      });
      setTransferCenterOpen(true);
      pushToast('success', selectedEntries.length > 2 ? `${selectedEntries.length} file akan disimpan sebagai satu file ZIP.` : `${selectedEntries.length} file masuk ke antrean transfer.`);
      setSelected(new Set());
    } catch (err) {
      pushToast('error', cleanError(err));
    } finally {
      setImporting(false);
    }
  };

  const confirmDelete = async () => {
    if (!selectedRootId || !deleteIds || deleteIds.length === 0) return;
    setDeleting(true);
    try {
      const res = await api.fs.delete(device.id, selectedRootId, deleteIds);
      const deleted = new Set(res.deleted);
      if (res.deleted.length > 0) {
        const current = crumbs[crumbs.length - 1];
        const key = entriesKey(device.id, selectedRootId, current?.docId);
        const remaining = entries.filter((entry) => !deleted.has(entry.docId));
        entriesCache.set(key, remaining);
        setEntries(remaining);
        setSelected((prev) => new Set([...prev].filter((id) => !deleted.has(id))));
      }
      if (res.failed.length === 0) {
        pushToast('success', `${res.deleted.length} file dihapus dari HP.`);
      } else if (res.deleted.length > 0) {
        pushToast('error', `${res.deleted.length} file dihapus, ${res.failed.length} gagal: ${res.failed[0]?.message ?? ''}`);
      } else {
        pushToast('error', res.failed[0]?.message ?? 'Gagal menghapus file.');
      }
      setDeleteIds(null);
    } catch (err) {
      pushToast('error', cleanError(err));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col px-8 pt-8">
      <PageHeader
        title="File"
        description={`Folder yang dibagikan dari ${device.name}`}
        actions={
          <>
            <Tooltip content="Muat ulang" side="bottom">
              <Button
                variant="ghost"
                size="icon"
                aria-label="Muat ulang"
                onClick={refreshCurrent}
                loading={rootsLoading || entriesLoading}
                icon={<RefreshCw className="h-3.5 w-3.5" />}
              />
            </Tooltip>
            {selectedEntries.length > 0 && (
              <>
                <Button
                  variant="danger"
                  size="icon"
                  aria-label="Hapus file terpilih"
                  onClick={() => setDeleteIds(selectedEntries.map((entry) => entry.docId))}
                  icon={<Trash2 className="h-3.5 w-3.5" />}
                />
                <Button variant="primary" loading={importing} onClick={() => void handleDownload()} icon={<Download className="h-3.5 w-3.5" />}>
                  Unduh {selectedEntries.length} file
                </Button>
              </>
            )}
          </>
        }
      />

      <div className="mt-6 flex min-h-0 flex-1 gap-6">
        <div className="flex w-52 shrink-0 flex-col">
          <SectionLabel className="mb-2 px-2">Lokasi</SectionLabel>
          <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto pb-6">
            {rootsLoading && roots.length === 0 && (
              <div className="px-2 py-4">
                <Spinner className="h-4 w-4" />
              </div>
            )}
            {rootsError && (
              <div className="px-2 py-2 text-xs leading-relaxed text-zinc-500">
                <span className="text-rose-300">{rootsError}</span>
                <button type="button" onClick={() => void loadRoots()} className="mt-1.5 block text-zinc-300 hover:text-white">
                  Coba lagi
                </button>
              </div>
            )}
            {!rootsLoading && !rootsError && roots.length === 0 && (
              <p className="px-2 py-2 text-xs leading-relaxed text-zinc-500">
                Belum ada folder yang dibagikan. Di HP buka DroidBridge
                <ChevronRight className="mx-0.5 inline h-3 w-3 align-[-2px]" />
                Folder Dibagikan
                <ChevronRight className="mx-0.5 inline h-3 w-3 align-[-2px]" />
                tambahkan folder.
              </p>
            )}
            {roots.map((root) => {
              const active = root.rootId === selectedRootId;
              return (
                <button
                  key={root.rootId}
                  type="button"
                  onClick={() => selectRoot(root.rootId)}
                  title={root.description ?? (root.kind === 'saf' ? 'Folder dibagikan' : 'Media perangkat')}
                  className={clsx(
                    'flex h-8 w-full items-center gap-2.5 rounded-md px-2 text-left text-[13px] transition-colors',
                    active ? 'bg-white/[0.07] font-medium text-zinc-50' : 'text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-100',
                  )}
                >
                  <span className={clsx('shrink-0', active ? 'text-zinc-300' : 'text-zinc-600')}>{rootIcon(root.kind)}</span>
                  <span className="min-w-0 flex-1 truncate">{root.name}</span>
                  {root.kind === 'saf' && <span className="text-[10px] text-zinc-600">SAF</span>}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex min-w-0 flex-1 flex-col border-l border-white/[0.05] pl-6">
          <div className="flex h-8 items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-0.5 overflow-x-auto text-[13px]">
              {crumbs.map((crumb, index) => {
                const last = index === crumbs.length - 1;
                return (
                  <span key={`${crumb.docId ?? 'root'}-${index}`} className="flex shrink-0 items-center gap-0.5">
                    {index > 0 && <ChevronRight className="h-3.5 w-3.5 text-zinc-700" />}
                    <button
                      type="button"
                      onClick={() => goToCrumb(index)}
                      disabled={last}
                      className={clsx(
                        'rounded px-1.5 py-0.5 transition-colors',
                        last ? 'font-medium text-zinc-100' : 'text-zinc-500 hover:text-zinc-200',
                      )}
                    >
                      {crumb.name}
                    </button>
                  </span>
                );
              })}
              {crumbs.length === 0 && <span className="text-zinc-600">Pilih lokasi</span>}
            </div>
            {files.length > 0 && (
              <Checkbox
                checked={allFilesSelected}
                onChange={toggleAllFiles}
                label={<span className="text-[13px] text-zinc-500">Pilih semua</span>}
                className="shrink-0"
              />
            )}
          </div>

          <div className="mt-2 min-h-0 flex-1 overflow-y-auto pb-6">
            {!device.online && (
              <EmptyState className="min-h-full"
                icon={<FolderOpen className="h-6 w-6" />}
                title="Perangkat sedang offline"
                description="Colok lagi HP lewat kabel USB untuk menjelajahi file."
              />
            )}
            {device.online && entriesLoading && entries.length === 0 && (
              <div className="flex min-h-full items-center justify-center py-16">
                <Spinner className="h-5 w-5" />
              </div>
            )}
            {device.online && entriesError && (
              <EmptyState className="min-h-full"
                icon={<Folder className="h-6 w-6" />}
                title="Gagal memuat folder"
                description={entriesError}
                action={
                  <Button variant="secondary" onClick={refreshCurrent} icon={<RefreshCw className="h-3.5 w-3.5" />}>
                    Coba lagi
                  </Button>
                }
              />
            )}
            {device.online && !entriesLoading && !entriesError && entries.length === 0 && selectedRootId && (
              <EmptyState className="min-h-full" icon={<FolderOpen className="h-6 w-6" />} title="Folder kosong" description="Tidak ada file atau subfolder di sini." />
            )}
            {!selectedRootId && device.online && !rootsLoading && !rootsError && (
              <EmptyState className="min-h-full"
                icon={<FolderOpen className="h-6 w-6" />}
                title="Pilih lokasi"
                description="Pilih folder di sebelah kiri untuk melihat isinya."
              />
            )}

            {entries.length > 0 && !entriesError && (
              <table className="w-full border-collapse text-left text-[13px]">
                <thead className="sticky top-0 z-10 bg-[#0e0e10] text-[11px] text-zinc-600">
                  <tr className="border-b border-white/[0.05]">
                    <th className="w-8 py-2 pl-1" />
                    <th className="py-2 pr-2 font-normal">Nama</th>
                    <th className="w-24 px-3 py-2 text-right font-normal">Ukuran</th>
                    <th className="w-40 px-3 py-2 font-normal">Diubah</th>
                  </tr>
                </thead>
                <tbody>
                  {entries.map((entry) => {
                    const isSelected = selected.has(entry.docId);
                    return (
                      <tr
                        key={entry.docId}
                        className={clsx(
                          'group transition-colors',
                          entry.isDirectory ? 'cursor-pointer hover:bg-white/[0.03]' : 'hover:bg-white/[0.02]',
                          isSelected && 'bg-indigo-400/[0.06]',
                        )}
                        onClick={() => {
                          if (entry.isDirectory) openFolder(entry);
                          else toggleEntry(entry.docId);
                        }}
                      >
                        <td className="rounded-l-md py-2 pl-1 align-middle" onClick={(event) => event.stopPropagation()}>
                          {!entry.isDirectory && (
                            <Checkbox
                              checked={isSelected}
                              onChange={() => toggleEntry(entry.docId)}
                              className={clsx(!isSelected && selected.size === 0 && 'opacity-0 group-hover:opacity-100')}
                            />
                          )}
                        </td>
                        <td className="py-2 pr-2">
                          <div className="flex min-w-0 items-center gap-2.5">
                            {entryIcon(entry)}
                            <span className="truncate text-zinc-200">{entry.name}</span>
                          </div>
                        </td>
                        <td className="px-3 py-2 text-right text-xs tabular-nums text-zinc-500">
                          {entry.isDirectory ? '' : formatBytes(entry.sizeBytes)}
                        </td>
                        <td className="rounded-r-md px-3 py-2 text-xs tabular-nums text-zinc-600">
                          {entry.lastModified > 0 ? formatDateTime(entry.lastModified) : ''}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={deleteIds !== null}
        title={deleteIds && deleteIds.length > 1 ? `Hapus ${deleteIds.length} file?` : 'Hapus file ini?'}
        description={`File akan dihapus permanen dari ${device.name}. Tindakan ini tidak bisa dibatalkan.`}
        loading={deleting}
        onConfirm={() => void confirmDelete()}
        onClose={() => setDeleteIds(null)}
      />
    </div>
  );
}
