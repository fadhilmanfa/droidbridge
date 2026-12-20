import { BrowserWindow, type IpcMain, type IpcMainInvokeEvent } from 'electron';
import { IPC_INVOKE } from '@droidbridge/protocol';

/** Handler tombol minimize / maximize / tutup untuk title bar custom. */
export function registerWindowControls(ipcMain: IpcMain): void {
  const fromEvent = (event: IpcMainInvokeEvent) => BrowserWindow.fromWebContents(event.sender);
  const handle = (channel: string, fn: (win: BrowserWindow) => unknown) => {
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, (event) => {
      const win = fromEvent(event);
      return win ? fn(win) : undefined;
    });
  };

  handle(IPC_INVOKE.windowMinimize, (win) => win.minimize());
  handle(IPC_INVOKE.windowToggleMaximize, (win) => (win.isMaximized() ? win.unmaximize() : win.maximize()));
  handle(IPC_INVOKE.windowClose, (win) => win.close());
  handle(IPC_INVOKE.windowIsMaximized, (win) => win.isMaximized());
}
