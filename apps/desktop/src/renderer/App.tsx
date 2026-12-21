import { useEffect } from 'react';
import { Cable, Loader2, Waypoints } from 'lucide-react';
import { api } from './lib/api';
import { useAppStore, useCurrentDevice } from './store';
import { StatusDot } from './components/ui';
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

const STEPS = [
  { title: 'Buka aplikasi DroidBridge di HP', desc: 'Tersedia untuk Android 8.0 ke atas.' },
  {
    title: 'Colok HP ke komputer dengan kabel data USB',
    desc: 'Aktifkan USB debugging di HP, lalu setujui "Izinkan USB debugging".',
  },
  { title: 'Klik OK saat HP terdeteksi', desc: 'HP langsung muncul di daftar perangkat.' },
];

function usbStatusLabel(state: string): { text: string; tone: 'success' | 'warning' | 'danger' } {
  switch (state) {
    case 'device':
      return { text: 'Terdeteksi', tone: 'success' };
    case 'unauthorized':
      return { text: 'Setujui "Izinkan USB debugging" di HP', tone: 'warning' };
    case 'waiting_app':
      return { text: 'Buka aplikasi DroidBridge di HP', tone: 'warning' };
    case 'offline':
      return { text: 'Offline — colok ulang kabel', tone: 'danger' };
    default:
      return { text: 'Bermasalah', tone: 'danger' };
  }
}

function Welcome() {
  const usbStatuses = useAppStore((state) => state.usbStatuses);
  return (
    <div className="flex h-full items-center justify-center p-8">
      <div className="w-full max-w-md">
        <Waypoints className="h-6 w-6 text-indigo-400" strokeWidth={2.2} />
        <h1 className="mt-5 text-2xl font-semibold tracking-tight text-zinc-50">
          Transfer Android ke komputer.
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-zinc-500">
          Galeri, file, dan backup media lewat kabel USB — langsung, tanpa cloud.
        </p>

        <ol className="mt-8 space-y-4">
          {STEPS.map((step, index) => (
            <li key={step.title} className="flex gap-3.5">
              <span className="mt-px w-4 shrink-0 text-sm tabular-nums text-zinc-600">{index + 1}</span>
              <div className="min-w-0">
                <p className="text-sm text-zinc-200">{step.title}</p>
                <p className="mt-0.5 text-xs text-zinc-500">{step.desc}</p>
              </div>
            </li>
          ))}
        </ol>

        <div className="mt-9 rounded-lg bg-white/[0.03] px-4 py-3">
          {usbStatuses.length === 0 ? (
            <p className="flex items-center gap-2 text-xs text-zinc-500">
              <Cable className="h-3.5 w-3.5 shrink-0" />
              Menunggu HP dicolok lewat USB...
            </p>
          ) : (
            <ul className="space-y-2">
              {usbStatuses.map((status) => {
                const label = usbStatusLabel(status.state);
                return (
                  <li key={status.serial} className="flex items-center gap-2 text-xs">
                    <StatusDot tone={label.tone} device />
                    <span className="truncate text-zinc-200">{status.name ?? status.model ?? status.serial}</span>
                    <span className="ml-auto shrink-0 text-zinc-500">{label.text}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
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
            <MtpScreen key={mtpDevice.id} device={mtpDevice} />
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
