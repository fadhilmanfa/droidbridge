import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Archive,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  ChevronRight,
  CircleAlert,
  Download,
  FileCode2,
  FileText,
  Film,
  FolderOpen,
  ImageIcon,
  LayoutGrid,
  List,
  Music2,
  Package,
  RefreshCw,
  Table2,
  X,
  type LucideIcon,
} from 'lucide-react';
import type { MediaItem, MtpDevice, MtpEntry, PreviewResult } from '@droidbridge/protocol';
import { api } from '../lib/api';
import { cleanError, clsx, formatBytes, formatDateTime } from '../lib/format';
import { useAppStore } from '../store';
import { MediaViewer } from '../components/MediaViewer';
import { Button, Checkbox, EmptyState, Modal, PageHeader, Spinner, Tooltip } from '../components/ui';

const CANCELLED_MESSAGE = 'Pembacaan dibatalkan.';

type ViewMode = 'list' | 'grid';
const VIEW_MODE_KEY = 'droidbridge.mtp.viewMode';

function loadViewMode(): ViewMode {
  try {
    return localStorage.getItem(VIEW_MODE_KEY) === 'grid' ? 'grid' : 'list';
  } catch {
    return 'list';
  }
}

type SortKey = 'name' | 'modified' | 'created' | 'size' | 'type';
type SortDir = 'asc' | 'desc';
interface SortState {
  key: SortKey;
  dir: SortDir;
}

const SORT_KEY_STORAGE = 'droidbridge.mtp.sort';
const SORT_OPTIONS: { key: SortKey; label: string }[] = [
  { key: 'name', label: 'Nama' },
  { key: 'modified', label: 'Waktu diubah' },
  { key: 'created', label: 'Waktu dibuat' },
  { key: 'size', label: 'Ukuran' },
  { key: 'type', label: 'Jenis' },
];

function loadSort(): SortState {
  try {
    const [key, dir] = (localStorage.getItem(SORT_KEY_STORAGE) ?? '').split(':');
    const option = SORT_OPTIONS.find((o) => o.key === key);
    if (option && (dir === 'asc' || dir === 'desc')) return { key: option.key, dir };
  } catch {
    // penyimpanan tidak tersedia; pakai urutan default
  }
  return { key: 'name', dir: 'asc' };
}

/** Judul kolom daftar yang bisa diklik untuk mengurutkan; klik lagi membalik arah. */
function SortHeader({
  label,
  sortKey,
  sort,
  onSort,
  className,
}: {
  label: string;
  sortKey: SortKey;
  sort: SortState;
  onSort: (key: SortKey) => void;
  className?: string;
}) {
  const active = sort.key === sortKey;
  return (
    <button
      type="button"
      onClick={() => onSort(sortKey)}
      className={clsx(
        'flex items-center gap-1 transition-colors hover:text-zinc-300',
        active && 'text-zinc-300',
        className,
      )}
    >
      {label}
      {active && (sort.dir === 'asc' ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />)}
    </button>
  );
}

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot < 0 ? '' : name.slice(dot + 1).toLowerCase();
}

/** Folder selalu di atas; arah urutan hanya berlaku di dalam masing-masing kelompok. */
function compareEntries(a: MtpEntry, b: MtpEntry, sort: SortState): number {
  if (a.isFolder !== b.isFolder) return a.isFolder ? -1 : 1;
  let result: number;
  switch (sort.key) {
    case 'modified':
      result = (a.modified ?? 0) - (b.modified ?? 0);
      break;
    case 'created':
      result = (a.created ?? 0) - (b.created ?? 0);
      break;
    case 'size':
      result = (a.size ?? 0) - (b.size ?? 0);
      break;
    case 'type':
      result = extensionOf(a.name).localeCompare(extensionOf(b.name), 'id-ID');
      break;
    default:
      result = 0;
  }
  if (result === 0) result = a.name.localeCompare(b.name, 'id-ID');
  return sort.dir === 'asc' ? result : -result;
}

type FileKind = 'image' | 'video' | 'audio' | 'archive' | 'app' | 'code' | 'sheet' | 'doc' | 'other';

