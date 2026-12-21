import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import usbConnectionImage from './assets/usb-connection.png';
import { api } from './lib/api';
import { useAppStore, useCurrentDevice } from './store';
import { Button, Modal } from './components/ui';
import { UsbConnectDialog } from './components/UsbConnectDialog';
import { Sidebar } from './components/Sidebar';
import { Toasts } from './components/Toasts';
import { TransferCenter } from './components/TransferCenter';
import { TaskTray } from './components/TaskTray';
import { TitleBar } from './components/TitleBar';
import { BackupScreen } from './screens/BackupScreen';
import { FilesScreen } from './screens/FilesScreen';
import { GalleryScreen } from './screens/GalleryScreen';
import { InfoScreen } from './screens/InfoScreen';
import { MtpScreen } from './screens/MtpScreen';
import { MtpGalleryScreen } from './screens/MtpGalleryScreen';
import { MtpInfoScreen } from './screens/MtpInfoScreen';

const TROUBLESHOOT_TIPS = [
  'Pastikan aplikasi DroidBridge sudah dibuka di HP (Android 8.0 ke atas).',
  'Gunakan kabel data USB, bukan kabel yang hanya untuk mengisi daya.',
  'Setujui "Izinkan USB debugging" yang muncul di layar HP.',
  'Coba colok ulang kabel atau pindahkan ke port USB lain.',
];

function Welcome() {
  const [helpOpen, setHelpOpen] = useState(false);
  return (
    <div className="flex h-full flex-col items-center justify-center p-8 text-center">
      <img src={usbConnectionImage} alt="Ponsel dan laptop terhubung dengan kabel USB" className="mb-8 w-72 max-w-full" />
      <h1 className="text-2xl font-semibold tracking-tight text-zinc-50">Menunggu Koneksi USB</h1>
      <p className="mt-2 text-sm text-zinc-500">Sambungkan HP Android Anda dengan kabel data USB</p>
      <div className="mt-8 flex items-center gap-2 text-xs text-zinc-500">
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        Mencari sambungan
      </div>
      <button
        type="button"
        onClick={() => setHelpOpen(true)}
        className="mt-6 text-xs text-indigo-400 hover:text-indigo-300"
      >
        HP tidak terdeteksi?
      </button>

      <Modal open={helpOpen} onClose={() => setHelpOpen(false)} title="HP tidak terdeteksi?" maxWidth="max-w-md">
        <div className="px-6 pb-6 pt-2">
          <ol className="space-y-3 text-left">
            {TROUBLESHOOT_TIPS.map((tip, index) => (
              <li key={tip} className="flex gap-3 text-sm text-zinc-300">
                <span className="w-4 shrink-0 tabular-nums text-zinc-600">{index + 1}</span>
                <span>{tip}</span>
              </li>
            ))}
          </ol>
          <div className="mt-6 flex justify-end">
            <Button variant="primary" onClick={() => setHelpOpen(false)}>
              Mengerti
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

export default function App() {
  const ready = useAppStore((state) => state.ready);
  const activeTab = useAppStore((state) => state.activeTab);
  const currentDeviceId = useAppStore((state) => state.currentDeviceId);
  const device = useCurrentDevice();
  const init = useAppStore((state) => state.init);
  const setDiscovered = useAppStore((state) => state.setDiscovered);
  const setUsbStatus = useAppStore((state) => state.setUsbStatus);
  const setMtpDevices = useAppStore((state) => state.setMtpDevices);
  const mtpDevice = useAppStore((state) => state.mtpDevices[0] ?? null);
  const upsertDevice = useAppStore((state) => state.upsertDevice);
  const setSyncProgress = useAppStore((state) => state.setSyncProgress);
  const upsertTransfer = useAppStore((state) => state.upsertTransfer);

  useEffect(() => {
    void init();
  }, [init]);

  useEffect(() => {
    const unsubs = [
      api.onDevicesDiscovered((devices) => setDiscovered(devices)),
      api.onUsbStatus((statuses) => setUsbStatus(statuses)),
      api.onMtpDevices((devices) => setMtpDevices(devices)),
      api.onDeviceStatus((status) => upsertDevice(status)),
      api.onMediaSyncProgress((progress) => {
        setSyncProgress(progress);
      }),
      api.onTransferProgress((progress) => upsertTransfer(progress)),
    ];
    return () => unsubs.forEach((unsub) => unsub());
  }, [setDiscovered, setUsbStatus, setMtpDevices, upsertDevice, setSyncProgress, upsertTransfer]);

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#0e0e10] text-zinc-100">
      <TitleBar />
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <Sidebar />
        <main className="flex min-w-0 flex-1 flex-col overflow-hidden app-bg">
          {!ready ? (
            <div className="flex flex-1 items-center justify-center">
              <Loader2 className="h-5 w-5 animate-spin text-zinc-600" />
            </div>
          ) : (!device || !device.online) && mtpDevice ? (
            // USB debugging belum aktif, tapi HP terbaca lewat mode Transfer file: mode dasar (MTP).
            activeTab === 'files' ? (
              <MtpScreen key={`mtp-files-${mtpDevice.id}`} device={mtpDevice} />
            ) : activeTab === 'backup' ? (
              <BackupScreen key={`mtp-backup-${mtpDevice.id}`} device={{ ...mtpDevice, online: true }} mtp />
            ) : activeTab === 'info' ? (
              <MtpInfoScreen key={`mtp-info-${mtpDevice.id}`} device={mtpDevice} />
            ) : (
              <MtpGalleryScreen key={`mtp-gallery-${mtpDevice.id}`} device={mtpDevice} />
            )
          ) : !device || !device.online ? (
            // Tidak ada HP yang terhubung: kembali ke layar awal, jangan tetap di HP sebelumnya.
            <Welcome />
          ) : (
            <>
              <div className="min-h-0 flex-1">
                {activeTab === 'gallery' && <GalleryScreen key={`gallery-${currentDeviceId}`} device={device} />}
                {activeTab === 'files' && <FilesScreen key={`files-${currentDeviceId}`} device={device} />}
                {activeTab === 'info' && <InfoScreen key={`info-${currentDeviceId}`} device={device} />}
                {activeTab === 'backup' && <BackupScreen key={`backup-${currentDeviceId}`} device={device} />}
              </div>
            </>
          )}
        </main>
      </div>
      <TaskTray />
      <TransferCenter />
      <UsbConnectDialog />
      <Toasts />
    </div>
  );
}
