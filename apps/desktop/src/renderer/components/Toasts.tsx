import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { useAppStore } from '../store';
import { clsx } from '../lib/format';

export function Toasts() {
  const toasts = useAppStore((state) => state.toasts);
  const dismissToast = useAppStore((state) => state.dismissToast);
  if (toasts.length === 0) return null;

  return (
    <div className="pointer-events-none fixed right-5 top-5 z-[70] flex w-[340px] flex-col gap-2">
      {toasts.map((toast) => {
        const Icon = toast.kind === 'success' ? CheckCircle2 : toast.kind === 'error' ? AlertCircle : Info;
        return (
          <div
            key={toast.id}
            className="pointer-events-auto flex items-start gap-2.5 rounded-lg bg-[#1c1c1f] px-3.5 py-3 ring-1 ring-white/[0.08] shadow-xl shadow-black/40 animate-slide-up"
          >
            <Icon
              className={clsx(
                'mt-0.5 h-3.5 w-3.5 shrink-0',
                toast.kind === 'success' && 'text-emerald-400',
                toast.kind === 'error' && 'text-rose-400',
                toast.kind === 'info' && 'text-zinc-400',
              )}
            />
            <p className="min-w-0 flex-1 whitespace-pre-line break-words text-[13px] leading-snug text-zinc-200">
              {toast.message}
            </p>
            <button
              type="button"
              onClick={() => dismissToast(toast.id)}
              className="rounded p-0.5 text-zinc-600 transition-colors hover:text-zinc-200"
              aria-label="Tutup notifikasi"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
