import { existsSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import {
  MEDIA_BACKUP_PRESETS,
  type FsEntry,
  type MediaItem,
} from '@droidbridge/protocol';
import type { ManifestRow } from './db.js';
import {
  mediaRelativeSegments,
  resolveWithin,
  sanitizeRelativeSegments,
  sanitizeSegment,
  uniqueDestinationPath,
} from './pathUtils.js';

export interface BackupSourceItem {
  sourceKey: string;
  type: 'media' | 'saf';
  mediaId?: string;
  rootId?: string;
  docId?: string;
  /** Segmen path tujuan yang sudah aman (di bawah Media/ atau Files/). */
  relSegments: string[];
  /** Path relatif asli untuk ditampilkan/log. */
  displayPath: string;
  sizeBytes: number;
  dateModified: number;
  mimeType: string;
}

export interface BackupDiff {
  newItems: BackupSourceItem[];
  changed: BackupSourceItem[];
  unchanged: BackupSourceItem[];
  toDownload: BackupSourceItem[];
  skippedCount: number;
  totalBytesToDownload: number;
}

export interface AssignedBackupItem {
  item: BackupSourceItem;
  localPath: string;
  /** Path relatif terhadap folder <destination>/<deviceFolder>/ untuk ditampilkan. */
  relPath: string;
}

function normalizeRemoteRelative(relativePath: string, displayName: string): string {
  const dir = relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
  const prefix = dir === '' ? '' : dir.endsWith('/') ? dir : `${dir}/`;
  return `${prefix}${displayName}`;
}

export function presetPrefixes(presetIds: string[]): string[] {
  const byId = new Map(MEDIA_BACKUP_PRESETS.map((p) => [p.id, p]));
  const prefixes: string[] = [];
  for (const id of presetIds) {
    for (const prefix of byId.get(id)?.prefixes ?? []) prefixes.push(prefix);
  }
  return prefixes;
}

/** Pilih media yang relativePath-nya cocok dengan preset backup. */
export function selectMediaForPresets(items: MediaItem[], presetIds: string[]): MediaItem[] {
  const prefixes = presetPrefixes(presetIds);
  if (prefixes.length === 0) return [];
  const seen = new Set<string>();
  const selected: MediaItem[] = [];
  for (const item of items) {
    const full = normalizeRemoteRelative(item.relativePath, item.displayName);
    if (prefixes.some((prefix) => full.startsWith(prefix)) && !seen.has(item.id)) {
      seen.add(item.id);
      selected.push(item);
    }
  }
  return selected;
}

export function mediaToSourceItem(item: MediaItem): BackupSourceItem {
  const remote = normalizeRemoteRelative(item.relativePath, item.displayName);
  return {
    sourceKey: `media:${remote}`,
    type: 'media',
    mediaId: item.id,
    relSegments: mediaRelativeSegments(item.relativePath, item.displayName),
    displayPath: remote,
    sizeBytes: item.sizeBytes,
    dateModified: item.dateModified,
    mimeType: item.mimeType,
  };
}

export function safToSourceItem(
  rootId: string,
  rootName: string,
  folderSegments: string[],
  entry: FsEntry,
): BackupSourceItem {
  const rawRel = [...folderSegments, entry.name].join('/');
  const safeFolders = folderSegments.flatMap((segment) => sanitizeRelativeSegments(segment));
  return {
    sourceKey: `saf:${rootId}:${rawRel}`,
    type: 'saf',
    rootId,
    docId: entry.docId,
    relSegments: [sanitizeSegment(rootName, 'Folder'), ...safeFolders, sanitizeSegment(entry.name)],
    displayPath: `${rootName}/${rawRel}`,
    sizeBytes: entry.sizeBytes,
    dateModified: entry.lastModified,
    mimeType: entry.mimeType ?? 'application/octet-stream',
  };
}

/**
 * Bandingkan item remote dengan manifest backup.
 * Item dianggap tidak berubah jika size + dateModified sama dan file lokal masih ada.
 */
export function buildBackupDiff(
  sourceItems: BackupSourceItem[],
  manifest: Map<string, ManifestRow>,
  localExists: (localPath: string) => boolean = existsSync,
): BackupDiff {
  const newItems: BackupSourceItem[] = [];
  const changed: BackupSourceItem[] = [];
  const unchanged: BackupSourceItem[] = [];
  const toDownload: BackupSourceItem[] = [];
  let totalBytesToDownload = 0;

  for (const item of sourceItems) {
    const existing = manifest.get(item.sourceKey);
    const same =
      existing !== undefined &&
      existing.sizeBytes === item.sizeBytes &&
      existing.dateModified === item.dateModified &&
      localExists(existing.localPath);

    if (same) {
      unchanged.push(item);
      continue;
    }
    if (existing) changed.push(item);
    else newItems.push(item);
    toDownload.push(item);
    totalBytesToDownload += Math.max(0, item.sizeBytes);
  }

  return {
    newItems,
    changed,
    unchanged,
    toDownload,
    skippedCount: unchanged.length,
    totalBytesToDownload,
  };
}

/**
 * Tentukan path tujuan untuk setiap item yang akan di-download, menghindari
 * collision dengan file lain/manifest/file yang sudah ada di disk.
 */
export function assignBackupDestinations(
  destinationRoot: string,
  deviceFolderName: string,
  items: BackupSourceItem[],
  manifest: Map<string, ManifestRow>,
  localExists: (localPath: string) => boolean = existsSync,
): AssignedBackupItem[] {
  const safeDeviceFolder = sanitizeSegment(deviceFolderName, 'Android');
  const baseDir = resolveWithin(resolve(destinationRoot), safeDeviceFolder);
  const mediaDir = resolveWithin(baseDir, 'Media');
  const filesDir = resolveWithin(baseDir, 'Files');

  const claimed = new Set<string>();
  const claimedBy = new Map<string, string>();
  const manifestByPath = new Map<string, ManifestRow>();
  for (const row of manifest.values()) {
    const key = resolve(row.localPath).toLowerCase();
    manifestByPath.set(key, row);
  }

  const results: AssignedBackupItem[] = [];
  for (const item of items) {
    const targetRoot = item.type === 'media' ? mediaDir : filesDir;
    const segments = sanitizeRelativeSegments(item.relSegments.join('/'));
    const fileName = segments[segments.length - 1];
    if (!fileName) continue;
    const parentSegments = segments.slice(0, -1);
    const parentDir = resolveWithin(targetRoot, ...parentSegments);
    const desired = resolveWithin(parentDir, fileName);

    let finalPath = desired;
    const pathKey = (p: string) => resolve(p).toLowerCase();
    const isBlocked = (candidate: string): boolean => {
      const key = pathKey(candidate);
      if (claimed.has(key)) return true;
      const manifestOwner = manifestByPath.get(key);
      if (manifestOwner && manifestOwner.sourceKey !== item.sourceKey) return true;
      const existing = manifest.get(item.sourceKey);
      const ownsManifestPath = existing ? pathKey(existing.localPath) === key : false;
      if (localExists(candidate) && !ownsManifestPath) return true;
      return claimedBy.has(key) && claimedBy.get(key) !== item.sourceKey;
    };

    if (isBlocked(finalPath)) {
      finalPath = uniqueDestinationPath(parentDir, fileName, (candidate) => isBlocked(candidate));
    }
    claimed.add(pathKey(finalPath));
    claimedBy.set(pathKey(finalPath), item.sourceKey);

    let relPath: string;
    try {
      relPath = relative(baseDir, finalPath).replace(/\\/g, '/');
    } catch {
      relPath = `${item.type === 'media' ? 'Media' : 'Files'}/${segments.join('/')}`;
    }
    results.push({ item, localPath: finalPath, relPath });
  }
  return results;
}

/** Helper untuk test/engine: folder device di bawah root tujuan. */
export function backupDeviceDir(destinationRoot: string, deviceFolderName: string): string {
  return join(resolve(destinationRoot), sanitizeSegment(deviceFolderName, 'Android'));
}
