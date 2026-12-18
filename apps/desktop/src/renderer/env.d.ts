/// <reference types="vite/client" />
import type { DesktopApi } from '@droidbridge/protocol';

declare global {
  interface Window {
    droidbridge: DesktopApi;
  }
}

export {};
