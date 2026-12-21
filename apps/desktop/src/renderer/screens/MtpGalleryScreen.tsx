import { useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { Check, ChevronDown, Download, Film, Image as ImageIcon, LayoutGrid, List, RefreshCw, Search, Trash2, X } from 'lucide-react';
import type { MtpDevice, MtpMediaItem, PreviewResult } from '@droidbridge/protocol';
import { api } from '../lib/api';
import { cleanError, clsx, dayKey, formatBytes, formatDateTime, formatDayGroup } from '../lib/format';
import { useAppStore } from '../store';
import { Button, Checkbox, ConfirmDialog, EmptyState, PageHeader, Spinner, Tooltip } from '../components/ui';
import { MediaViewer } from '../components/MediaViewer';
import { ChargingOnlyNotice, EntryThumb, SlowModeNotice, forgetThumbs, mediaItemFor, thumbCache, thumbKey } from '../components/MtpShared';
import usbTransferModeImage from '../assets/usb-transfer-mode.png';

type GalleryFilter = 'all' | 'image' | 'video';
type ViewMode = 'list' | 'grid';

const VIEW_MODE_KEY = 'droidbridge.gallery.viewMode';
const DETAIL_ROW_HEIGHT = 48;

function loadViewMode(): ViewMode {
  try {
    return localStorage.getItem(VIEW_MODE_KEY) === 'list' ? 'list' : 'grid';
  } catch {
    return 'grid';
  }
}

const VIDEO_EXTENSIONS = new Set(['mp4', 'mkv', 'mov', 'avi', 'webm', '3gp', 'm4v']);

function isVideo(item: MtpMediaItem): boolean {
  const dot = item.name.lastIndexOf('.');
  return dot >= 0 && VIDEO_EXTENSIONS.has(item.name.slice(dot + 1).toLowerCase());
}

/** Waktu untuk urutan & grup tanggal: waktu diubah (biasanya = waktu foto diambil), atau waktu dibuat. */
function timestampOf(item: MtpMediaItem): number {
  return item.modified ?? item.created ?? 0;
}

/** Selama mode cas, galeri dipindai ulang diam-diam sampai penyimpanan HP muncul. */
const CHARGING_RECHECK_MS = 3_000;

interface HeaderEntry {
  type: 'header';
  key: string;
  groupKey: string;
  label: string;
  count: number;
  itemIds: string[];
  collapsed: boolean;
}

interface RowEntry {
  type: 'row';
  key: string;
  items: MtpMediaItem[];
}

interface ItemEntry {
  type: 'item';
  key: string;
  item: MtpMediaItem;
}

type GridEntry = HeaderEntry | RowEntry | ItemEntry;

function Tile({
  item,
  size,
  selected,
  selectionMode,
  onToggle,
  onOpen,
}: {
  item: MtpMediaItem;
  size: number;
  selected: boolean;
  selectionMode: boolean;
  onToggle: () => void;
  onOpen: () => void;
}) {
  const video = isVideo(item);
  const Icon = video ? Film : ImageIcon;
  return (
    <div
      className={clsx(
        'group relative shrink-0 overflow-hidden rounded-lg bg-white/[0.03] transition-shadow duration-150',
        selected && 'ring-2 ring-indigo-400 ring-offset-2 ring-offset-[#0e0e10]',
      )}
      style={{ width: size, height: size }}
    >
      <button
        type="button"
        onClick={() => {
          if (selectionMode) onToggle();
          else onOpen();
        }}
        className={clsx('absolute inset-0 h-full w-full', selectionMode ? 'cursor-pointer' : 'cursor-zoom-in')}
      >
        <EntryThumb
          entry={item}
          className="h-full w-full"
          fallback={<Icon className="h-6 w-6 text-zinc-700" />}
        />
        <div className="pointer-events-none absolute inset-0 bg-black/0 transition-colors group-hover:bg-black/15" />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent px-2 pb-1.5 pt-6 opacity-0 transition-opacity group-hover:opacity-100">
          <p className="truncate text-[11px] text-white">{item.name}</p>
        </div>
        {video && (
          <span className="pointer-events-none absolute bottom-1.5 right-1.5 rounded bg-black/60 px-1.5 py-px text-[10px] font-medium text-white group-hover:opacity-0">
            Video
          </span>
        )}
      </button>
      <button
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          onToggle();
        }}
        aria-label={selected ? 'Batalkan pilihan' : 'Pilih media'}
        className={clsx(
          'absolute left-2 top-2 z-10 flex h-5 w-5 items-center justify-center rounded-full border transition-all',
          selected
            ? 'border-indigo-400 bg-indigo-400 text-zinc-950 opacity-100'
            : clsx(
                'border-white/70 bg-black/20 text-transparent hover:bg-black/40 group-hover:opacity-100',
                selectionMode ? 'opacity-100' : 'opacity-0',
              ),
        )}
      >
        <Check className="h-3 w-3" strokeWidth={3.2} />
      </button>
    </div>
  );
}

