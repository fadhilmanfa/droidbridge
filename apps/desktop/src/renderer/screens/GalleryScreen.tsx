import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  Check,
  ChevronDown,
  Download,
  Film,
  Image as ImageIcon,
  Music,
  RefreshCw,
  Search,
  X,
  Cable,
} from 'lucide-react';
import type { MediaItem, PairedDevice, PreviewResult } from '@droidbridge/protocol';
import { api } from '../lib/api';
import {
  cleanError,
  clsx,
  formatDuration,
  dayKey,
  formatDayGroup,
} from '../lib/format';
import { useAppStore } from '../store';
import { Button, Checkbox, EmptyState, PageHeader, Spinner } from '../components/ui';
import { MediaViewer } from '../components/MediaViewer';

const PAGE_SIZE = 120;

type GalleryFilter = 'all' | 'image' | 'video';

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
  items: MediaItem[];
}

type GridEntry = HeaderEntry | RowEntry;

function thumbUrl(deviceId: string, item: MediaItem): string {
  return `app-media://thumb/${encodeURIComponent(deviceId)}/${encodeURIComponent(item.id)}?size=256&v=${item.dateModified}`;
}

function Thumbnail({
  deviceId,
  item,
  selected,
  selectionMode,
  onToggle,
  onOpen,
  size,
}: {
  deviceId: string;
  item: MediaItem;
  selected: boolean;
  selectionMode: boolean;
  onToggle: () => void;
  onOpen: (rect: DOMRect) => void;
  size: number;
}) {
  const src = thumbUrl(deviceId, item);
  // Status dimuat/gagal dicatat per `src` (bukan di-reset lewat useEffect): gambar dari cache
  // bisa selesai dimuat sebelum efek berjalan, dan reset belakangan membuatnya "loading" terus.
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const loaded = loadedSrc === src;
  const failed = failedSrc === src;

  const isVideo = item.kind === 'video';
  const isAudio = item.kind === 'audio';
  const duration = formatDuration(item.durationMs);

  return (
    <div
      className={clsx(
        'group relative shrink-0 overflow-hidden rounded-lg bg-white/[0.03] transition-shadow duration-150',
        selected && 'ring-2 ring-indigo-400 ring-offset-2 ring-offset-[#0e0e10]',
      )}
      style={{ width: size, height: size }}
      data-media-id={item.id}
    >
      <button
        type="button"
        onClick={(event) => onOpen(event.currentTarget.getBoundingClientRect())}
        className="absolute inset-0 h-full w-full cursor-zoom-in"
      >
        {!loaded && !failed && <div className="absolute inset-0 shimmer" />}
        {!loaded && (
          <div className="absolute inset-0 flex items-center justify-center text-zinc-700">
            {isVideo ? <Film className="h-6 w-6" /> : isAudio ? <Music className="h-6 w-6" /> : <ImageIcon className="h-6 w-6" />}
          </div>
        )}
        {!failed && (
          <img
            src={src}
            alt={item.displayName}
            loading="lazy"
            draggable={false}
            ref={(img) => {
              // Sudah selesai dari cache sebelum onLoad terpasang.
              if (img?.complete && img.naturalWidth > 0 && loadedSrc !== src) setLoadedSrc(src);
            }}
            onLoad={() => setLoadedSrc(src)}
            onError={() => setFailedSrc(src)}
            className={clsx(
              'h-full w-full object-cover transition-opacity duration-300',
              loaded ? 'opacity-100' : 'opacity-0',
            )}
          />
        )}
        {failed && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-zinc-600">
            {isVideo ? <Film className="h-6 w-6" /> : isAudio ? <Music className="h-6 w-6" /> : <ImageIcon className="h-6 w-6" />}
            <span className="max-w-[80%] truncate text-[10px]">{item.displayName}</span>
          </div>
        )}
        <div className="pointer-events-none absolute inset-0 bg-black/0 transition-colors group-hover:bg-black/15" />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent px-2 pb-1.5 pt-6 opacity-0 transition-opacity group-hover:opacity-100">
          <p className="truncate text-[11px] text-white">{item.displayName}</p>
        </div>
        {isVideo && (
          <span className="pointer-events-none absolute bottom-1.5 right-1.5 rounded bg-black/60 px-1.5 py-px text-[10px] font-medium tabular-nums text-white group-hover:opacity-0">
            {duration || 'Video'}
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
            : clsx('border-white/70 bg-black/20 text-transparent hover:bg-black/40 group-hover:opacity-100', selectionMode ? 'opacity-100' : 'opacity-0'),
        )}
      >
        <Check className="h-3 w-3" strokeWidth={3.2} />
      </button>
    </div>
  );
}

