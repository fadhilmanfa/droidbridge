import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { FsEntry, MediaItem } from '@droidbridge/protocol';
import {
  assignBackupDestinations,
  buildBackupDiff,
  mediaToSourceItem,
  safToSourceItem,
  selectMediaForPresets,
} from '../src/main/backupPlan.js';
import type { ManifestRow } from '../src/main/db.js';

function media(overrides: Partial<MediaItem> & Pick<MediaItem, 'id' | 'displayName' | 'relativePath'>): MediaItem {
  return {
    kind: 'image',
    bucketName: 'Camera',
    mimeType: 'image/jpeg',
    sizeBytes: 1000,
    dateModified: 1000,
    dateTaken: 1000,
    width: 100,
    height: 100,
    durationMs: null,
    ...overrides,
  };
}

function manifestEntry(partial: Partial<ManifestRow> & Pick<ManifestRow, 'sourceKey' | 'localPath'>): ManifestRow {
  return {
    deviceId: 'dev-1',
    destination: 'D:\\Backup',
    relPath: 'Media/DCIM/Camera/a.jpg',
    sizeBytes: 1000,
    dateModified: 1000,
    etag: '"etag-1"',
    backedUpAt: 1,
    ...partial,
  };
}

describe('backupPlan', () => {
  it('memilih media berdasarkan preset', () => {
    const items = [
      media({ id: '1', displayName: 'a.jpg', relativePath: 'DCIM/Camera/' }),
      media({ id: '2', displayName: 'b.mp4', relativePath: 'Movies/', kind: 'video' }),
      media({ id: '3', displayName: 'c.mp3', relativePath: 'Music/', kind: 'audio' }),
      media({ id: '4', displayName: 'd.jpg', relativePath: 'Download/' }),
      media({ id: '5', displayName: 'e.bin', relativePath: 'Android/data/' }),
    ];
    expect(selectMediaForPresets(items, ['dcim']).map((i) => i.id)).toEqual(['1']);
    expect(selectMediaForPresets(items, ['movies', 'download']).map((i) => i.id)).toEqual(['2', '4']);
    expect(selectMediaForPresets(items, ['audio']).map((i) => i.id)).toEqual(['3']);
    expect(selectMediaForPresets(items, [])).toEqual([]);
  });

  it('menghitung diff baru / berubah / tidak berubah', () => {
    const items = [
      media({ id: '1', displayName: 'same.jpg', relativePath: 'DCIM/Camera/', sizeBytes: 500, dateModified: 111 }),
      media({ id: '2', displayName: 'changed.jpg', relativePath: 'DCIM/Camera/', sizeBytes: 900, dateModified: 222 }),
      media({ id: '3', displayName: 'new.jpg', relativePath: 'DCIM/Camera/', sizeBytes: 300, dateModified: 333 }),
      media({ id: '4', displayName: 'missing-local.jpg', relativePath: 'DCIM/Camera/', sizeBytes: 700, dateModified: 444 }),
    ];
    const sources = items.map(mediaToSourceItem);
    const manifest = new Map<string, ManifestRow>([
      [
        'media:DCIM/Camera/same.jpg',
        manifestEntry({
          sourceKey: 'media:DCIM/Camera/same.jpg',
          localPath: '/backup/same.jpg',
          sizeBytes: 500,
          dateModified: 111,
        }),
      ],
      [
        'media:DCIM/Camera/changed.jpg',
        manifestEntry({
          sourceKey: 'media:DCIM/Camera/changed.jpg',
          localPath: '/backup/changed.jpg',
          sizeBytes: 800,
          dateModified: 222,
        }),
      ],
      [
        'media:DCIM/Camera/missing-local.jpg',
        manifestEntry({
          sourceKey: 'media:DCIM/Camera/missing-local.jpg',
          localPath: '/backup/missing.jpg',
          sizeBytes: 700,
          dateModified: 444,
        }),
      ],
    ]);
    const diff = buildBackupDiff(sources, manifest, (p) => p !== '/backup/missing.jpg');
    expect(diff.unchanged.map((i) => i.sourceKey)).toEqual(['media:DCIM/Camera/same.jpg']);
    expect(diff.changed.map((i) => i.sourceKey)).toEqual([
      'media:DCIM/Camera/changed.jpg',
      'media:DCIM/Camera/missing-local.jpg',
    ]);
    expect(diff.newItems.map((i) => i.sourceKey)).toEqual(['media:DCIM/Camera/new.jpg']);
    expect(diff.toDownload).toHaveLength(3);
    expect(diff.skippedCount).toBe(1);
    expect(diff.totalBytesToDownload).toBe(900 + 300 + 700);
  });

  it('mengalokasikan path tujuan dan menghindari collision', () => {
    const root = mkdtempSync(join(tmpdir(), 'db-backup-'));
    const existingSource = mediaToSourceItem(
      media({ id: '1', displayName: 'same-name.jpg', relativePath: 'DCIM/Camera/', sizeBytes: 100 }),
    );
    const newSource = mediaToSourceItem(
      media({ id: '2', displayName: 'same-name.jpg', relativePath: 'DCIM/Camera/', sizeBytes: 200 }),
    );
    // source key berbeda (path remote beda) tapi nama file tujuan sama setelah sanitasi.
    const other = safToSourceItem('root-1', 'Dokumen', [], {
      docId: 'doc-1',
      parentId: 'root',
      name: 'same-name.jpg',
      isDirectory: false,
      sizeBytes: 50,
      lastModified: 1,
      mimeType: 'image/jpeg',
    } satisfies FsEntry);

    const manifest = new Map<string, ManifestRow>([
      [
        existingSource.sourceKey,
        manifestEntry({
          sourceKey: existingSource.sourceKey,
          localPath: join(root, 'Test Phone', 'Media', 'DCIM', 'Camera', 'same-name.jpg'),
          sizeBytes: 100,
          dateModified: 1000,
        }),
      ],
    ]);
    const assigned = assignBackupDestinations(
      root,
      'Test Phone',
      [existingSource, newSource, other],
      manifest,
      (p) => p.endsWith('same-name.jpg') && p.includes('Media'),
    );
    expect(assigned).toHaveLength(3);
    const paths = assigned.map((a) => a.localPath);
    expect(new Set(paths).size).toBe(3);
    expect(assigned[0]?.localPath).toContain('Media');
    expect(assigned[0]?.localPath.endsWith('same-name.jpg')).toBe(true);
    expect(assigned[1]?.localPath.endsWith('same-name (1).jpg')).toBe(true);
    expect(assigned[2]?.localPath).toContain(join('Files', 'Dokumen'));
  });

  it('safToSourceItem menyanitasi nama folder dan file', () => {
    const src = safToSourceItem('root-1', 'Dokumen', ['Laporan:2026'], {
      docId: 'd1',
      parentId: 'root',
      name: 'con.txt',
      isDirectory: false,
      sizeBytes: 10,
      lastModified: 5,
      mimeType: 'text/plain',
    });
    expect(src.sourceKey).toBe('saf:root-1:Laporan:2026/con.txt');
    expect(src.relSegments).toEqual(['Dokumen', 'Laporan_2026', '_con.txt']);
  });
});
