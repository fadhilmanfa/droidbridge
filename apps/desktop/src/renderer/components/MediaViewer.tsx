import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, Music, Trash2, X } from 'lucide-react';
import type { MediaItem, PreviewResult } from '@droidbridge/protocol';
import { clsx, formatBytes, formatDateTime, formatDuration } from '../lib/format';
import { Button, Spinner } from './ui';

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

const OPEN_MS = 320;
const CLOSE_MS = 260;
const MORPH_MS = 220;
const FADE_MS = 220;
const EASE = 'cubic-bezier(0.2, 0.8, 0.2, 1)';
const STAGE_PADDING = 16;

/** Kotak media setelah di-"contain" ke area tengah viewer. */
function fitBox(stage: DOMRect, width?: number | null, height?: number | null): Box | null {
  const availW = stage.width - STAGE_PADDING * 2;
  const availH = stage.height - STAGE_PADDING * 2;
  if (!width || !height || availW <= 0 || availH <= 0) return null;
  const scale = Math.min(availW / width, availH / height);
  const w = width * scale;
  const h = height * scale;
  return { left: stage.left + (stage.width - w) / 2, top: stage.top + (stage.height - h) / 2, width: w, height: h };
}

/** Kotak persegi sementara di tengah saat ukuran media belum diketahui. */
function squareBox(stage: DOMRect): Box | null {
  const availW = stage.width - STAGE_PADDING * 2;
  const availH = stage.height - STAGE_PADDING * 2;
  if (availW <= 0 || availH <= 0) return null;
  const side = Math.min(availW, availH) * 0.6;
  return {
    left: stage.left + (stage.width - side) / 2,
    top: stage.top + (stage.height - side) / 2,
    width: side,
    height: side,
  };
}

function placeBox(stage: DOMRect, width?: number | null, height?: number | null): Box | null {
  return width && height ? fitBox(stage, width, height) : squareBox(stage);
}

function boxFrame(box: Box, radius: number): Keyframe {
  return {
    left: `${box.left}px`,
    top: `${box.top}px`,
    width: `${box.width}px`,
    height: `${box.height}px`,
    borderRadius: `${radius}px`,
    opacity: 1,
  };
}