export function GalleryScreen({ device }: { device: PairedDevice }) {
  const pushToast = useAppStore((state) => state.pushToast);
  const syncProgress = useAppStore((state) => state.syncProgress);
  const setTransferCenterOpen = useAppStore((state) => state.setTransferCenterOpen);

  const [kind, setKind] = useState<GalleryFilter>('all');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [items, setItems] = useState<MediaItem[]>([]);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [importing, setImporting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [lightboxItem, setLightboxItem] = useState<MediaItem | null>(null);
  const [lightboxOrigin, setLightboxOrigin] = useState<DOMRect | null>(null);
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const requestSeq = useRef(0);
  const loadingRef = useRef(false);
  const autoSyncRef = useRef(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const itemsRef = useRef<MediaItem[]>([]);
  const [scrollWidth, setScrollWidth] = useState(0);
  itemsRef.current = items;

  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const loadPage = useCallback(
    async (reset: boolean) => {
      if (!reset && loadingRef.current) return;
      const seq = ++requestSeq.current;
      loadingRef.current = true;
      if (reset) {
        setLoading(true);
        setError(null);
      } else {
        setLoadingMore(true);
      }
      try {
        const offset = reset ? 0 : itemsRef.current.length;
        const res = await api.media.query({
          deviceId: device.id,
          kind,
          query: search || undefined,
          offset,
          limit: PAGE_SIZE,
        });
        if (requestSeq.current !== seq) return;
        if (reset) {
          setItems(res.items);
          setSelected(new Set());
        } else {
          setItems((prev) => {
            const seen = new Set(prev.map((item) => item.id));
            return [...prev, ...res.items.filter((item) => !seen.has(item.id))];
          });
        }
        setTotal(res.total);
        setHasMore(res.hasMore);
        setError(null);
      } catch (err) {
        if (requestSeq.current !== seq) return;
        setError(cleanError(err));
      } finally {
        if (requestSeq.current === seq) {
          loadingRef.current = false;
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [device.id, kind, search],
  );

  /**
   * Muat ulang item yang sudah tampil tanpa mengosongkan layar/pilihan.
   * Dipakai selama sinkronisasi agar media muncul bertahap seiring data masuk.
   */
  const refreshLive = useCallback(async () => {
    if (loadingRef.current) return;
    const seq = requestSeq.current;
    const limit = Math.min(500, Math.max(PAGE_SIZE, itemsRef.current.length));
    try {
      const res = await api.media.query({
        deviceId: device.id,
        kind,
        query: search || undefined,
        offset: 0,
        limit,
      });
      if (requestSeq.current !== seq || loadingRef.current) return;
      setItems((prev) => {
        if (prev.length <= res.items.length) return res.items;
        const seen = new Set(res.items.map((item) => item.id));
        return [...res.items, ...prev.slice(res.items.length).filter((item) => !seen.has(item.id))];
      });
      setTotal(res.total);
      setHasMore(res.hasMore);
      setError(null);
      setLoading(false);
    } catch {
      // abaikan; sinkronisasi berikutnya / selesai akan mencoba lagi
    }
  }, [device.id, kind, search]);

  // Selama sinkronisasi berjalan, tampilkan media yang sudah masuk (dibatasi ~2x per detik).
  const liveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const liveLoaded = syncProgress?.deviceId === device.id && syncProgress.phase === 'page' ? syncProgress.loaded : null;
  useEffect(() => {
    if (liveLoaded === null || liveTimer.current) return;
    liveTimer.current = setTimeout(() => {
      liveTimer.current = null;
      void refreshLive();
    }, 500);
  }, [liveLoaded, refreshLive]);
  useEffect(
    () => () => {
      if (liveTimer.current) clearTimeout(liveTimer.current);
    },
    [],
  );

  // Reload saat filter/pencarian/perangkat berubah.
  useEffect(() => {
    autoSyncRef.current = false;
    scrollRef.current?.scrollTo({ top: 0 });
    void loadPage(true);
  }, [loadPage]);

  // HP tersambung (lagi), mis. setelah klik OK: buang error lama dan izinkan auto-sync mencoba ulang.
  useEffect(() => {
    if (!device.online) return;
    setError(null);
    autoSyncRef.current = false;
  }, [device.online]);

  // Auto-sync saat cache still kosong & perangkat online.
  useEffect(() => {
    if (!loading && items.length === 0 && total === 0 && device.online && !autoSyncRef.current && !error) {
      autoSyncRef.current = true;
      void handleSync();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, items.length, total, device.online, error]);

  const handleSync = async () => {
    if (syncing) return;
    setSyncing(true);
    try {
      const res = await api.media.sync(device.id);
      await refreshLive();
      pushToast('success', `Galeri tersinkron: ${res.total.toLocaleString('id-ID')} item media.`);
    } catch (err) {
      const message = cleanError(err);
      setError(message);
      pushToast('error', message);
    } finally {
      setSyncing(false);
    }
  };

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
  const cols = contentWidth <= 0 ? 3 : contentWidth < 540 ? 2 : contentWidth < 760 ? 3 : contentWidth < 1000 ? 4 : contentWidth < 1280 ? 5 : 6;
  const tileSize = contentWidth > 0 ? Math.max(92, Math.floor((contentWidth - gap * (cols - 1)) / cols)) : 160;

  // Grup tanggal yang sedang diciutkan (disimpan per sesi layar).
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const toggleCollapsed = (groupKey: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(groupKey)) next.delete(groupKey);
      else next.add(groupKey);
      return next;
    });

  // Media dikelompokkan per hari (tanggal diambil, atau tanggal diubah bila tidak ada).
  const entries = useMemo<GridEntry[]>(() => {
    const groups: { key: string; label: string; items: MediaItem[] }[] = [];
    for (const item of items) {
      const ts = item.dateTaken ?? item.dateModified;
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
      for (let i = 0; i < group.items.length; i += cols) {
        result.push({
          type: 'row',
          key: `r:${group.items[i]?.id ?? i}:${i}`,
          items: group.items.slice(i, i + cols),
        });
      }
    }
    return result;
  }, [items, cols, collapsed]);

  const virtualizer = useVirtualizer({
    count: entries.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (index) => (entries[index]?.type === 'header' ? 52 : tileSize + gap),
    overscan: 4,
  });

  useEffect(() => {
    virtualizer.measure();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cols, tileSize, entries.length, collapsed]);

  const maybeLoadMore = () => {
    if (hasMore && !loading && !loadingMore && !loadingRef.current) void loadPage(false);
  };

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || loading || !hasMore) return;
    if (el.scrollHeight <= el.clientHeight + 100) maybeLoadMore();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items.length, hasMore, loading, loadingMore, cols, scrollWidth]);

  const toggleSelect = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleGroupSelect = (ids: string[], checked: boolean) => {
    setSelected((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (checked) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  };

  const allLoadedSelected = items.length > 0 && items.every((item) => selected.has(item.id));
  const toggleSelectAll = (checked: boolean) => {
    setSelected(checked ? new Set(items.map((item) => item.id)) : new Set());
  };

  const handleImportSelected = async () => {
    if (selected.size === 0) return;
    try {
      const destination = await api.dialog.chooseFolder('Pilih folder tujuan di komputer');
      if (!destination) return;
      setImporting(true);
      await api.transfers.import({
        deviceId: device.id,
        destination,
        mediaIds: [...selected],
      });
      setTransferCenterOpen(true);
      pushToast('success', selected.size > 2 ? `${selected.size} media akan disimpan sebagai satu file ZIP.` : `${selected.size} media masuk ke antrean transfer.`);
      setSelected(new Set());
    } catch (err) {
      pushToast('error', cleanError(err));
    } finally {
      setImporting(false);
    }
  };

  const openLightbox = (item: MediaItem, origin: DOMRect | null) => {
    setLightboxOrigin(origin);
    setLightboxItem(item);
  };

  useEffect(() => {
    if (!lightboxItem) {
      setPreview(null);
      setPreviewError(null);
      setPreviewLoading(false);
      return;
    }
    let cancelled = false;
    setPreview(null);
    setPreviewError(null);
    setPreviewLoading(true);
    api.media
      .preparePreview(device.id, lightboxItem.id)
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
  }, [lightboxItem, device.id]);

  const downloadSingle = async (item: MediaItem) => {
    try {
      const destination = await api.dialog.chooseFolder('Pilih folder tujuan di komputer');
      if (!destination) return;
      await api.transfers.import({ deviceId: device.id, destination, mediaIds: [item.id] });
      setTransferCenterOpen(true);
      pushToast('success', `${item.displayName} masuk ke antrean transfer.`);
      setLightboxItem(null);
    } catch (err) {
      pushToast('error', cleanError(err));
    }
  };


  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <div className="shrink-0 px-8 pt-8">
        <PageHeader
          title="Galeri"
          description={total > 0 ? `${total.toLocaleString('id-ID')} foto & video` : `Foto & video di ${device.name}`}
          actions={
            <Button
              variant="ghost"
              loading={syncing}
              disabled={!device.online}
              onClick={() => void handleSync()}
              icon={<RefreshCw className="h-3.5 w-3.5" />}
            >
              {syncing ? 'Menyinkronkan...' : 'Sinkronkan'}
            </Button>
          }
        />

        <div className="mt-6 flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-0.5">
            {(
              [
                { id: 'all', label: 'Semua' },
                { id: 'image', label: 'Foto' },
                { id: 'video', label: 'Video' },
              ] as const
            ).map((option) => {
              const active = kind === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => setKind(option.id)}
                  className={clsx(
                    'h-7 rounded-md px-2.5 text-[13px] transition-colors',
                    active ? 'bg-white/[0.08] font-medium text-zinc-50' : 'text-zinc-500 hover:text-zinc-200',
                  )}
                >
                  {option.label}
                </button>
              );
            })}
          </div>

          <div className="relative min-w-[200px] max-w-sm flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
            <input
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder="Cari"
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

          {items.length > 0 && (
            <Checkbox
              checked={allLoadedSelected}
              onChange={toggleSelectAll}
              label={<span className="text-[13px] text-zinc-500">Pilih semua</span>}
              className="ml-auto shrink-0"
            />
          )}
        </div>

      </div>

      <div
        ref={scrollRef}
        onScroll={(event) => {
          const el = event.currentTarget;
          if (el.scrollTop + el.clientHeight >= el.scrollHeight - 420) maybeLoadMore();
        }}
        className={clsx('mt-4 min-h-0 flex-1 overflow-y-auto px-8', items.length > 0 && 'pb-24')}
      >
        {loading && items.length === 0 && (
          <div className="pt-8">
            <div className="grid grid-cols-3 gap-1.5 lg:grid-cols-4 xl:grid-cols-6">
              {Array.from({ length: 12 }).map((_, index) => (
                <div key={index} className="aspect-square rounded-lg shimmer" />
              ))}
            </div>
          </div>
        )}

        {!loading && error && items.length === 0 && (
          <EmptyState className="min-h-full"
            icon={<ImageIcon className="h-6 w-6" />}
            title="Galeri belum bisa dimuat"
            description={error}
            action={
              device.online ? (
                <div className="flex gap-2">
                  <Button variant="primary" onClick={() => void handleSync()} loading={syncing} icon={<RefreshCw className="h-4 w-4" />}>
                    Coba sinkronkan
                  </Button>
                  <Button variant="secondary" onClick={() => void loadPage(true)}>
                    Muat ulang
                  </Button>
                </div>
              ) : undefined
            }
          />
        )}

        {!loading && !error && items.length === 0 && (
          <EmptyState className="min-h-full"
            icon={device.online ? <ImageIcon className="h-6 w-6" /> : <Cable className="h-6 w-6" />}
            title={
              search
                ? 'Tidak ada media yang cocok'
                : device.online
                  ? 'Belum ada media di galeri'
                  : 'Perangkat sedang offline'
            }
            description={
              search
                ? `Coba kata kunci lain atau ubah filter.`
                : device.online
                  ? 'Tekan "Sinkronkan galeri" untuk mengambil daftar foto & video dari HP. Pastikan izin media sudah diberikan di aplikasi Android.'
                  : 'Colok lagi HP lewat kabel USB untuk memuat galeri.'
            }
            action={
              search ? (
                <Button
                  variant="secondary"
                  onClick={() => {
                    setSearchInput('');
                    setSearch('');
                  }}
                >
                  Hapus pencarian
                </Button>
              ) : device.online ? (
                <Button variant="primary" loading={syncing} onClick={() => void handleSync()} icon={<RefreshCw className="h-4 w-4" />}>
                  Sinkronkan galeri
                </Button>
              ) : undefined
            }
          />
        )}

        {items.length > 0 && (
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
                    className="absolute left-0 right-0 flex items-end justify-between gap-3 pb-2.5"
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
              return (
                <div
                  key={entry.key}
                  className="absolute left-0 flex"
                  style={{ top: virtualRow.start, height: tileSize, gap }}
                >
                  {entry.items.map((item) => (
                    <Thumbnail
                      key={item.id}
                      deviceId={device.id}
                      item={item}
                      size={tileSize}
                      selected={selected.has(item.id)}
                      selectionMode={selected.size > 0}
                      onToggle={() => toggleSelect(item.id)}
                      onOpen={(rect) => openLightbox(item, rect)}
                    />
                  ))}
                </div>
              );
            })}
          </div>
        )}

        {loadingMore && (
          <div className="flex items-center justify-center gap-2 py-6 text-xs text-zinc-500">
            <Spinner className="h-4 w-4" /> Memuat lebih banyak...
          </div>
        )}

        {!loading && !loadingMore && items.length > 0 && !hasMore && (
          <p className="py-6 text-center text-[11px] text-zinc-700">
            Semua {total.toLocaleString('id-ID')} media sudah ditampilkan.
          </p>
        )}
      </div>

      {selected.size > 0 && (
        <div
          className={clsx(
            'pointer-events-none absolute inset-x-0 z-20 flex justify-center',
            'bottom-6',
          )}
        >
          <div className="pointer-events-auto flex items-center gap-1.5 rounded-xl bg-[#1c1c1f] p-1.5 pl-4 ring-1 ring-white/[0.08] shadow-xl shadow-black/40 animate-slide-up">
            <span className="text-[13px] tabular-nums text-zinc-200">{selected.size} dipilih</span>
            <Button variant="outline" size="sm" className="ml-2" onClick={() => setSelected(new Set())}>
              Batal
            </Button>
            <Button variant="primary" size="sm" loading={importing} onClick={() => void handleImportSelected()} icon={<Download className="h-3.5 w-3.5" />}>
              Simpan ke PC
            </Button>
          </div>
        </div>
      )}

      {lightboxItem && (
        <MediaViewer
          key={lightboxItem.id}
          item={lightboxItem}
          origin={lightboxOrigin}
          thumbSrc={thumbUrl(device.id, lightboxItem)}
          preview={preview}
          loading={previewLoading}
          error={previewError}
          onClose={() => setLightboxItem(null)}
          onDownload={() => void downloadSingle(lightboxItem)}
        />
      )}
    </div>
  );
}
