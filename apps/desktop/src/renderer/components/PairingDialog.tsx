import { useEffect, useMemo, useState } from 'react';
import { Cable, Check, RefreshCw, ShieldCheck, Wifi } from 'lucide-react';
import { useAppStore } from '../store';
import { api } from '../lib/api';
import { cleanError, clsx } from '../lib/format';
import { Button, Modal, SectionLabel, StatusDot, TextInput } from './ui';

const CLIENT_NAME_KEY = 'droidbridge.clientName';

export function PairingDialog() {
  const open = useAppStore((state) => state.pairingOpen);
  const setOpen = useAppStore((state) => state.setPairingOpen);
  const discovered = useAppStore((state) => state.discovered);
  const usbStatuses = useAppStore((state) => state.usbStatuses);
  const setDiscovered = useAppStore((state) => state.setDiscovered);
  const setUsbStatus = useAppStore((state) => state.setUsbStatus);
  const refreshDevices = useAppStore((state) => state.refreshDevices);
  const setCurrentDeviceId = useAppStore((state) => state.setCurrentDeviceId);
  const pushToast = useAppStore((state) => state.pushToast);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [host, setHost] = useState('');
  const [port, setPort] = useState('');
  const [code, setCode] = useState('');
  const [name, setName] = useState(() => localStorage.getItem(CLIENT_NAME_KEY) || 'Desktop DroidBridge');
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refreshDiscovered = async () => {
    setRefreshing(true);
    try {
      const [list, statuses] = await Promise.all([api.devices.discovered(), api.usb.status()]);
      setDiscovered(list);
      setUsbStatus(statuses);
    } catch {
      // Discovery boleh gagal; input manual tetap tersedia.
    } finally {
      setRefreshing(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    setError(null);
    void refreshDiscovered();
    const timer = setInterval(() => {
      void Promise.all([api.devices.discovered(), api.usb.status()])
        .then(([list, statuses]) => {
          setDiscovered(list);
          setUsbStatus(statuses);
        })
        .catch(() => undefined);
    }, 3000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    setSelectedId(null);
    setHost('');
    setPort('');
    setCode('');
    setError(null);
  }, [open]);

  const sortedDiscovered = useMemo(() => {
    return [...discovered].sort((a, b) => Number(a.paired) - Number(b.paired) || a.name.localeCompare(b.name));
  }, [discovered]);

  const chooseDiscovered = (id: string) => {
    const device = discovered.find((d) => d.id === id);
    if (!device) return;
    setSelectedId(id);
    setHost(device.host);
    setPort(String(device.port));
    setError(null);
  };

  const valid = host.trim().length > 0 && /^\d+$/.test(port.trim()) && Number(port) > 0 && Number(port) <= 65535 && /^\d{6}$/.test(code.trim()) && name.trim().length > 0;

  const handlePair = async () => {
    if (!valid || busy) return;
    setBusy(true);
    setError(null);
    try {
      const device = await api.devices.pair({
        host: host.trim(),
        port: Number(port),
        code: code.trim(),
        name: name.trim(),
      });
      localStorage.setItem(CLIENT_NAME_KEY, name.trim());
      await refreshDevices();
      setCurrentDeviceId(device.id);
      pushToast('success', `${device.name} berhasil dipasangkan.`);
      setOpen(false);
      void refreshDiscovered();
    } catch (err) {
      setError(cleanError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!busy) setOpen(false);
      }}
      title="Pairing perangkat"
      subtitle="Pilih HP yang terdeteksi atau isi alamatnya, lalu masukkan kode 6 digit."
      maxWidth="max-w-3xl"
      closable={!busy}
    >
      <div className="grid gap-8 px-6 pb-6 pt-4 md:grid-cols-2">
        <div className="min-w-0">
          <div className="flex items-center justify-between">
            <SectionLabel>Terdeteksi</SectionLabel>
            <button
              type="button"
              onClick={() => void refreshDiscovered()}
              className="flex items-center gap-1 text-xs text-zinc-500 transition-colors hover:text-zinc-200"
            >
              <RefreshCw className={clsx('h-3 w-3', refreshing && 'animate-spin')} />
              Muat ulang
            </button>
          </div>

          <div className="mt-2 max-h-[220px] space-y-0.5 overflow-y-auto">
            {sortedDiscovered.length === 0 && (
              <p className="py-2 text-xs leading-relaxed text-zinc-500">
                Belum ada yang terdeteksi. Colok USB (aktifkan USB debugging) atau sambungkan ke Wi-Fi yang sama,
                lalu buka DroidBridge di HP dan nyalakan <span className="text-zinc-300">Koneksi Desktop Aktif</span>.
                Atau isi IP dan port secara manual.
              </p>
            )}
            {sortedDiscovered.map((item) => {
              const isSelected = selectedId === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => chooseDiscovered(item.id)}
                  className={clsx(
                    '-mx-2 flex w-[calc(100%+1rem)] items-center gap-3 rounded-md px-2 py-2 text-left transition-colors',
                    isSelected ? 'bg-white/[0.07]' : 'hover:bg-white/[0.04]',
                  )}
                >
                  {item.transport === 'usb' ? (
                    <Cable className="h-4 w-4 shrink-0 text-zinc-500" />
                  ) : (
                    <Wifi className="h-4 w-4 shrink-0 text-zinc-500" />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] text-zinc-100">
                      {item.name}
                      {item.paired && <span className="ml-1.5 text-[11px] text-zinc-600">terpasang</span>}
                    </p>
                    <p className="truncate text-[11px] text-zinc-600">
                      {item.transport === 'usb' ? 'USB · 127.0.0.1' : item.host}:{item.port}
                    </p>
                  </div>
                  {isSelected && <Check className="h-3.5 w-3.5 shrink-0 text-indigo-400" strokeWidth={2.6} />}
                </button>
              );
            })}
          </div>

          {usbStatuses.length > 0 && (
            <div className="mt-6">
              <SectionLabel>Kabel USB</SectionLabel>
              <div className="mt-2 space-y-2.5">
                {usbStatuses.map((status) => {
                  const ok = status.state === 'device';
                  const warn = status.state === 'unauthorized' || status.state === 'waiting_app';
                  return (
                    <div key={status.serial} className="text-xs leading-relaxed">
                      <div className="flex items-center gap-2">
                        <StatusDot tone={ok ? 'success' : warn ? 'warning' : 'danger'} />
                        <span className="truncate text-zinc-200">{status.name ?? status.model ?? status.serial}</span>
                        <span className="ml-auto shrink-0 text-[11px] text-zinc-600">
                          {ok
                            ? 'Siap'
                            : status.state === 'unauthorized'
                              ? 'Perlu izin'
                              : status.state === 'waiting_app'
                                ? 'Tunggu app'
                                : status.state === 'offline'
                                  ? 'Offline'
                                  : 'Error'}
                        </span>
                      </div>
                      {status.message && <p className="mt-0.5 pl-3.5 text-zinc-500">{status.message}</p>}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="mt-6">
            <SectionLabel>Cara pairing</SectionLabel>
            <ol className="mt-2 space-y-1.5 text-xs leading-relaxed text-zinc-500">
              {[
                <>Buka aplikasi <span className="text-zinc-300">DroidBridge</span> di HP.</>,
                <>Nyalakan <span className="text-zinc-300">Koneksi Desktop Aktif</span>.</>,
                <>Tekan <span className="text-zinc-300">Pairing Baru</span> untuk melihat kode.</>,
                <>Masukkan kode di sini dalam 120 detik.</>,
              ].map((step, index) => (
                <li key={index} className="flex gap-2.5">
                  <span className="w-3 shrink-0 tabular-nums text-zinc-700">{index + 1}</span>
                  <span>{step}</span>
                </li>
              ))}
            </ol>
          </div>
        </div>

        <div className="min-w-0">
          <div className="space-y-4">
            <div className="grid grid-cols-[1fr_96px] gap-3">
              <TextInput
                label="Alamat IP"
                placeholder="192.168.1.10"
                value={host}
                onChange={(event) => {
                  setHost(event.target.value);
                  setSelectedId(null);
                }}
                autoFocus
              />
              <TextInput
                label="Port"
                placeholder="52000"
                inputMode="numeric"
                value={port}
                onChange={(event) => {
                  setPort(event.target.value.replace(/[^\d]/g, '').slice(0, 5));
                  setSelectedId(null);
                }}
              />
            </div>

            <TextInput
              label="Kode pairing"
              placeholder="000000"
              inputMode="numeric"
              maxLength={6}
              value={code}
              onChange={(event) => setCode(event.target.value.replace(/[^\d]/g, '').slice(0, 6))}
              className="h-14 text-center text-2xl font-medium tracking-[0.5em] placeholder:tracking-[0.5em]"
            />

            <TextInput
              label="Nama komputer ini"
              placeholder="Laptop-Andi"
              value={name}
              onChange={(event) => setName(event.target.value.slice(0, 60))}
              hint="Ditampilkan di daftar perangkat terpasang pada HP."
            />
          </div>

          {error && <p className="mt-4 text-xs leading-relaxed text-rose-300">{error}</p>}

          <Button
            variant="primary"
            size="lg"
            className="mt-6 w-full"
            disabled={!valid}
            loading={busy}
            onClick={() => void handlePair()}
          >
            {busy ? 'Memasangkan...' : 'Pasangkan'}
          </Button>

          <p className="mt-4 flex items-start gap-2 text-[11px] leading-relaxed text-zinc-600">
            <ShieldCheck className="mt-px h-3.5 w-3.5 shrink-0" />
            HTTPS lokal dengan sertifikat yang di-pin setelah pairing — komputer hanya terhubung ke HP yang kamu pasangkan.
          </p>
        </div>
      </div>
    </Modal>
  );
}
