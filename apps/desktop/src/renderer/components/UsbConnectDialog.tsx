import { useEffect, useMemo, useState } from 'react';
import { Cable, Smartphone } from 'lucide-react';
import { useAppStore } from '../store';
import { api } from '../lib/api';
import { cleanError } from '../lib/format';
import { Button, Modal } from './ui';

const CLIENT_NAME_KEY = 'droidbridge.clientName';

/**
 * Muncul otomatis saat HP baru terdeteksi lewat USB.
 * User cukup klik "OK" untuk menyambungkan; "Batal" menyembunyikannya sampai kabel dicolok ulang.
 */
export function UsbConnectDialog() {
  const discovered = useAppStore((state) => state.discovered);
  const refreshDevices = useAppStore((state) => state.refreshDevices);
  const setCurrentDeviceId = useAppStore((state) => state.setCurrentDeviceId);
  const pushToast = useAppStore((state) => state.pushToast);

  const [dismissed, setDismissed] = useState<Set<string>>(() => new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Lupakan "Batal" untuk HP yang sudah dicabut, supaya dialog muncul lagi saat dicolok ulang.
  useEffect(() => {
    setDismissed((prev) => {
      const present = new Set(discovered.map((d) => d.id));
      const next = new Set([...prev].filter((id) => present.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [discovered]);

  const candidate = useMemo(
    () => discovered.find((d) => d.transport === 'usb' && !d.paired && !dismissed.has(d.id)) ?? null,
    [discovered, dismissed],
  );

  useEffect(() => {
    setError(null);
  }, [candidate?.id]);

  if (!candidate) return null;

  const handleConnect = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const device = await api.devices.pair({
        host: candidate.host,
        port: candidate.port,
        name: localStorage.getItem(CLIENT_NAME_KEY) || 'Komputer ini',
      });
      await refreshDevices();
      setCurrentDeviceId(device.id);
      pushToast('success', `${device.name} terhubung.`);
    } catch (err) {
      setError(cleanError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCancel = () => {
    if (busy) return;
    setDismissed((prev) => new Set(prev).add(candidate.id));
  };

  return (
    <Modal open onClose={handleCancel} maxWidth="max-w-sm" closable={!busy}>
      <div className="px-6 pb-6 pt-7 text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-indigo-500/15">
          <Smartphone className="h-6 w-6 text-indigo-300" strokeWidth={1.8} />
        </div>
        <h2 className="mt-4 text-base font-semibold text-zinc-50">{candidate.name}</h2>
        <p className="mt-1.5 flex items-center justify-center gap-1.5 text-xs text-zinc-500">
          <Cable className="h-3.5 w-3.5" />
          Terdeteksi lewat USB
        </p>
        <p className="mt-4 text-sm text-zinc-300">Sambungkan HP ini ke komputer?</p>

        {error && <p className="mt-3 text-xs leading-relaxed text-rose-300">{error}</p>}

        <div className="mt-6 grid grid-cols-2 gap-2.5">
          <Button variant="ghost" disabled={busy} onClick={handleCancel}>
            Batal
          </Button>
          <Button variant="primary" loading={busy} onClick={() => void handleConnect()}>
            OK
          </Button>
        </div>
      </div>
    </Modal>
  );
}
