export function formatBytes(bytes: number, decimals = 1): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const exponent = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / 1024 ** exponent;
  const digits = exponent === 0 ? 0 : value >= 100 ? 0 : value >= 10 ? 1 : decimals;
  return `${value.toLocaleString('id-ID', { maximumFractionDigits: digits })} ${units[exponent]}`;
}

export function formatDuration(durationMs: number | null | undefined): string {
  if (!durationMs || durationMs <= 0) return '';
  const totalSeconds = Math.round(durationMs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export function formatDateTime(epochMs: number | null | undefined): string {
  if (!epochMs) return '—';
  try {
    return new Intl.DateTimeFormat('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(epochMs));
  } catch {
    return new Date(epochMs).toLocaleString();
  }
}

export function formatDateShort(epochMs: number | null | undefined): string {
  if (!epochMs) return '—';
  try {
    return new Intl.DateTimeFormat('id-ID', { day: '2-digit', month: 'short', year: 'numeric' }).format(
      new Date(epochMs),
    );
  } catch {
    return new Date(epochMs).toLocaleDateString();
  }
}

export function formatGroupDate(epochMs: number | null | undefined): string {
  if (!epochMs) return 'Tanpa tanggal';
  try {
    return new Intl.DateTimeFormat('id-ID', { month: 'long', year: 'numeric' }).format(new Date(epochMs));
  } catch {
    return new Date(epochMs).toLocaleDateString();
  }
}

/** Kunci tanggal lokal (YYYY-MM-DD) untuk mengelompokkan media per hari. */
export function dayKey(epochMs: number | null | undefined): string {
  if (!epochMs) return 'none';
  const d = new Date(epochMs);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Label grup per hari: "Hari ini", "Kemarin", atau "Sabtu, 19 Desember" (+ tahun bila bukan tahun ini). */
export function formatDayGroup(epochMs: number | null | undefined): string {
  if (!epochMs) return 'Tanpa tanggal';
  const date = new Date(epochMs);
  const today = new Date();
  const key = dayKey(epochMs);
  if (key === dayKey(today.getTime())) return 'Hari ini';
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  if (key === dayKey(yesterday.getTime())) return 'Kemarin';
  try {
    return new Intl.DateTimeFormat('id-ID', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      ...(date.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' }),
    }).format(date);
  } catch {
    return date.toLocaleDateString();
  }
}

export function formatEta(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds < 0) return '—';
  if (seconds < 60) return `${Math.max(0, Math.round(seconds))} dtk`;
  const minutes = Math.floor(seconds / 60);
  const rest = Math.round(seconds % 60);
  if (minutes < 60) return `${minutes} mnt ${rest} dtk`;
  const hours = Math.floor(minutes / 60);
  return `${hours} jam ${minutes % 60} mnt`;
}

export function formatDurationLabel(startMs: number, endMs: number | null): string {
  if (!endMs || endMs <= startMs) return '—';
  const seconds = Math.round((endMs - startMs) / 1000);
  if (seconds < 60) return `${seconds} dtk`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return minutes < 60 ? `${minutes} mnt ${rest} dtk` : `${Math.floor(minutes / 60)} jam ${minutes % 60} mnt`;
}

export function formatSpeed(bytesPerSecond: number | null | undefined): string {
  if (!bytesPerSecond || bytesPerSecond <= 0) return '—';
  return `${formatBytes(bytesPerSecond)}/dtk`;
}

export function cleanError(error: unknown): string {
  const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : 'Terjadi kesalahan';
  return raw
    .replace(/^Error invoking remote method '[^']+':\s*/i, '')
    .replace(/^Error:\s*/i, '')
    .trim();
}

export function shortFingerprint(fingerprint: string): string {
  const groups = fingerprint.replace(/:/g, '').match(/.{1,4}/g) ?? [];
  return groups.slice(0, 4).join(' ').toUpperCase();
}

export function formatFingerprintFull(fingerprint: string): string {
  const groups = fingerprint.replace(/:/g, '').match(/.{1,4}/g) ?? [];
  return groups.join(' ').toUpperCase();
}

export function clsx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

export function basename(path: string): string {
  const parts = path.replace(/[\\/]+$/, '').split(/[\\/]/);
  return parts[parts.length - 1] || path;
}