/** Thumbnail asal (grid galeri) yang ikut terbang saat viewer dibuka atau ditutup. */
function findThumbnail(itemId: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-media-id="${CSS.escape(itemId)}"]`);
}

function isOnScreen(rect: DOMRect): boolean {
  return rect.width > 0 && rect.bottom > 0 && rect.top < window.innerHeight && rect.right > 0 && rect.left < window.innerWidth;
}

/**
 * Pratinjau layar penuh untuk foto, video, dan audio.
 * `origin` + `thumbSrc` (opsional) mengaktifkan animasi terbang dari thumbnail asal;
 * tanpa keduanya viewer cukup memudar masuk.
 */
export function MediaViewer({
  item,
  origin,
  thumbSrc,
  preview,
  loading,
  error,
  onClose,
  onDownload,
  onDelete,
}: {
  item: MediaItem;
  origin: DOMRect | null;
  thumbSrc: string | null;
  preview: PreviewResult | null;
  loading: boolean;
  error: string | null;
  onClose: () => void;
  onDownload: () => void;
  onDelete?: () => void;
}) {
  const backdropRef = useRef<HTMLDivElement>(null);
  const chromeRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const ghostRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const closingRef = useRef(false);

  const [phase, setPhase] = useState<'opening' | 'open' | 'closing'>('opening');
  const [mediaReady, setMediaReady] = useState(false);
  // Ghost baru memudar setelah media asli sudah tergambar, supaya tidak ada frame kosong.
  const [swapped, setSwapped] = useState(false);
  // Kotak awal (dimensi MediaStore, atau persegi kalau belum diketahui) sudah menyesuaikan ke ukuran asli media.
  const [morphed, setMorphed] = useState(false);
  // Ukuran asli dari file yang dimuat; dimensi MediaStore kadang belum memperhitungkan rotasi.
  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number } | null>(null);
  const [target, setTarget] = useState<Box | null>(null);
  // Browser gagal membuka file (mis. HEIC atau codec video yang tidak didukung).
  const [mediaError, setMediaError] = useState(false);
  const shownError = error ?? (mediaError ? 'Format file ini tidak bisa ditampilkan.' : null);

  const reduceMotion = useMemo(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches, []);
  // Transisi elemen bersama butuh posisi thumbnail asal; audio tidak punya gambar.
  const shared = Boolean(origin && thumbSrc && item.kind !== 'audio') && !reduceMotion;
  const mediaWidth = naturalSize?.width ?? item.width;
  const mediaHeight = naturalSize?.height ?? item.height;

  useLayoutEffect(() => {
    const measure = () => {
      const stage = stageRef.current;
      if (!stage) return;
      const rect = stage.getBoundingClientRect();
      // Sebelum morph, ghost tetap di kotak awal yang sama dengan tujuan animasi buka,
      // supaya ukurannya tidak melompat saat ukuran asli file baru diketahui.
      setTarget(shared && !morphed ? placeBox(rect, item.width, item.height) : placeBox(rect, mediaWidth, mediaHeight));
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [mediaWidth, mediaHeight, item.width, item.height, shared, morphed]);

  // Animasi buka: thumbnail "terbang" dari posisinya di grid ke tengah layar.
  useLayoutEffect(() => {
    if (reduceMotion) {
      setPhase('open');
      return;
    }
    const fade = { duration: OPEN_MS, easing: EASE, fill: 'both' as const };
    const anims: Animation[] = [];
    if (backdropRef.current) anims.push(backdropRef.current.animate([{ opacity: 0 }, { opacity: 1 }], fade));
    if (chromeRef.current) anims.push(chromeRef.current.animate([{ opacity: 0 }, { opacity: 1 }], fade));

    const stage = stageRef.current;
    const to = stage ? placeBox(stage.getBoundingClientRect(), item.width, item.height) : null;
    const source = findThumbnail(item.id);
    if (shared && origin && to && ghostRef.current) {
      anims.push(ghostRef.current.animate([boxFrame(origin, 8), boxFrame(to, 0)], fade));
      if (source) source.style.visibility = 'hidden';
    } else if (stage) {
      anims.push(stage.animate([{ opacity: 0, transform: 'scale(0.96)' }, { opacity: 1, transform: 'scale(1)' }], fade));
    }

    let cancelled = false;
    void Promise.all(anims.map((anim) => anim.finished))
      .then(() => {
        if (cancelled) return;
        anims.forEach((anim) => anim.cancel());
        setPhase('open');
      })
      .catch(() => undefined)
      .finally(() => {
        if (source) source.style.visibility = '';
      });
    return () => {
      cancelled = true;
      anims.forEach((anim) => anim.cancel());
      if (source) source.style.visibility = '';
    };
    // Hanya sekali saat viewer dipasang (viewer di-key per item).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Animasi tutup: media mengecil kembali ke thumbnail-nya (kalau masih terlihat di layar).
  const requestClose = useCallback(() => {
    if (closingRef.current) return;
    closingRef.current = true;
    videoRef.current?.pause();
    if (reduceMotion) {
      onClose();
      return;
    }
    setPhase('closing');

    const fade = { duration: CLOSE_MS, easing: EASE, fill: 'both' as const };
    const anims: Animation[] = [];
    if (backdropRef.current) anims.push(backdropRef.current.animate([{ opacity: 1 }, { opacity: 0 }], fade));
    if (chromeRef.current) anims.push(chromeRef.current.animate([{ opacity: 1 }, { opacity: 0 }], fade));

    const stage = stageRef.current;
    const ghostNow = ghostRef.current?.getBoundingClientRect();
    // Masih loading: mulai dari posisi kotak saat ini, bukan ukuran asli file, agar tidak melompat.
    const from =
      !swapped && ghostNow && ghostNow.width > 0
        ? { left: ghostNow.left, top: ghostNow.top, width: ghostNow.width, height: ghostNow.height }
        : stage
          ? placeBox(stage.getBoundingClientRect(), mediaWidth, mediaHeight)
          : null;
    const thumb = findThumbnail(item.id);
    const thumbRect = thumb?.getBoundingClientRect();
    const ghost = ghostRef.current;
    if (shared && ghost && from) {
      ghost.style.visibility = 'visible';
      if (thumb && thumbRect && isOnScreen(thumbRect)) {
        thumb.style.visibility = 'hidden';
        anims.push(ghost.animate([boxFrame(from, 0), boxFrame(thumbRect, 8)], fade));
      } else {
        anims.push(
          ghost.animate(
            [
              { ...boxFrame(from, 0), opacity: 1, transform: 'scale(1)' },
              { ...boxFrame(from, 0), opacity: 0, transform: 'scale(0.92)' },
            ],
            fade,
          ),
        );
      }
    }

    void Promise.all(anims.map((anim) => anim.finished))
      .catch(() => undefined)
      .finally(() => {
        if (thumb) thumb.style.visibility = '';
        onClose();
      });
  }, [reduceMotion, onClose, mediaWidth, mediaHeight, item.id, shared, swapped]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') requestClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [requestClose]);

  const location = item.relativePath || item.bucketName;
  const placed = shared && target;
  const showMedia = phase === 'open' && (!shared || (mediaReady && morphed));
  const showGhost = shared && !shownError;
  const ghostFaded = swapped && phase !== 'closing';
  const mediaStyle = placed
    ? { position: 'fixed' as const, left: target.left, top: target.top, width: target.width, height: target.height }
    : undefined;
  const mediaClass = clsx(
    placed ? 'object-contain' : 'max-h-full max-w-full object-contain',
    showMedia ? 'opacity-100' : 'opacity-0',
    // Tanpa ghost, media cukup memudar masuk; dengan ghost, ghost yang memudar keluar di atasnya.
    !shared && 'transition-opacity duration-200',
    phase === 'closing' && 'invisible',
  );
  const markReady = (width: number, height: number) => {
    if (width > 0 && height > 0) setNaturalSize({ width, height });
    setMediaReady(true);
  };
  const markImageReady = (img: HTMLImageElement) => {
    // Tunggu decode selesai agar gambar besar tidak muncul kosong satu frame.
    void img
      .decode()
      .catch(() => undefined)
      .then(() => markReady(img.naturalWidth, img.naturalHeight));
  };

  // Setelah animasi buka selesai dan media siap: kotak awal menyesuaikan sekali ke ukuran asli media,
  // lalu thumbnail diganti media. Menunggu fase 'open' agar morph tidak bertabrakan dengan animasi buka.
  useEffect(() => {
    if (!shared || phase !== 'open' || !mediaReady || morphed) return;
    const ghost = ghostRef.current;
    const stage = stageRef.current;
    if (!ghost || !stage) return;
    const real = fitBox(stage.getBoundingClientRect(), mediaWidth, mediaHeight);
    const from = ghost.getBoundingClientRect();
    const same =
      real &&
      Math.abs(real.left - from.left) < 1 &&
      Math.abs(real.top - from.top) < 1 &&
      Math.abs(real.width - from.width) < 1 &&
      Math.abs(real.height - from.height) < 1;
    if (!real || same) {
      setMorphed(true);
      return;
    }
    let cancelled = false;
    const morph = ghost.animate([boxFrame(from, 0), boxFrame(real, 0)], {
      duration: MORPH_MS,
      easing: EASE,
      fill: 'forwards',
    });
    morph.finished
      .then(() => {
        if (cancelled) return;
        setTarget(real);
        setMorphed(true);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      morph.cancel();
    };
  }, [shared, phase, mediaReady, morphed, mediaWidth, mediaHeight]);

  // Video baru diputar setelah benar-benar terlihat, supaya suara tidak mendahului gambar.
  useEffect(() => {
    if (showMedia && mediaReady) void videoRef.current?.play().catch(() => undefined);
  }, [showMedia, mediaReady]);

  useEffect(() => {
    if (!showMedia || swapped) return;
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => setSwapped(true));
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, [showMedia, swapped]);

  return createPortal(
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true">
      <div ref={backdropRef} className="absolute inset-0 bg-black" />

      <div ref={chromeRef} className="relative flex h-full flex-col">
        <div className="flex shrink-0 items-center justify-between gap-4 border-b border-white/[0.06] bg-black/80 px-5 py-3">
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold text-zinc-50">{item.displayName}</h2>
            <p className="mt-0.5 truncate text-xs text-zinc-500">
              {location ? `${location} · ` : ''}
              {formatBytes(item.sizeBytes)}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {onDelete && (
              <Button
                variant="danger"
                size="sm"
                aria-label="Hapus"
                onClick={onDelete}
                icon={<Trash2 className="h-3.5 w-3.5" />}
              />
            )}
            <Button variant="primary" size="sm" onClick={onDownload} icon={<Download className="h-3.5 w-3.5" />}>
              Simpan ke PC
            </Button>
            <button
              type="button"
              onClick={requestClose}
              className="rounded-md p-2 text-zinc-400 transition-colors hover:bg-white/[0.08] hover:text-zinc-50"
              aria-label="Tutup"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <div
          ref={stageRef}
          className="flex min-h-0 flex-1 items-center justify-center"
          style={{ padding: STAGE_PADDING }}
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) requestClose();
          }}
        >
          {loading && !shared && (
            <div className="flex flex-col items-center gap-3 text-[13px] text-zinc-500">
              <Spinner className="h-6 w-6" />
              Menyiapkan pratinjau...
            </div>
          )}
          {!loading && shownError && (
            <div className="px-6 text-center text-sm text-rose-300">Gagal memuat pratinjau: {shownError}</div>
          )}
          {!loading && preview && !mediaError && (
            preview.mimeType.startsWith('video/') ? (
              <video
                ref={videoRef}
                key={preview.url}
                src={preview.url}
                controls
                preload="auto"
                onLoadedData={(event) => markReady(event.currentTarget.videoWidth, event.currentTarget.videoHeight)}
                onError={() => setMediaError(true)}
                style={mediaStyle}
                className={clsx('bg-black', mediaClass)}
              />
            ) : preview.mimeType.startsWith('audio/') ? (
              <div className="flex w-full flex-col items-center gap-4">
                <Music className="h-12 w-12 text-zinc-600" />
                <audio key={preview.url} src={preview.url} controls autoPlay className="w-full max-w-md" />
              </div>
            ) : (
              <img
                key={preview.url}
                src={preview.url}
                alt={item.displayName}
                draggable={false}
                ref={(img) => {
                  if (img?.complete && img.naturalWidth > 0 && !mediaReady) markImageReady(img);
                }}
                onLoad={(event) => markImageReady(event.currentTarget)}
                onError={() => setMediaError(true)}
                style={mediaStyle}
                className={mediaClass}
              />
            )
          )}
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-x-6 gap-y-1 border-t border-white/[0.06] bg-black/80 px-5 py-2.5 text-xs text-zinc-500">
          <span>
            Diambil: <span className="text-zinc-300">{formatDateTime(item.dateTaken ?? item.dateModified)}</span>
          </span>
          {item.width && item.height ? (
            <span>
              Dimensi:{' '}
              <span className="text-zinc-300">
                {item.width} × {item.height}
              </span>
            </span>
          ) : null}
          {item.durationMs ? (
            <span>
              Durasi: <span className="text-zinc-300">{formatDuration(item.durationMs)}</span>
            </span>
          ) : null}
        </div>
      </div>

      {shared && (
        <div
          ref={ghostRef}
          aria-hidden
          className="pointer-events-none fixed overflow-hidden bg-white/[0.04]"
          style={{
            ...(target ?? (origin ? { left: origin.left, top: origin.top, width: origin.width, height: origin.height } : {})),
            visibility: showGhost ? 'visible' : 'hidden',
            opacity: ghostFaded ? 0 : 1,
            transition: ghostFaded ? `opacity ${FADE_MS}ms ease-out` : 'none',
          }}
        >
          <img src={thumbSrc ?? undefined} alt="" draggable={false} className="h-full w-full object-cover" />
          {phase === 'open' && !mediaReady && (
            <div className="absolute inset-0 flex items-center justify-center bg-black/20">
              <Spinner className="h-6 w-6" />
            </div>
          )}
        </div>
      )}
    </div>,
    document.body,
  );
}
