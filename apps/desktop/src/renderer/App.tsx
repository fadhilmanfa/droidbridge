import { useEffect, useState } from 'react';
import { Loader2, Plus, RefreshCw, Waypoints, WifiOff } from 'lucide-react';
import { api } from './lib/api';
import { cleanError } from './lib/format';
import { useAppStore, useCurrentDevice } from './store';
import { Button } from './components/ui';
import { PairingDialog } from './components/PairingDialog';
import { Sidebar } from './components/Sidebar';
import { Toasts } from './components/Toasts';
import { TransferCenter } from './components/TransferCenter';
import { BackupScreen } from './screens/BackupScreen';
import { FilesScreen } from './screens/FilesScreen';
import { GalleryScreen } from './screens/GalleryScreen';
import { InfoScreen } from './screens/InfoScreen';

const STEPS = [
  { title: 'Pasang aplikasi DroidBridge di HP', desc: 'Tersedia untuk Android 8.0 ke atas.' },
  {
    title: 'Colokkan kabel USB, atau gunakan Wi-Fi yang sama',
    desc: 'USB 3 dengan USB debugging aktif memberi kecepatan maksimal.',
  },
  { title: 'Masukkan kode pairing 6 digit', desc: 'Tekan “Pairing Baru” di HP untuk melihat kodenya.' },
];

function Welcome() {
  const openPairing = useAppStore((state) => state.setPairingOpen);
  return (
    <div className="flex h-full items-center justify-center p-8">
      <div className="w-full max-w-md">
        <Waypoints className="h-6 w-6 text-indigo-400" strokeWidth={2.2} />
        <h1 className="mt-5 text-2xl font-semibold tracking-tight text-zinc-50">
          Transfer Android ke komputer.
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-zinc-500">
          Galeri, file, dan backup media lewat USB atau Wi-Fi lokal — langsung, tanpa cloud.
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

        <Button
          variant="primary"
          size="lg"
          className="mt-9"
          onClick={() => openPairing(true)}
          icon={<Plus className="h-4 w-4" />}
        >
          Pairing perangkat
        </Button>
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
  const upsertDevice = useAppStore((state) => state.upsertDevice);
  const setSyncProgress = useAppStore((state) => state.setSyncProgress);
  const upsertTransfer = useAppStore((state) => state.upsertTransfer);
  const pushToast = useAppStore((state) => state.pushToast);
  const refreshDevices = useAppStore((state) => state.refreshDevices);
  const [reconnecting, setReconnecting] = useState(false);

  useEffect(() => {
    void init();
  }, [init]);

  useEffect(() => {
    const unsubs = [
      api.onDevicesDiscovered((devices) => setDiscovered(devices)),
      api.onUsbStatus((statuses) => setUsbStatus(statuses)),
      api.onDeviceStatus((status) => upsertDevice(status)),
      api.onMediaSyncProgress((progress) => {
        setSyncProgress(progress);
      }),
      api.onTransferProgress((progress) => upsertTransfer(progress)),
    ];
    return () => unsubs.forEach((unsub) => unsub());
  }, [setDiscovered, setUsbStatus, upsertDevice, setSyncProgress, upsertTransfer]);

  const handleReconnect = async () => {
    if (!device) return;
    setReconnecting(true);
    try {
      await api.device.getInfo(device.id, true);
      await refreshDevices();
      pushToast('success', `${device.name} terhubung kembali.`);
    } catch (err) {
      pushToast('error', cleanError(err));
    } finally {
      setReconnecting(false);
    }
  };

  return (
    <div className="flex h-screen overflow-hidden bg-[#0e0e10] text-zinc-100">
      <Sidebar />
      <main className="flex min-w-0 flex-1 flex-col overflow-hidden app-bg">
        {!ready ? (
          <div className="flex flex-1 items-center justify-center">
            <Loader2 className="h-5 w-5 animate-spin text-zinc-600" />
          </div>
        ) : !device ? (
          <Welcome />
        ) : (
          <>
            {!device.online && (
              <div className="flex shrink-0 items-center justify-between gap-3 border-b border-white/[0.05] px-8 py-2">
                <div className="flex min-w-0 items-center gap-2 text-xs text-zinc-400">
                  <WifiOff className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                  <span className="truncate">
                    {device.name} offline — sambungkan USB atau Wi-Fi yang sama, dan pastikan aplikasi DroidBridge aktif.
                  </span>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  loading={reconnecting}
                  onClick={() => void handleReconnect()}
                  icon={<RefreshCw className="h-3.5 w-3.5" />}
                >
                  Hubungkan
                </Button>
              </div>
            )}
            <div className="min-h-0 flex-1">
              {activeTab === 'gallery' && <GalleryScreen key={`gallery-${currentDeviceId}`} device={device} />}
              {activeTab === 'files' && <FilesScreen key={`files-${currentDeviceId}`} device={device} />}
              {activeTab === 'info' && <InfoScreen key={`info-${currentDeviceId}`} device={device} />}
              {activeTab === 'backup' && <BackupScreen key={`backup-${currentDeviceId}`} device={device} />}
            </div>
          </>
        )}
      </main>
      <TransferCenter />
      <PairingDialog />
      <Toasts />
    </div>
  );
}
