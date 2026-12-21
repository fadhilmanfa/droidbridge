import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronRight, CircleAlert } from 'lucide-react';
import type { MediaItem, MtpEntry } from '@droidbridge/protocol';
import { api } from '../lib/api';
import { clsx } from '../lib/format';
import { Button, Modal } from './ui';

/** Komponen bersama layar mode dasar (MTP): File dan Galeri. */

// Hasil thumbnail disimpan selama aplikasi hidup: string = data URL, null = file tidak punya thumbnail.
export const thumbCache = new Map<string, string | null>();

/** Thumbnail yang diminta saat kartu mulai terlihat; sebelum siap (atau bila tidak ada) tampil ikon jenis file. */
export function EntryThumb({ entry, className, fallback }: { entry: MtpEntry; className: string; fallback: ReactNode }) {
  const key = thumbKey(entry);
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

/** Kunci cache thumbnail; berubah bila file di HP diubah. */
export function thumbKey(entry: MtpEntry): string {
  return `${entry.id}|${entry.modified ?? 0}`;
}

/** Buang thumbnail dari cache memori untuk item yang sudah dihapus. */
export function forgetThumbs(ids: Iterable<string>): void {
  const removed = new Set(ids);
  if (removed.size === 0) return;
  for (const key of [...thumbCache.keys()]) {
    const id = key.slice(0, key.indexOf('|'));
    if (removed.has(id)) thumbCache.delete(key);
  }
}

/** Entri MTP sebagai MediaItem, agar bisa dibuka dengan MediaViewer. */
export function mediaItemFor(entry: MtpEntry, folderPath: string, kind: MediaItem['kind']): MediaItem {
  return {
    id: entry.id,
    kind,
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

const USB_DEBUG_STEPS: { title: string; detail: string }[] = [
  {
    title: 'Aktifkan Opsi developer',
    detail: 'Buka Setelan → Tentang ponsel, lalu ketuk "Nomor build" (di HP Xiaomi: "Versi OS") 7 kali.',
  },
  { title: 'Nyalakan USB debugging', detail: 'Buka Setelan → Setelan tambahan → Opsi developer, lalu nyalakan "USB debugging".' },
  { title: 'Izinkan komputer ini', detail: 'Colok ulang kabel, lalu ketuk "Izinkan" pada prompt "Izinkan USB debugging?" di HP.' },
  { title: 'Buka DroidBridge di HP', detail: 'Aplikasi di komputer otomatis pindah ke mode cepat: transfer lebih cepat dan info lebih lengkap.' },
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
export function SlowModeNotice() {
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

const FILE_TRANSFER_STEPS: { title: string; detail: string }[] = [
  {
    title: 'Buka notifikasi di HP',
    detail: 'Usap layar dari atas, lalu ketuk notifikasi "Mengisi daya perangkat ini via USB".',
  },
  {
    title: 'Pilih "Transfer file"',
    detail:
      'Di bagian "Gunakan USB untuk", pilih "Transfer file" (atau "File transfer / Android Auto"). Daftar file muncul otomatis dalam beberapa detik.',
  },
];

/** HP tersambung tapi mode USB masih "Hanya mengisi daya": file belum bisa dibaca. */
export function ChargingOnlyNotice() {
  const [guideOpen, setGuideOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setGuideOpen(true)}
        className="group flex w-full items-center gap-3 rounded-xl bg-white/[0.025] py-2.5 pl-4 pr-3 text-left ring-1 ring-white/[0.06] transition-colors hover:bg-white/[0.045]"
      >
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-amber-400/10">
          <CircleAlert className="h-3.5 w-3.5 text-amber-400" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[13px] font-medium text-zinc-100">HP hanya mengisi daya</span>
          <span className="block truncate text-xs text-zinc-500">
            Ubah mode USB di HP ke "Transfer file" agar file bisa dibaca.
          </span>
        </span>
        <ChevronRight className="h-4 w-4 shrink-0 text-zinc-600 transition-transform group-hover:translate-x-0.5 group-hover:text-zinc-400" />
      </button>
      <Modal
        open={guideOpen}
        onClose={() => setGuideOpen(false)}
        title="Ubah mode USB ke Transfer file"
        subtitle="HP sudah tersambung, tinggal ganti mode USB-nya"
        maxWidth="max-w-md"
      >
        <div className="px-6 pb-6 pt-2">
          <ol className="space-y-4">
            {FILE_TRANSFER_STEPS.map((step, index) => (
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
            <Button variant="primary" onClick={() => setGuideOpen(false)}>
              Mengerti
            </Button>
          </div>
        </div>
      </Modal>
    </>
  );
}