/** Galeri mode dasar (MTP): foto & video dari DCIM, Pictures, dan Movies, dibaca lewat Windows. */
export function MtpGalleryScreen({ device }: { device: MtpDevice }) {
  const pushToast = useAppStore((state) => state.pushToast);
  const setTransferCenterOpen = useAppStore((state) => state.setTransferCenterOpen);
  const setMtpChargingOnly = useAppStore((state) => state.setMtpChargingOnly);
  const gallery = useAppStore((state) => state.mtpGallery);
  const scan = useAppStore((state) => state.scanMtpGallery);
  const removeMtpGalleryItems = useAppStore((state) => state.removeMtpGalleryItems);

  const [kind, setKind] = useState<GalleryFilter>('all');
  const [viewMode, setViewMode] = useState<ViewMode>(loadViewMode);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [importing, setImporting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteIds, setDeleteIds] = useState<string[] | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [viewing, setViewing] = useState<MtpMediaItem | null>(null);
  const [viewingOrigin, setViewingOrigin] = useState<DOMRect | null>(null);
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrollWidth, setScrollWidth] = useState(0);

  const ownGallery = gallery.deviceId === device.id;
  const scanning = ownGallery && gallery.status === 'scanning';
  const allItems = ownGallery ? gallery.items : [];

  // Hasil pemindaian disimpan di store: pindah tab tidak memindai ulang, HP lain/baru dipindai otomatis.
  useEffect(() => {
    const state = useAppStore.getState().mtpGallery;
    if (state.deviceId !== device.id || state.status !== 'done') {
      if (state.deviceId === device.id && state.status === 'scanning') return;
      void scan(device);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [device.id]);

  // Thumbnail yang masih mengantre tidak dibutuhkan lagi setelah layar ditutup.
  useEffect(() => () => void api.mtp.cancelThumbnails(), []);

  // HP terbaca tapi tanpa penyimpanan = mode USB "Hanya mengisi daya".
  // Sebelum jumlah penyimpanan diketahui, pakai status cas terakhir (juga dari layar File) agar sama dengannya.
  const knownChargingOnly = useAppStore((state) => state.mtpChargingOnly);
  const storages = ownGallery ? gallery.storages : null;
  const chargingOnly =
    gallery.status !== 'error' && (storages === 0 || (storages === null && knownChargingOnly));
  // HP belum terbaca sama sekali: tampilkan spinner seperti layar File, bukan skeleton.
  const readingDevice = !chargingOnly && storages === null && (scanning || gallery.deviceId !== device.id);
  useEffect(() => {
    if (storages !== null) setMtpChargingOnly(storages === 0);
  }, [storages, setMtpChargingOnly]);

  // Begitu user memilih "Transfer file" di HP, galeri langsung dipindai tanpa perlu muat ulang.
  useEffect(() => {
    if (!chargingOnly || scanning) return;
    const timer = setTimeout(() => void scan(device, { silent: true }), CHARGING_RECHECK_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chargingOnly, scanning, device.id]);

  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchInput.trim().toLowerCase()), 200);
    return () => clearTimeout(timer);
  }, [searchInput]);

  // Pilihan yang file-nya hilang setelah pindai ulang dibuang.
  useEffect(() => {
    if (selected.size === 0) return;
    const ids = new Set(allItems.map((item) => item.id));
    if ([...selected].some((id) => !ids.has(id))) {
      setSelected((prev) => new Set([...prev].filter((id) => ids.has(id))));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allItems]);

  const items = useMemo(() => {
    const filtered = allItems.filter((item) => {
      if (kind === 'video' && !isVideo(item)) return false;
      if (kind === 'image' && isVideo(item)) return false;
      if (search && !item.name.toLowerCase().includes(search) && !item.folder.toLowerCase().includes(search)) return false;
      return true;
    });
    return filtered.sort((a, b) => timestampOf(b) - timestampOf(a) || a.name.localeCompare(b.name, 'id-ID'));
  }, [allItems, kind, search]);

  // Ukur lebar area scroll untuk grid virtual.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const update = () => setScrollWidth(el.clientWidth);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const contentWidth = Math.max(0, scrollWidth - 64);
  const gap = 6;
  const cols =
    contentWidth <= 0 ? 3 : contentWidth < 540 ? 2 : contentWidth < 760 ? 3 : contentWidth < 1000 ? 4 : contentWidth < 1280 ? 5 : 6;
  const tileSize = contentWidth > 0 ? Math.max(92, Math.floor((contentWidth - gap * (cols - 1)) / cols)) : 160;

  const toggleCollapsed = (groupKey: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(groupKey)) next.delete(groupKey);
      else next.add(groupKey);
      return next;
    });

  const entries = useMemo<GridEntry[]>(() => {
    const groups: { key: string; label: string; items: MtpMediaItem[] }[] = [];
    for (const item of items) {
      const ts = timestampOf(item);
      const key = dayKey(ts);
      const last = groups[groups.length - 1];
      if (last && last.key === key) last.items.push(item);
      else groups.push({ key, label: formatDayGroup(ts), items: [item] });
    }
    const result: GridEntry[] = [];
    for (const group of groups) {
      const isCollapsed = collapsed.has(group.key);
      result.push({
        type: 'header',
        key: `h:${group.key}`,
        groupKey: group.key,
        label: group.label,
        count: group.items.length,
        itemIds: group.items.map((item) => item.id),
        collapsed: isCollapsed,
      });
      if (isCollapsed) continue;
      if (viewMode === 'list') {
        for (const item of group.items) {
          result.push({ type: 'item', key: `i:${item.id}`, item });
        }
        continue;
      }
      for (let i = 0; i < group.items.length; i += cols) {
        result.push({ type: 'row', key: `r:${group.items[i]?.id ?? i}:${i}`, items: group.items.slice(i, i + cols) });
      }
    }
    return result;
  }, [items, cols, collapsed, viewMode]);

  const virtualizer = useVirtualizer({
    count: entries.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (index) => {
      const entry = entries[index];
      if (entry?.type === 'item') return DETAIL_ROW_HEIGHT;
      if (entry?.type === 'header') return viewMode === 'list' ? 44 : 52;
      return tileSize + gap;
    },
    overscan: 3,
  });

  useEffect(() => {
    virtualizer.measure();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cols, tileSize, entries.length, collapsed, viewMode]);

  const toggleSelect = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const toggleGroupSelect = (ids: string[], checked: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (checked) next.add(id);
        else next.delete(id);
      }
      return next;
    });

  const changeViewMode = (mode: ViewMode) => {
    setViewMode(mode);
    try {
      localStorage.setItem(VIEW_MODE_KEY, mode);
    } catch {
      // penyimpanan tidak tersedia; pilihan hanya berlaku selama sesi
    }
  };

  const importItems = async (list: MtpMediaItem[]) => {
    const destination = await api.dialog.chooseFolder('Pilih folder tujuan di komputer');
    if (!destination) return false;
    await api.mtp.import({
      deviceId: device.id,
      deviceName: device.name,
      // Tanpa `folder`: impor hanya butuh data entri.
      items: list.map(({ folder: _folder, ...entry }) => entry),
      destination,
    });
    setTransferCenterOpen(true);
    return true;
  };

  const handleImportSelected = async () => {
    const list = allItems.filter((item) => selected.has(item.id));
    if (list.length === 0) return;
    setImporting(true);
    try {
      if (await importItems(list)) {
        pushToast('success', `${list.length} media masuk ke antrean transfer.`);
        setSelected(new Set());
      }
    } catch (err) {
      pushToast('error', cleanError(err));
    } finally {
      setImporting(false);
    }
  };

  const downloadViewing = async (item: MtpMediaItem) => {
    try {
      if (await importItems([item])) {
        pushToast('success', `${item.name} masuk ke antrean transfer.`);
        setViewing(null);
      }
    } catch (err) {
      pushToast('error', cleanError(err));
    }
  };

  const confirmDelete = async () => {
    if (!deleteIds || deleteIds.length === 0) return;
    setDeleting(true);
    try {
      const res = await api.mtp.delete(deleteIds);
      const deleted = new Set(res.deleted);
      if (res.deleted.length > 0) {
        removeMtpGalleryItems(res.deleted);
        forgetThumbs(res.deleted);
        if (viewing && deleted.has(viewing.id)) setViewing(null);
        setSelected((prev) => new Set([...prev].filter((id) => !deleted.has(id))));
      }
      if (res.failed.length === 0) {
        pushToast('success', `${res.deleted.length} media dihapus dari HP.`);
      } else if (res.deleted.length > 0) {
        pushToast('error', `${res.deleted.length} media dihapus, ${res.failed.length} gagal: ${res.failed[0]?.message ?? ''}`);
      } else {
        pushToast('error', res.failed[0]?.message ?? 'Gagal menghapus media.');
      }
      setDeleteIds(null);
    } catch (err) {
      pushToast('error', cleanError(err));
    } finally {
      setDeleting(false);
    }
  };

  const openViewer = (item: MtpMediaItem) => {
    const thumb = document.querySelector<HTMLElement>(`[data-media-id="${CSS.escape(item.id)}"]`);
    setViewingOrigin(thumb ? thumb.getBoundingClientRect() : null);
    setViewing(item);
  };

  useEffect(() => {
    if (!viewing) {
      setPreview(null);
      setPreviewError(null);
      setPreviewLoading(false);
      return;
    }
    let cancelled = false;
    setPreview(null);
    setPreviewError(null);
    setPreviewLoading(true);
    api.mtp
      .preview(viewing.id, viewing.name, viewing.size)
      .then((res) => {
        if (!cancelled) setPreview(res);
      })
      .catch((err) => {
        if (!cancelled) setPreviewError(cleanError(err));
      })
      .finally(() => {
        if (!cancelled) setPreviewLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [viewing]);

  const description = scanning
    ? `Memindai... ${allItems.length.toLocaleString('id-ID')} ditemukan`
    : allItems.length > 0
      ? `${allItems.length.toLocaleString('id-ID')} foto & video`
      : `Foto & video di ${device.name}`;

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <div className="shrink-0 px-8 pt-8">
        <PageHeader
          title="Galeri"
          description={description}
          actions={
            <Tooltip content={scanning && !chargingOnly ? 'Memindai...' : 'Pindai ulang'} side="bottom">
              <Button
                variant="ghost"
                size="icon"
                aria-label="Pindai ulang"
                loading={scanning && !chargingOnly}
                disabled={chargingOnly}
                onClick={() => void scan(device)}
                icon={<RefreshCw className="h-3.5 w-3.5" />}
              />
            </Tooltip>
          }
        />

        <div className="mt-5">{chargingOnly ? <ChargingOnlyNotice /> : <SlowModeNotice />}</div>

        {!chargingOnly && (
          <div className="mt-5 flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-0.5">
              {(
                [
                  { id: 'all', label: 'Semua' },
                  { id: 'image', label: 'Foto' },
                  { id: 'video', label: 'Video' },
                ] as const
              ).map((option) => (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => setKind(option.id)}
                  className={clsx(
                    'h-7 rounded-md px-2.5 text-[13px] transition-colors',
                    kind === option.id ? 'bg-white/[0.08] font-medium text-zinc-50' : 'text-zinc-500 hover:text-zinc-200',
                  )}
                >
                  {option.label}
                </button>
              ))}
            </div>

            <div className="relative min-w-[200px] max-w-sm flex-1">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
              <input
                value={searchInput}
                onChange={(event) => setSearchInput(event.target.value)}
                placeholder="Cari nama file atau folder"
                className="h-8 w-full rounded-md bg-white/[0.04] pl-8 pr-8 text-[13px] text-zinc-100 placeholder:text-zinc-600 outline-none ring-1 ring-inset ring-transparent transition-shadow focus:ring-white/20"
              />
              {searchInput && (
                <button
                  type="button"
                  onClick={() => setSearchInput('')}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-1 text-zinc-500 hover:text-zinc-100"
                  aria-label="Hapus pencarian"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <div className="ml-auto flex shrink-0 items-center rounded-lg bg-white/[0.04] p-0.5 ring-1 ring-white/[0.06]">
              {(
                [
                  { mode: 'list', label: 'Tampilan detail', icon: List },
                  { mode: 'grid', label: 'Tampilan kartu', icon: LayoutGrid },
                ] as const
              ).map(({ mode, label, icon: Icon }) => (
                <Tooltip key={mode} content={label} side="bottom">
                  <button
                    type="button"
                    aria-label={label}
                    aria-pressed={viewMode === mode}
                    onClick={() => changeViewMode(mode)}
                    className={clsx(
                      'flex h-6 w-7 items-center justify-center rounded-md transition-colors',
                      viewMode === mode ? 'bg-white/[0.1] text-zinc-100' : 'text-zinc-500 hover:text-zinc-300',
                    )}
                  >
                    <Icon className="h-3.5 w-3.5" />
                  </button>
                </Tooltip>
              ))}
            </div>
          </div>
        )}

      </div>

      <div
        ref={scrollRef}
        className={clsx('mt-4 min-h-0 flex-1 px-8', chargingOnly ? 'overflow-hidden' : 'overflow-y-auto', items.length > 0 && 'pb-24')}
      >
        {chargingOnly && (
          <EmptyState
            className="min-h-full py-6"
            icon={
              <img
                src={usbTransferModeImage}
                alt="Pengaturan USB di HP: pilih Transfer file"
                className="h-40 w-auto max-w-full object-contain"
              />
            }
            title="Menunggu mode Transfer file"
            description='HP sedang dalam mode mengisi daya. Pilih "Transfer file" di notifikasi USB HP; galeri akan dimuat otomatis.'
          />
        )}

        {readingDevice && (
          <div className="flex min-h-full animate-fade-in flex-col items-center justify-center gap-3 py-16" role="status">
            <Spinner className="h-6 w-6" />
            <p className="text-xs text-zinc-500">Membaca HP...</p>
          </div>
        )}

        {!chargingOnly && !readingDevice && scanning && allItems.length === 0 && (
          <div className="pt-4">
            <div className="grid grid-cols-3 gap-1.5 lg:grid-cols-4 xl:grid-cols-6">
              {Array.from({ length: 12 }).map((_, index) => (
                <div key={index} className="aspect-square rounded-lg shimmer" />
              ))}
            </div>
          </div>
        )}

        {!chargingOnly && !scanning && gallery.status === 'error' && allItems.length === 0 && (
          <EmptyState
            className="min-h-full"
            icon={<ImageIcon className="h-6 w-6" />}
            title="Galeri belum bisa dimuat"
            description={`${gallery.error ?? 'Gagal membaca HP.'} Pastikan layar HP tidak terkunci dan mode USB "Transfer file" dipilih.`}
            action={
              <Button variant="secondary" onClick={() => void scan(device)} icon={<RefreshCw className="h-3.5 w-3.5" />}>
                Coba lagi
              </Button>
            }
          />
        )}

        {!chargingOnly && !scanning && gallery.status === 'cancelled' && allItems.length === 0 && (
          <EmptyState
            className="min-h-full"
            icon={<ImageIcon className="h-6 w-6" />}
            title="Pemindaian dibatalkan"
            description="Pindai ulang untuk melihat foto & video di HP."
            action={
              <Button variant="secondary" onClick={() => void scan(device)} icon={<RefreshCw className="h-3.5 w-3.5" />}>
                Pindai ulang
              </Button>
            }
          />
        )}

        {!chargingOnly && !scanning && gallery.status === 'done' && items.length === 0 && (
          <EmptyState
            className="min-h-full"
            icon={<ImageIcon className="h-6 w-6" />}
            title={search || kind !== 'all' ? 'Tidak ada media yang cocok' : 'Belum ada foto atau video'}
            description={
              search || kind !== 'all'
                ? 'Coba kata kunci lain atau ubah filter.'
                : 'Tidak ada foto atau video di folder DCIM, Pictures, maupun Movies.'
            }
            action={
              search ? (
                <Button variant="secondary" onClick={() => setSearchInput('')}>
                  Hapus pencarian
                </Button>
              ) : undefined
            }
          />
        )}

        {!chargingOnly && items.length > 0 && viewMode === 'list' && (
          <div className="sticky top-0 z-10 flex items-center gap-3 bg-[#0e0e10] px-2 py-2 text-[11px] uppercase tracking-wide text-zinc-600">
            <span className="w-4 shrink-0" />
            <span className="w-8 shrink-0" />
            <span className="min-w-0 flex-1">Nama</span>
            <span className="w-24 shrink-0 text-right">Ukuran</span>
            <span className="w-40 shrink-0 text-right">Diubah</span>
            <span className="w-40 shrink-0 text-right">Dibuat</span>
          </div>
        )}

        {!chargingOnly && items.length > 0 && (
          <div className="relative" style={{ height: virtualizer.getTotalSize() + 12 }}>
            {virtualizer.getVirtualItems().map((virtualRow) => {
              const entry = entries[virtualRow.index];
              if (!entry) return null;
              if (entry.type === 'header') {
                const groupAllSelected = entry.itemIds.every((id) => selected.has(id));
                const groupSomeSelected = !groupAllSelected && entry.itemIds.some((id) => selected.has(id));
                return (
                  <div
                    key={entry.key}
                    className={clsx(
                      'absolute left-0 right-0 flex justify-between gap-3',
                      viewMode === 'list' ? 'items-center pb-1' : 'items-end pb-2.5',
                    )}
                    style={{ top: virtualRow.start, height: virtualRow.size }}
                  >
                    <button
                      type="button"
                      onClick={() => toggleCollapsed(entry.groupKey)}
                      aria-expanded={!entry.collapsed}
                      className="group -ml-1 flex min-w-0 items-center gap-1.5 rounded-md px-1 py-0.5 text-left transition-colors hover:bg-white/[0.04]"
                    >
                      <ChevronDown
                        className={clsx(
                          'h-3.5 w-3.5 shrink-0 text-zinc-500 transition-transform group-hover:text-zinc-300',
                          entry.collapsed && '-rotate-90',
                        )}
                      />
                      <h3 className="truncate text-[13px] font-medium text-zinc-200">{entry.label}</h3>
                      <span className="text-xs tabular-nums text-zinc-600">{entry.count}</span>
                    </button>
                    <Checkbox
                      checked={groupAllSelected}
                      onChange={(checked) => toggleGroupSelect(entry.itemIds, checked)}
                      label={
                        <span className="text-xs text-zinc-500">
                          {groupSomeSelected
                            ? `${entry.itemIds.filter((id) => selected.has(id)).length} dipilih`
                            : 'Pilih semua'}
                        </span>
                      }
                      className="shrink-0"
                    />
                  </div>
                );
              }
              if (entry.type === 'item') {
                const item = entry.item;
                const isSelected = selected.has(item.id);
                return (
                  <div
                    key={entry.key}
                    className={clsx(
                      'absolute inset-x-0 flex cursor-pointer items-center gap-3 rounded-md px-2 text-[13px] transition-colors',
                      isSelected ? 'bg-white/[0.05]' : 'hover:bg-white/[0.03]',
                    )}
                    style={{ top: virtualRow.start, height: virtualRow.size }}
                    onClick={() => {
                      if (selected.size > 0) toggleSelect(item.id);
                      else openViewer(item);
                    }}
                  >
                    <span className="flex shrink-0" onClick={(event) => event.stopPropagation()}>
                      <Checkbox checked={isSelected} onChange={() => toggleSelect(item.id)} />
                    </span>
                    <EntryThumb
                      entry={item}
                      className="h-8 w-8 shrink-0 rounded bg-white/[0.03]"
                      fallback={
                        isVideo(item) ? (
                          <Film className="h-4 w-4 text-zinc-600" />
                        ) : (
                          <ImageIcon className="h-4 w-4 text-zinc-600" />
                        )
                      }
                    />
                    <span className="min-w-0 flex-1 truncate text-zinc-200">{item.name}</span>
                    <span className="w-24 shrink-0 text-right text-xs tabular-nums text-zinc-500">
                      {item.size === null ? '—' : formatBytes(item.size)}
                    </span>
                    <span className="w-40 shrink-0 text-right text-xs tabular-nums text-zinc-500">
                      {item.modified ? formatDateTime(item.modified) : '—'}
                    </span>
                    <span className="w-40 shrink-0 text-right text-xs tabular-nums text-zinc-500">
                      {item.created ? formatDateTime(item.created) : '—'}
                    </span>
                  </div>
                );
              }
              return (
                <div key={entry.key} className="absolute left-0 flex" style={{ top: virtualRow.start, height: tileSize, gap }}>
                  {entry.items.map((item) => (
                    <Tile
                      key={item.id}
                      item={item}
                      size={tileSize}
                      selected={selected.has(item.id)}
                      selectionMode={selected.size > 0}
                      onToggle={() => toggleSelect(item.id)}
                      onOpen={() => openViewer(item)}
                    />
                  ))}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {selected.size > 0 && (
        <div className="pointer-events-none absolute inset-x-0 bottom-6 z-20 flex justify-center">
          <div className="pointer-events-auto flex items-center gap-1.5 rounded-xl bg-[#1c1c1f] p-1.5 pl-4 shadow-xl shadow-black/40 ring-1 ring-white/[0.08] animate-slide-up">
            <span className="text-[13px] tabular-nums text-zinc-200">{selected.size} dipilih</span>
            <Button variant="outline" size="sm" className="ml-2" onClick={() => setSelected(new Set())}>
              Batal
            </Button>
            <Button
              variant="danger"
              size="sm"
              aria-label="Hapus media terpilih"
              onClick={() => setDeleteIds([...selected])}
              icon={<Trash2 className="h-3.5 w-3.5" />}
            />
            <Button
              variant="primary"
              size="sm"
              loading={importing}
              onClick={() => void handleImportSelected()}
              icon={<Download className="h-3.5 w-3.5" />}
            >
              Simpan ke PC
            </Button>
          </div>
        </div>
      )}

      {viewing && (
        <MediaViewer
          key={viewing.id}
          item={mediaItemFor(viewing, viewing.folder.split('/').join(' / '), isVideo(viewing) ? 'video' : 'image')}
          origin={viewingOrigin}
          thumbSrc={thumbCache.get(thumbKey(viewing)) ?? null}
          preview={preview}
          loading={previewLoading}
          error={previewError}
          onClose={() => setViewing(null)}
          onDownload={() => void downloadViewing(viewing)}
          onDelete={() => setDeleteIds([viewing.id])}
        />
      )}

      <ConfirmDialog
        open={deleteIds !== null}
        title={deleteIds && deleteIds.length > 1 ? `Hapus ${deleteIds.length} media?` : 'Hapus media ini?'}
        description={`Media akan dihapus permanen dari ${device.name}. Tindakan ini tidak bisa dibatalkan.`}
        loading={deleting}
        onConfirm={() => void confirmDelete()}
        onClose={() => setDeleteIds(null)}
      />
    </div>
  );
}
