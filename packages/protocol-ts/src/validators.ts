import { z } from 'zod';

export const ErrorDetailSchema = z.object({
  code: z.string(),
  message: z.string(),
});

export const ErrorResponseSchema = z.object({
  error: ErrorDetailSchema,
});

export const PairRequestSchema = z.object({
  clientId: z.string().min(1),
  clientName: z.string().min(1).max(120),
  code: z.string().regex(/^[0-9]{6}$/),
});

export const HandshakeResponseSchema = z.object({
  deviceId: z.string(),
  deviceName: z.string(),
  protocolVersion: z.number().int(),
  appVersion: z.string(),
});

export const DeviceInfoSchema = z.object({
  deviceId: z.string(),
  deviceName: z.string(),
  manufacturer: z.string(),
  model: z.string(),
  androidVersion: z.string(),
  sdkInt: z.number().int(),
  batteryLevel: z.number().int(),
  isCharging: z.boolean(),
  storageTotalBytes: z.number().int(),
  storageFreeBytes: z.number().int(),
  appVersion: z.string(),
  protocolVersion: z.number().int(),
});

export const PairResponseSchema = z.object({
  token: z.string().min(1),
  device: DeviceInfoSchema,
});

export const MediaKindSchema = z.enum(['image', 'video', 'audio']);

export const MediaItemSchema = z.object({
  id: z.string(),
  kind: MediaKindSchema,
  displayName: z.string(),
  relativePath: z.string(),
  bucketName: z.string(),
  mimeType: z.string(),
  sizeBytes: z.number().int(),
  dateModified: z.number().int(),
  dateTaken: z.number().int().nullable(),
  width: z.number().int().nullable(),
  height: z.number().int().nullable(),
  durationMs: z.number().int().nullable(),
});

export const MediaPageSchema = z.object({
  items: z.array(MediaItemSchema),
  nextCursor: z.string().nullable(),
});

export const FsRootKindSchema = z.enum(['media', 'saf']);

export const FsRootSchema = z.object({
  rootId: z.string(),
  name: z.string(),
  kind: FsRootKindSchema,
  description: z.string().nullable(),
});

export const FsRootsResponseSchema = z.object({
  roots: z.array(FsRootSchema),
});

export const FsEntrySchema = z.object({
  docId: z.string(),
  parentId: z.string(),
  name: z.string(),
  isDirectory: z.boolean(),
  sizeBytes: z.number().int(),
  lastModified: z.number().int(),
  mimeType: z.string().nullable(),
});

export const FsEntriesResponseSchema = z.object({
  entries: z.array(FsEntrySchema),
});

export const DeleteFailureSchema = z.object({
  id: z.string(),
  message: z.string(),
});

export const DeleteResultSchema = z.object({
  deleted: z.array(z.string()),
  failed: z.array(DeleteFailureSchema),
});
