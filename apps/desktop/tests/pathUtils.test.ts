import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  mediaRelativeSegments,
  resolveWithin,
  sanitizeRelativeSegments,
  sanitizeSegment,
  uniqueDestinationPath,
} from '../src/main/pathUtils.js';

describe('pathUtils', () => {
  it('menyanitasi karakter ilegal dan nama reserved Windows', () => {
    expect(sanitizeSegment('a<b>c:d"e/f\\g|h?i*j')).toBe('a_b_c_d_e_f_g_h_i_j');
    expect(sanitizeSegment('CON')).toBe('_CON');
    expect(sanitizeSegment('nul.txt')).toBe('_nul.txt');
    expect(sanitizeSegment('lpt1')).toBe('_lpt1');
    expect(sanitizeSegment('  foto. . . ')).toBe('foto');
    expect(sanitizeSegment('...')).toBe('file');
    expect(sanitizeSegment('')).toBe('file');
  });

  it('menolak path traversal', () => {
    expect(() => sanitizeRelativeSegments('../../etc/passwd')).toThrow(/tidak aman/i);
    expect(() => sanitizeRelativeSegments('DCIM/../../rahasia')).toThrow(/tidak aman/i);
    expect(() => resolveWithin('C:\\tujuan', '..', 'luar.txt')).toThrow(/keluar dari folder/i);
  });

  it('menyusun relative path media dengan aman', () => {
    expect(mediaRelativeSegments('DCIM/Camera/', 'IMG:01.jpg')).toEqual(['DCIM', 'Camera', 'IMG_01.jpg']);
    expect(mediaRelativeSegments('', 'foto.png')).toEqual(['foto.png']);
  });

  it('membuat nama unik saat file sudah ada', () => {
    const dir = mkdtempSync(join(tmpdir(), 'db-paths-'));
    writeFileSync(join(dir, 'video.mp4'), 'x');
    const first = uniqueDestinationPath(dir, 'video.mp4');
    expect(first).toBe(join(dir, 'video (1).mp4'));
    const reserved = new Set([join(dir, 'video (1).mp4').toLowerCase()]);
    const second = uniqueDestinationPath(dir, 'video.mp4', (p) => reserved.has(p.toLowerCase()));
    expect(second).toBe(join(dir, 'video (2).mp4'));
  });
});
