import { useEffect, useState, type ReactNode } from 'react';
import { Copy, Minus, Square, X } from 'lucide-react';
import { api } from '../lib/api';
import { clsx } from '../lib/format';

const isMac = api.platform === 'darwin';

function ControlButton({
  label,
  onClick,
  danger = false,
  children,
}: {
  label: string;
  onClick: () => void;
  danger?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={clsx(
        'app-no-drag flex h-full w-[46px] items-center justify-center text-zinc-500 transition-colors duration-150',
        danger ? 'hover:bg-[#c42b1c] hover:text-white' : 'hover:bg-white/[0.06] hover:text-zinc-200',
      )}
    >
      {children}
    </button>
  );
}

/**
 * Title bar custom selebar jendela (bingkai bawaan OS disembunyikan):
 * merek DroidBridge di kiri, gradien biru transparan, dan tombol jendela di kanan.
 * Seluruh bar bisa diseret untuk memindahkan jendela; klik ganda memaksimalkan.
 */
export function TitleBar() {
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    void api.window.isMaximized().then(setMaximized).catch(() => undefined);
    return api.onWindowMaximized(setMaximized);
  }, []);

  return (
    <header className="app-drag relative flex h-8 shrink-0 select-none items-center overflow-hidden bg-[#09090b]">
      <div className={clsx('relative flex items-center gap-2', isMac ? 'ml-[78px]' : 'ml-4')}>
        {/* Pendaran biru tipis yang naik dari garis bawah bar, berpusat di bawah nama aplikasi,
            memudar ke atas dan ke kedua sisi (ujung kiri dan kanan tetap hitam). */}
        <div
          aria-hidden
          className="pointer-events-none absolute left-1/2 top-1/2 h-8 w-[300px] -translate-x-1/2 -translate-y-1/2"
          style={{
            background:
              'radial-gradient(ellipse 50% 100% at 50% 100%, rgba(30, 58, 160, 0.34), rgba(23, 37, 84, 0.10) 55%, transparent)',
          }}
        >
          {/* Garis tipis biru di dasar pendaran. */}
          <div
            className="absolute inset-x-0 bottom-0 h-px"
            style={{ background: 'linear-gradient(90deg, transparent, rgba(59, 110, 210, 0.32), transparent)' }}
          />
        </div>
        <span className="relative text-[12px] font-medium tracking-wide text-zinc-200">DroidBridge</span>
      </div>

      {!isMac && (
        <div className="relative ml-auto flex h-full">
          <ControlButton label="Minimalkan" onClick={() => void api.window.minimize()}>
            <Minus className="h-3.5 w-3.5" strokeWidth={1.25} />
          </ControlButton>
          <ControlButton
            label={maximized ? 'Pulihkan' : 'Maksimalkan'}
            onClick={() => void api.window.toggleMaximize()}
          >
            {maximized ? (
              <Copy className="h-3 w-3 -scale-x-100" strokeWidth={1.25} />
            ) : (
              <Square className="h-3 w-3" strokeWidth={1.25} />
            )}
          </ControlButton>
          <ControlButton label="Tutup" danger onClick={() => void api.window.close()}>
            <X className="h-3.5 w-3.5" strokeWidth={1.25} />
          </ControlButton>
        </div>
      )}

      {/* Garis bawah setipis rambut yang memudar di kedua ujung, pengganti border penuh. */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 bottom-0 h-px"
        style={{
          background:
            'linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.08) 18%, rgba(255, 255, 255, 0.08) 82%, transparent)',
        }}
      />
    </header>
  );
}
