import type { DesktopApi } from '@droidbridge/protocol';

/** Wrapper tipis atas API preload; dipisah agar mudah di-mock dan dirawat. */
export const api: DesktopApi = window.droidbridge;
