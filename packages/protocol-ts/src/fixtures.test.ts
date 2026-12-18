import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  DeviceInfoSchema,
  ErrorResponseSchema,
  FsEntriesResponseSchema,
  FsRootsResponseSchema,
  HandshakeResponseSchema,
  MediaPageSchema,
  PairRequestSchema,
  PairResponseSchema,
} from './validators.js';

const here = dirname(fileURLToPath(import.meta.url));
const fixturesDir = resolve(here, '../../../shared/protocol/fixtures');

function fixture(name: string): unknown {
  return JSON.parse(readFileSync(resolve(fixturesDir, name), 'utf8'));
}

describe('kontrak protokol v1 — fixtures', () => {
  it('PairRequest valid', () => {
    expect(PairRequestSchema.parse(fixture('pair-request.json'))).toBeTruthy();
  });

  it('HandshakeResponse valid', () => {
    const hs = HandshakeResponseSchema.parse(fixture('handshake.json'));
    expect(hs.protocolVersion).toBe(1);
    expect(hs.deviceId).toBe('a3f8c1d2-4b5e-4f6a-9c7d-8e9f0a1b2c3d');
  });

  it('PairResponse valid dan device cocok', () => {
    const res = PairResponseSchema.parse(fixture('pair-response.json'));
    expect(res.device.deviceId).toBe('a3f8c1d2-4b5e-4f6a-9c7d-8e9f0a1b2c3d');
    expect(DeviceInfoSchema.parse(fixture('device-info.json'))).toEqual(res.device);
  });

  it('MediaPage valid (termasuk item kosong)', () => {
    const page = MediaPageSchema.parse(fixture('media-page.json'));
    expect(page.items.map((i) => i.kind)).toEqual(['image', 'video', 'audio']);
    expect(page.nextCursor).toBeTruthy();

    const empty = MediaPageSchema.parse(fixture('media-page-empty.json'));
    expect(empty.items).toHaveLength(0);
    expect(empty.nextCursor).toBeNull();
  });

  it('FsRootsResponse & FsEntriesResponse valid', () => {
    const roots = FsRootsResponseSchema.parse(fixture('fs-roots.json'));
    expect(roots.roots.some((r) => r.kind === 'saf')).toBe(true);

    const entries = FsEntriesResponseSchema.parse(fixture('fs-entries.json'));
    expect(entries.entries.some((e) => e.isDirectory)).toBe(true);
    expect(entries.entries.some((e) => !e.isDirectory)).toBe(true);
  });

  it('ErrorResponse valid', () => {
    const err = ErrorResponseSchema.parse(fixture('error-response.json'));
    expect(err.error.code).toBe('INVALID_CODE');
  });
});
