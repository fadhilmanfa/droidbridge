export type { components, paths } from './generated/schema.js';
export * from './validators.js';
export * from './types.js';
export * from './ipc.js';

export const API_PREFIX = '/api/v1';
export const PROTOCOL_VERSION = 1;
export const MDNS_SERVICE_TYPE = 'droidbridge';
export const MDNS_SERVICE_PROTOCOL = 'tcp';
export const PAIRING_CODE_LENGTH = 6;
export const PAIRING_CODE_TTL_SECONDS = 120;
export const PAIRING_MAX_ATTEMPTS = 5;

export const MEDIA_KINDS = ['image', 'video', 'audio'] as const;

/** Lokasi file port server Android saat diakses lewat `adb shell`. */
export const ANDROID_PORT_FILE = '/sdcard/Android/data/com.droidbridge.app/files/server_port';
/** Filter accessory AOA (tidak dipakai pada transport ADB; disimpan untuk referensi). */
export const AOA_MANUFACTURER = 'DroidBridge';
export const AOA_MODEL = 'DroidBridge Accessory';

export interface BackupPreset {
  id: string;
  label: string;
  description: string;
  /** Prefix relativePath MediaStore (diawali & diakhiri "/"). */
  prefixes: string[];
}

export const MEDIA_BACKUP_PRESETS: BackupPreset[] = [
  {
    id: 'dcim',
    label: 'DCIM',
    description: 'Foto & video kamera dan screenshot',
    prefixes: ['DCIM/'],
  },
  {
    id: 'pictures',
    label: 'Pictures',
    description: 'Gambar, unduhan gambar, dan screenshot',
    prefixes: ['Pictures/'],
  },
  {
    id: 'movies',
    label: 'Movies',
    description: 'Video dan film di perangkat',
    prefixes: ['Movies/'],
  },
  {
    id: 'download',
    label: 'Download',
    description: 'File media yang diunduh ke folder Download',
    prefixes: ['Download/'],
  },
  {
    id: 'audio',
    label: 'Music & Audio',
    description: 'Musik, rekaman suara, dan audio lainnya',
    prefixes: ['Music/', 'Recordings/', 'Audio/'],
  },
];