const KIND_BY_EXT: Record<string, FileKind> = {};
const registerKind = (kind: FileKind, exts: string) => exts.split(' ').forEach((e) => (KIND_BY_EXT[e] = kind));
registerKind('image', 'jpg jpeg png gif webp bmp heic heif svg avif');
registerKind('video', 'mp4 mkv mov avi webm 3gp m4v');
registerKind('audio', 'mp3 m4a aac wav flac ogg opus amr');
registerKind('archive', 'zip rar 7z tar gz');
registerKind('app', 'apk xapk apks aab');
registerKind('code', 'js ts json xml html css java kt py sh');
registerKind('sheet', 'xls xlsx csv ods');
registerKind('doc', 'pdf doc docx txt rtf odt ppt pptx md');

// Ikon + warna per jenis file; tiap jenis punya warna sendiri supaya mudah dikenali sekilas.
const FOLDER_TONE = 'bg-white/[0.03] ring-white/[0.06]';
const KIND_STYLE: Record<FileKind, { icon: LucideIcon; card: string; text: string }> = {
  image: { icon: ImageIcon, card: 'bg-emerald-400/10 ring-emerald-400/20', text: 'text-emerald-300' },
  video: { icon: Film, card: 'bg-rose-400/10 ring-rose-400/20', text: 'text-rose-300' },
  audio: { icon: Music2, card: 'bg-violet-400/10 ring-violet-400/20', text: 'text-violet-300' },
  archive: { icon: Archive, card: 'bg-amber-400/10 ring-amber-400/20', text: 'text-amber-300' },
  app: { icon: Package, card: 'bg-lime-400/10 ring-lime-400/20', text: 'text-lime-300' },
  code: { icon: FileCode2, card: 'bg-cyan-400/10 ring-cyan-400/20', text: 'text-cyan-300' },
  sheet: { icon: Table2, card: 'bg-green-400/10 ring-green-400/20', text: 'text-green-300' },
  doc: { icon: FileText, card: 'bg-sky-400/10 ring-sky-400/20', text: 'text-sky-300' },
  other: { icon: FileText, card: 'bg-zinc-400/10 ring-white/10', text: 'text-zinc-400' },
};

function fileKind(name: string): FileKind {
  const dot = name.lastIndexOf('.');
  return dot < 0 ? 'other' : (KIND_BY_EXT[name.slice(dot + 1).toLowerCase()] ?? 'other');
}

/** Folder bergaya terisi dua warna datar (bukan ikon garis). */
function FolderGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" className={className} aria-hidden>
      <path d="M4 12a4 4 0 0 1 4-4h10.2a4 4 0 0 1 2.9 1.2l2.5 2.6H40a4 4 0 0 1 4 4V36a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4V12Z" fill="#3f6fd8" />
      <path d="M4 19a4 4 0 0 1 4-4h32a4 4 0 0 1 4 4v17a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4V19Z" fill="#6c9bf5" />
    </svg>
  );
}

/** Ikon polos berwarna tanpa kotak/border; warna latar jenisnya dipasang pada kartu (lihat entryTone). */
function EntryGlyph({ entry, large = false }: { entry: MtpEntry; large?: boolean }) {
  if (entry.isFolder) return <FolderGlyph className={large ? 'h-12 w-12' : 'h-[18px] w-[18px] shrink-0'} />;
  const { icon: Icon, text } = KIND_STYLE[fileKind(entry.name)];
  return <Icon className={clsx('shrink-0', text, large ? 'h-11 w-11' : 'h-[18px] w-[18px]')} strokeWidth={1.5} />;
}

/** Gambar dan video bisa dibuka layar penuh dan punya thumbnail dari Windows. */
function isVisualMedia(entry: MtpEntry): boolean {
  if (entry.isFolder) return false;
  const kind = fileKind(entry.name);
  return kind === 'image' || kind === 'video';
}

// Hasil thumbnail disimpan selama aplikasi hidup: string = data URL, null = file tidak punya thumbnail.
const thumbCache = new Map<string, string | null>();

