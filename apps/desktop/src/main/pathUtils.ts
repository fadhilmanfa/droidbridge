import { existsSync } from 'node:fs';
import { basename, extname, join, resolve, sep } from 'node:path';

const ILLEGAL_CHARS = /[<>:"/\\|?*\u0000-\u001f]/g;
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
const TRAILING_DOTS_SPACES = /[. ]+$/g;
const MAX_SEGMENT_LENGTH = 180;

export class PathSafetyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PathSafetyError';
  }
}

/** Sanitasi satu segmen nama file/folder agar aman di Windows dan macOS. */
export function sanitizeSegment(input: string, fallback = 'file'): string {
  let name = String(input ?? '')
    .normalize('NFC')
    .replace(ILLEGAL_CHARS, '_')
    .replace(TRAILING_DOTS_SPACES, '')
    .trim();

  if (!name || name === '.' || name === '..') name = fallback;
  if (WINDOWS_RESERVED.test(name)) name = `_${name}`;

  if (name.length > MAX_SEGMENT_LENGTH) {
    const ext = extname(name);
    const safeExt = ext.length > 0 && ext.length <= 24 ? ext : '';
    const base = safeExt ? name.slice(0, -safeExt.length) : name;
    name = base.slice(0, MAX_SEGMENT_LENGTH - safeExt.length) + safeExt;
  }

  return name || fallback;
}

/**
 * Pecah relative path (dari HP) menjadi segmen yang aman.
 * Menolak segmen ".." — path traversal tidak diizinkan.
 */
export function sanitizeRelativeSegments(relativePath: string): string[] {
  const raw = String(relativePath ?? '').replace(/\\/g, '/');
  const segments: string[] = [];
  for (const part of raw.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') throw new PathSafetyError(`Path tidak aman: ${relativePath}`);
    segments.push(sanitizeSegment(part));
  }
  return segments;
}

/** Gabungkan root dengan segmen dan pastikan hasil tetap di dalam root. */
export function resolveWithin(rootDir: string, ...segments: string[]): string {
  const root = resolve(rootDir);
  const target = resolve(root, ...segments);
  if (target !== root && !target.startsWith(root + sep)) {
    throw new PathSafetyError(`Path keluar dari folder tujuan: ${segments.join('/')}`);
  }
  return target;
}

/** Gabungkan relative path MediaStore (mis. "DCIM/Camera/") + displayName menjadi segmen aman. */
export function mediaRelativeSegments(relativePath: string, displayName: string): string[] {
  const dirSegments = sanitizeRelativeSegments(relativePath);
  return [...dirSegments, sanitizeSegment(displayName)];
}

export function uniqueDestinationPath(
  directory: string,
  fileName: string,
  isTaken?: (candidate: string) => boolean,
): string {
  const safeName = sanitizeSegment(fileName);
  const ext = extname(safeName);
  const base = ext ? safeName.slice(0, -ext.length) : safeName;
  const taken = (candidate: string) => existsSync(candidate) || Boolean(isTaken?.(candidate));

  let candidate = join(directory, safeName);
  let counter = 1;
  while (taken(candidate)) {
    candidate = join(directory, `${base} (${counter})${ext}`);
    counter += 1;
  }
  return candidate;
}

const MIME_BY_EXT: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.heic': 'image/heic',
  '.heif': 'image/heif',
  '.bmp': 'image/bmp',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.webm': 'video/webm',
  '.3gp': 'video/3gpp',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/opus',
  '.flac': 'audio/flac',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain; charset=utf-8',
};

export function mimeFromFileName(fileName: string): string {
  return MIME_BY_EXT[extname(fileName).toLowerCase()] ?? 'application/octet-stream';
}

export function extensionForMime(mimeType: string): string {
  const normalized = mimeType.split(';')[0]?.trim().toLowerCase() ?? '';
  for (const [ext, mime] of Object.entries(MIME_BY_EXT)) {
    if (mime.split(';')[0] === normalized) return ext;
  }
  if (normalized === 'image/jpeg') return '.jpg';
  return '.bin';
}

export function isSafeCacheKey(value: string): boolean {
  return /^[A-Za-z0-9._-]+$/.test(value) && value !== '.' && value !== '..';
}

export function baseNameOf(filePath: string): string {
  return basename(filePath);
}