/** Thumbnail yang diminta saat kartu mulai terlihat; sebelum siap (atau bila tidak ada) tampil ikon jenis file. */
function EntryThumb({ entry, className, fallback }: { entry: MtpEntry; className: string; fallback: ReactNode }) {
  const key = `${entry.id}|${entry.modified ?? 0}`;
  const ref = useRef<HTMLDivElement>(null);
  const [src, setSrc] = useState<string | null | undefined>(thumbCache.get(key));

  useEffect(() => {
    if (src !== undefined) return;
    const el = ref.current;
    if (!el) return;
    let cancelled = false;
    const observer = new IntersectionObserver((hits) => {
      if (!hits.some((hit) => hit.isIntersecting)) return;
      observer.disconnect();
      api.mtp
        .thumbnail(entry.id, entry.modified)
        .then((result) => {
          thumbCache.set(key, result);
          if (!cancelled) setSrc(result);
        })
        .catch(() => undefined); // dibatalkan (pindah folder): tidak disimpan, dicoba lagi saat terlihat lagi
    });
    observer.observe(el);
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [entry.id, entry.modified, key, src]);

  return (
    <div
      ref={ref}
      data-media-id={entry.id}
      className={clsx('relative flex items-center justify-center overflow-hidden', className)}
    >
      {src ? <img src={src} alt="" draggable={false} className="h-full w-full animate-fade-in object-cover" /> : fallback}
    </div>
  );
}

function mediaItemFor(entry: MtpEntry, folderPath: string): MediaItem {
  const kind = fileKind(entry.name);
  return {
    id: entry.id,
    kind: kind === 'video' ? 'video' : kind === 'audio' ? 'audio' : 'image',
    displayName: entry.name,
    relativePath: folderPath,
    bucketName: 'Penyimpanan HP',
    mimeType: '',
    sizeBytes: entry.size ?? 0,
    dateModified: entry.modified ?? 0,
    dateTaken: null,
    width: null,
    height: null,
    durationMs: null,
  };
}

/** Warna kartu mengikuti jenis file (satu warna untuk seluruh kartu). */
function entryTone(entry: MtpEntry): string {
  if (entry.isFolder) return FOLDER_TONE;
  // Foto & video sudah punya thumbnail berwarna sendiri, jadi kartunya dibuat netral.
  if (isVisualMedia(entry)) return 'bg-white/[0.03] ring-white/[0.06]';
  return KIND_STYLE[fileKind(entry.name)].card;
}

interface Crumb {
  id: string;
  name: string;
}

const USB_DEBUG_STEPS: { title: string; detail: string }[] = [
  {
    title: 'Aktifkan Opsi developer',
    detail: 'Buka Setelan → Tentang ponsel, lalu ketuk "Nomor build" (di HP Xiaomi: "Versi OS") 7 kali.',
  },
  { title: 'Nyalakan USB debugging', detail: 'Buka Setelan → Setelan tambahan → Opsi developer, lalu nyalakan "USB debugging".' },
  { title: 'Izinkan komputer ini', detail: 'Colok ulang kabel, lalu ketuk "Izinkan" pada prompt "Izinkan USB debugging?" di HP.' },
  { title: 'Buka DroidBridge di HP', detail: 'Aplikasi di komputer otomatis pindah ke mode cepat beserta Galeri, Info, dan Backup.' },
];

/** Panduan mengaktifkan USB debugging, ditampilkan sebagai modal. */
function UsbDebugGuide({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Aktifkan mode cepat"
      subtitle="Sekali saja, sekitar satu menit"
      maxWidth="max-w-md"
    >
      <div className="px-6 pb-6 pt-2">
        <ol className="space-y-4">
          {USB_DEBUG_STEPS.map((step, index) => (
            <li key={step.title} className="flex gap-3">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/[0.06] text-[11px] font-semibold tabular-nums text-zinc-300 ring-1 ring-white/[0.08]">
                {index + 1}
              </span>
              <div className="min-w-0 pt-0.5">
                <p className="text-[13px] font-medium text-zinc-100">{step.title}</p>
                <p className="mt-0.5 text-xs leading-relaxed text-zinc-500">{step.detail}</p>
              </div>
            </li>
          ))}
        </ol>
        <div className="mt-6 flex justify-end">
          <Button variant="primary" onClick={onClose}>
            Mengerti
          </Button>
        </div>
      </div>
    </Modal>
  );
}

/** Pemberitahuan mode lambat: ringkas satu baris, panduan lengkap lewat modal. */
function SlowModeNotice() {
  const [guideOpen, setGuideOpen] = useState(false);
  return (
    <>
      {/* Seluruh kotak bisa diklik untuk membuka panduan mengaktifkan USB debugging. */}
      <button
        type="button"
        onClick={() => setGuideOpen(true)}
        className="group flex w-full items-center gap-3 rounded-xl bg-white/[0.025] py-2.5 pl-4 pr-3 text-left ring-1 ring-white/[0.06] transition-colors hover:bg-white/[0.045]"
      >
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-amber-400/10">
          <CircleAlert className="h-3.5 w-3.5 text-amber-400" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[13px] font-medium text-zinc-100">Mode lambat</span>
          <span className="block truncate text-xs text-zinc-500">
            USB debugging belum aktif transfer lebih lambat.
          </span>
        </span>
        <ChevronRight className="h-4 w-4 shrink-0 text-zinc-600 transition-transform group-hover:translate-x-0.5 group-hover:text-zinc-400" />
      </button>
      <UsbDebugGuide open={guideOpen} onClose={() => setGuideOpen(false)} />
    </>
  );
}

export function MtpScreen({ device }: { device: MtpDevice }) {
  const pushToast = useAppStore((state) => state.pushToast);
  const setTransferCenterOpen = useAppStore((state) => state.setTransferCenterOpen);
  const beginTask = useAppStore((state) => state.beginTask);
  const endTask = useAppStore((state) => state.endTask);

  const [path, setPath] = useState<Crumb[]>([{ id: device.id, name: device.name }]);
  const [entries, setEntries] = useState<MtpEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [importing, setImporting] = useState(false);
  const [viewMode, setViewMode] = useState<ViewMode>(loadViewMode);
  const [sort, setSort] = useState<SortState>(loadSort);
  const [sortOpen, setSortOpen] = useState(false);
  const sortMenuRef = useRef<HTMLDivElement>(null);
  const [viewing, setViewing] = useState<MtpEntry | null>(null);
  const [viewingOrigin, setViewingOrigin] = useState<DOMRect | null>(null);
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const requestSeq = useRef(0);
  const current = path[path.length - 1]!;

  const load = useCallback(
    async (folder: Crumb) => {
      const seq = ++requestSeq.current;
      void api.mtp.cancelThumbnails();
      setLoading(true);
      setError(null);
      setSelected(new Set());
      beginTask({
        id: 'mtp-list',
        label: `Membaca ${folder.name}`,
        onCancel: () => {
          // Hasil pembacaan yang masih berjalan diabaikan.
          if (requestSeq.current !== seq) return;
          requestSeq.current += 1;
          setLoading(false);
          setError(CANCELLED_MESSAGE);
        },
      });
      try {
        const list = await api.mtp.list(folder.id);
        if (requestSeq.current !== seq) return;
        setEntries(list);
      } catch (err) {
        if (requestSeq.current !== seq) return;
        setEntries([]);
        setError(cleanError(err));
      } finally {
        if (requestSeq.current === seq) {
          setLoading(false);
          endTask('mtp-list');
        }
      }
    },
    [beginTask, endTask],
  );

  useEffect(() => {
    void load(current);
  }, [current, load]);

  useEffect(() => () => endTask('mtp-list'), [endTask]);

  const sortedEntries = useMemo(() => [...entries].sort((a, b) => compareEntries(a, b, sort)), [entries, sort]);
  const selectedEntries = useMemo(() => entries.filter((e) => selected.has(e.id)), [entries, selected]);
  const allSelected = entries.length > 0 && selected.size === entries.length;

  const toggle = (id: string, checked: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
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

  const changeSort = (next: SortState) => {
    setSort(next);
    try {
      localStorage.setItem(SORT_KEY_STORAGE, `${next.key}:${next.dir}`);
    } catch {
      // penyimpanan tidak tersedia; pilihan hanya berlaku selama sesi
    }
  };

  useEffect(() => {
    if (!sortOpen) return;
    const close = (event: MouseEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent) {
        if (event.key === 'Escape') setSortOpen(false);
      } else if (!sortMenuRef.current?.contains(event.target as Node)) {
        setSortOpen(false);
      }
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [sortOpen]);

  const sortByColumn = (key: SortKey) =>
    changeSort(sort.key === key ? { key, dir: sort.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'asc' });

  const openEntry = (entry: MtpEntry) => {
    if (entry.isFolder) setPath([...path, { id: entry.id, name: entry.name }]);
    else if (isVisualMedia(entry)) {
      // gambar/video: tampil layar penuh, terbang dari thumbnail yang diklik
      const thumb = document.querySelector<HTMLElement>(`[data-media-id="${CSS.escape(entry.id)}"]`);
      setViewingOrigin(thumb ? thumb.getBoundingClientRect() : null);
      setViewing(entry);
    }
    else toggle(entry.id, !selected.has(entry.id));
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

  const downloadViewing = async (entry: MtpEntry) => {
    const destination = await api.dialog.chooseFolder('Pilih folder tujuan di komputer');
    if (!destination) return;
    try {
      await api.mtp.import({ deviceId: device.id, deviceName: device.name, items: [entry], destination });
      setTransferCenterOpen(true);
      pushToast('success', `${entry.name} masuk ke antrean transfer.`);
      setViewing(null);
    } catch (err) {
      pushToast('error', cleanError(err));
    }
  };

  const handleImport = async () => {
    if (selectedEntries.length === 0) return;
    const destination = await api.dialog.chooseFolder('Pilih folder tujuan di komputer');
    if (!destination) return;
    setImporting(true);
    try {
      await api.mtp.import({ deviceId: device.id, deviceName: device.name, items: selectedEntries, destination });
      setTransferCenterOpen(true);
      pushToast('success', `${selectedEntries.length} item masuk ke antrean transfer.`);
      setSelected(new Set());
    } catch (err) {
      pushToast('error', cleanError(err));
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="flex h-full flex-col px-8 pt-8">
      <PageHeader
        title="File"
        description={device.name}
        actions={
          <Button
            variant="ghost"
            size="sm"
            loading={loading}
            onClick={() => void load(current)}
            icon={<RefreshCw className="h-3.5 w-3.5" />}
          >
            Muat ulang
          </Button>
        }
      />

      <div className="mt-5">
        <SlowModeNotice />
      </div>

      <div className="mt-5 flex min-h-8 items-center justify-between gap-3">
        <nav className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden text-[13px]">
          {path.map((crumb, index) => {
            const last = index === path.length - 1;
            return (
              <span key={crumb.id} className={clsx('flex items-center gap-1', last ? 'min-w-0 shrink' : 'shrink-0')}>
                {index > 0 && <ChevronRight className="h-3.5 w-3.5 shrink-0 text-zinc-600" />}
                <button
                  type="button"
                  disabled={last}
                  onClick={() => setPath(path.slice(0, index + 1))}
                  title={crumb.name}
                  className={clsx(
                    'block truncate rounded px-1 py-0.5',
                    last
                      ? 'min-w-0 font-medium text-zinc-100'
                      : 'max-w-[120px] text-zinc-500 hover:bg-white/[0.04] hover:text-zinc-200',
                  )}
                >
                  {crumb.name}
                </button>
              </span>
            );
          })}
        </nav>
        <div className="flex shrink-0 items-center gap-3">
        {selected.size > 0 && (
          <div className="flex shrink-0 items-center gap-2">
            <span className="text-xs text-zinc-500">{selected.size} dipilih</span>
            <Button variant="ghost" size="sm" onClick={() => setSelected(new Set())} icon={<X className="h-3.5 w-3.5" />}>
              Batal
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={importing}
              onClick={() => void handleImport()}
              icon={<Download className="h-3.5 w-3.5" />}
            >
              Simpan ke PC
            </Button>
          </div>
        )}
          <div ref={sortMenuRef} className="relative flex shrink-0 items-center rounded-lg bg-white/[0.04] p-0.5 ring-1 ring-white/[0.06]">
            <Tooltip content="Urutkan" side="bottom">
              <button
                type="button"
                aria-label="Urutkan"
                aria-haspopup="menu"
                aria-expanded={sortOpen}
                onClick={() => setSortOpen((open) => !open)}
                className={clsx(
                  'flex h-6 w-7 items-center justify-center rounded-md transition-colors',
                  sortOpen ? 'bg-white/[0.1] text-zinc-100' : 'text-zinc-500 hover:text-zinc-300',
                )}
              >
                <ArrowUpDown className="h-3.5 w-3.5" />
              </button>
            </Tooltip>
            {sortOpen && (
              <div
                role="menu"
                className="absolute right-0 top-full z-20 mt-1.5 w-44 animate-fade-in rounded-xl bg-zinc-900/95 p-1 shadow-xl shadow-black/40 ring-1 ring-white/[0.08] backdrop-blur"
              >
                {SORT_OPTIONS.map(({ key, label }) => (
                  <button
                    key={key}
                    type="button"
                    role="menuitemradio"
                    aria-checked={sort.key === key}
                    onClick={() => changeSort({ key, dir: sort.dir })}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px] text-zinc-200 transition-colors hover:bg-white/[0.06]"
                  >
                    <Check
                      className={clsx(
                        'h-3.5 w-3.5 shrink-0 transition-[opacity,transform] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]',
                        sort.key === key ? 'scale-100 text-zinc-100 opacity-100' : 'scale-50 opacity-0',
                      )}
                    />
                    {label}
                  </button>
                ))}
                <div className="my-1 h-px bg-white/[0.06]" />
                {(
                  [
                    { dir: 'asc', label: 'Naik (asc)', icon: ArrowUp },
                    { dir: 'desc', label: 'Turun (desc)', icon: ArrowDown },
                  ] as const
                ).map(({ dir, label, icon: Icon }) => (
                  <button
                    key={dir}
                    type="button"
                    role="menuitemradio"
                    aria-checked={sort.dir === dir}
                    onClick={() => changeSort({ key: sort.key, dir })}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px] text-zinc-200 transition-colors hover:bg-white/[0.06]"
                  >
                    <Check
                      className={clsx(
                        'h-3.5 w-3.5 shrink-0 transition-[opacity,transform] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]',
                        sort.dir === dir ? 'scale-100 text-zinc-100 opacity-100' : 'scale-50 opacity-0',
                      )}
                    />
                    {label}
                    <Icon className="ml-auto h-3 w-3 text-zinc-500" />
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="flex shrink-0 items-center rounded-lg bg-white/[0.04] p-0.5 ring-1 ring-white/[0.06]">
            {(
              [
                { mode: 'list', label: 'Tampilan daftar', icon: List },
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
      </div>

      <div className="mt-2 min-h-0 flex-1 overflow-y-auto pb-6">
        {/* Saat memuat, isi lama disembunyikan agar tidak ada yang diklik selagi folder berpindah. */}
        {loading && (
          <div className="flex min-h-full animate-fade-in flex-col items-center justify-center gap-3 py-16" role="status">
            <Spinner className="h-6 w-6" />
            <p className="text-xs text-zinc-500">Membaca isi folder...</p>
          </div>
        )}
        {!loading && error && (
          <EmptyState
            className="min-h-full"
            icon={<FolderOpen className="h-6 w-6" />}
            title={error === CANCELLED_MESSAGE ? 'Aksi dibatalkan' : 'Gagal membaca HP'}
            description={
              error === CANCELLED_MESSAGE
                ? 'Pembacaan folder dihentikan. Coba lagi untuk melihat ulang isinya.'
                : `${error} Pastikan layar HP tidak terkunci dan mode USB "Transfer file" dipilih.`
            }
            action={
              <Button variant="secondary" onClick={() => void load(current)} icon={<RefreshCw className="h-3.5 w-3.5" />}>
                {error === CANCELLED_MESSAGE ? 'Coba lagi untuk melihat ulang' : 'Coba lagi'}
              </Button>
            }
          />
        )}
        {!loading && !error && entries.length === 0 && (
          <EmptyState
            className="min-h-full"
            icon={<FolderOpen className="h-6 w-6" />}
            title="Folder kosong"
            description={
              path.length === 1
                ? 'Tidak ada penyimpanan yang terbaca. Buka kunci layar HP dan pilih mode USB "Transfer file".'
                : 'Tidak ada file atau subfolder di sini.'
            }
          />
        )}
        {!loading && entries.length > 0 && viewMode === 'list' && (
          <div className="divide-y divide-white/[0.04]">
            <div className="flex items-center gap-3 px-2 py-2 text-[11px] uppercase tracking-wide text-zinc-600">
              <Checkbox
                checked={allSelected}
                onChange={(checked) => setSelected(checked ? new Set(entries.map((e) => e.id)) : new Set())}
              />
              <SortHeader label="Nama" sortKey="name" sort={sort} onSort={sortByColumn} className="flex-1" />
              <SortHeader label="Ukuran" sortKey="size" sort={sort} onSort={sortByColumn} className="w-24 justify-end" />
              <SortHeader label="Diubah" sortKey="modified" sort={sort} onSort={sortByColumn} className="w-40 justify-end" />
              <SortHeader label="Dibuat" sortKey="created" sort={sort} onSort={sortByColumn} className="w-40 justify-end" />
            </div>
            {sortedEntries.map((entry) => (
              // Seluruh baris bisa diklik: folder dibuka, file dipilih.
              <div
                key={entry.id}
                className={clsx(
                  'group flex cursor-pointer items-center gap-3 rounded-md px-2 py-2 text-[13px] transition-colors duration-200 ease-out',
                  selected.has(entry.id) ? 'bg-white/[0.05]' : 'hover:bg-white/[0.03]',
                )}
                onClick={() => openEntry(entry)}
              >
                <span className="flex" onClick={(event) => event.stopPropagation()}>
                  <Checkbox checked={selected.has(entry.id)} onChange={(checked) => toggle(entry.id, checked)} />
                </span>
                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                  <span className="flex transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-110 group-active:scale-95">
                    {!entry.isFolder ? (
                      <EntryThumb
                        entry={entry}
                        className="h-6 w-6 rounded"
                        fallback={<EntryGlyph entry={entry} />}
                      />
                    ) : (
                      <EntryGlyph entry={entry} />
                    )}
                  </span>
                  <span className="truncate text-zinc-200">{entry.name}</span>
                </div>
                <span className="w-24 text-right text-xs tabular-nums text-zinc-500">
                  {entry.isFolder || entry.size === null ? '—' : formatBytes(entry.size)}
                </span>
                <span className="w-40 text-right text-xs text-zinc-500">
                  {entry.modified ? formatDateTime(entry.modified) : '—'}
                </span>
                <span className="w-40 text-right text-xs text-zinc-500">
                  {entry.created ? formatDateTime(entry.created) : '—'}
                </span>
              </div>
            ))}
          </div>
        )}
        {!loading && entries.length > 0 && viewMode === 'grid' && (
          <div>
            <div className="flex items-center gap-3 px-1 py-2 text-[11px] uppercase tracking-wide text-zinc-600">
              <Checkbox
                checked={allSelected}
                onChange={(checked) => setSelected(checked ? new Set(entries.map((e) => e.id)) : new Set())}
                label="Pilih semua"
              />
            </div>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(132px,1fr))] gap-3">
              {sortedEntries.map((entry) => {
                const isSelected = selected.has(entry.id);
                return (
                  <div
                    key={entry.id}
                    title={entry.name}
                    className={clsx(
                      'group relative flex cursor-pointer flex-col items-center rounded-xl p-2.5 text-center ring-1 will-change-transform',
                      // Easing lembut (ease-out-expo): zoom saat disorot, menekan halus saat diklik, lalu kembali mulus.
                      'transition-[transform,background-color,box-shadow] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]',
                      'hover:scale-[1.04] hover:shadow-lg hover:shadow-black/30 active:scale-[0.97] active:duration-150',
                      isSelected ? 'bg-indigo-400/[0.16] ring-indigo-400/50' : clsx(entryTone(entry), 'hover:brightness-125'),
                    )}
                    onClick={() => openEntry(entry)}
                  >
                    <span
                      className={clsx(
                        'absolute left-3 top-3 z-10 flex rounded bg-black/40 transition-opacity duration-200',
                        !isSelected && selected.size === 0 && 'opacity-0 group-hover:opacity-100',
                      )}
                      onClick={(event) => event.stopPropagation()}
                    >
                      <Checkbox checked={isSelected} onChange={(checked) => toggle(entry.id, checked)} className="p-0.5" />
                    </span>
                    {!entry.isFolder ? (
                      <EntryThumb
                        entry={entry}
                        className={clsx(
                          'h-24 bg-black/20',
                          isVisualMedia(entry)
                            ? '-mx-2.5 -mt-2.5 w-[calc(100%+1.25rem)] rounded-t-xl'
                            : 'w-full rounded-lg',
                        )}
                        fallback={<EntryGlyph entry={entry} large />}
                      />
                    ) : (
                      <div className="flex h-24 w-full items-center justify-center">
                        <EntryGlyph entry={entry} large />
                      </div>
                    )}
                    <span className="mt-2 w-full truncate text-[13px] text-zinc-200">{entry.name}</span>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {viewing && (
        <MediaViewer
          key={viewing.id}
          item={mediaItemFor(viewing, path.map((crumb) => crumb.name).join(' / '))}
          origin={viewingOrigin}
          thumbSrc={thumbCache.get(`${viewing.id}|${viewing.modified ?? 0}`) ?? null}
          preview={preview}
          loading={previewLoading}
          error={previewError}
          onClose={() => setViewing(null)}
          onDownload={() => void downloadViewing(viewing)}
        />
      )}
    </div>
  );
}
