import { useEffect, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { CircleAlert, CircleCheck, Clock, Info, Loader2, Smartphone, TriangleAlert, X } from 'lucide-react';
import { clsx } from '../lib/format';

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'outline';
type ButtonSize = 'sm' | 'md' | 'lg' | 'icon';

const variantClass: Record<ButtonVariant, string> = {
  primary:
    'bg-zinc-100 text-zinc-900 hover:bg-white active:bg-zinc-200 disabled:bg-zinc-100/25 disabled:text-zinc-900/60',
  secondary:
    'bg-white/[0.06] text-zinc-200 hover:bg-white/[0.1] active:bg-white/[0.08] disabled:text-zinc-600 disabled:hover:bg-white/[0.06]',
  ghost: 'text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100 disabled:text-zinc-600 disabled:hover:bg-transparent',
  danger:
    'bg-rose-500/15 text-rose-300 hover:bg-rose-500/25 active:bg-rose-500/20 disabled:bg-rose-500/10 disabled:text-rose-300/50',
  outline:
    'text-zinc-300 ring-1 ring-inset ring-white/10 hover:bg-white/[0.04] hover:text-zinc-100 disabled:text-zinc-600',
};

const sizeClass: Record<ButtonSize, string> = {
  sm: 'h-7 px-2.5 text-xs rounded-md gap-1.5',
  md: 'h-9 px-3.5 text-[13px] rounded-lg gap-2',
  lg: 'h-10 px-4 text-sm rounded-lg gap-2',
  icon: 'h-8 w-8 rounded-md justify-center',
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  icon?: ReactNode;
}

export function Button({
  variant = 'secondary',
  size = 'md',
  loading = false,
  icon,
  className,
  children,
  disabled,
  ...rest
}: ButtonProps) {
  return (
    <button
      type="button"
      className={clsx(
        'inline-flex items-center justify-center font-medium transition-colors duration-150 outline-none',
        'focus-visible:ring-2 focus-visible:ring-indigo-400/60 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0e0e10]',
        'disabled:cursor-not-allowed select-none whitespace-nowrap',
        variantClass[variant],
        sizeClass[size],
        className,
      )}
      disabled={disabled || loading}
      {...rest}
    >
      {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : icon}
      {children}
    </button>
  );
}

/** Wadah polos tanpa border/bayangan. Dipertahankan untuk kompatibilitas. */
export function Card({
  children,
  className,
  ...rest
}: { children: ReactNode; className?: string } & React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={clsx('rounded-xl bg-white/[0.025]', className)} {...rest}>
      {children}
    </div>
  );
}

export function PageHeader({
  title,
  description,
  actions,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <div className={clsx('flex flex-wrap items-end justify-between gap-4', className)}>
      <div className="min-w-0">
        <h1 className="text-xl font-semibold tracking-tight text-zinc-50">{title}</h1>
        {description && <p className="mt-1 text-[13px] text-zinc-500">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-1.5">{actions}</div>}
    </div>
  );
}

export function SectionLabel({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <h3 className={clsx('text-[11px] font-medium uppercase tracking-[0.08em] text-zinc-500', className)}>
      {children}
    </h3>
  );
}

type BadgeTone = 'neutral' | 'success' | 'warning' | 'danger' | 'info' | 'accent';

const badgeTone: Record<BadgeTone, string> = {
  neutral: 'bg-white/[0.06] text-zinc-400',
  success: 'bg-emerald-400/10 text-emerald-300',
  warning: 'bg-amber-400/10 text-amber-300',
  danger: 'bg-rose-400/10 text-rose-300',
  info: 'bg-sky-400/10 text-sky-300',
  accent: 'bg-indigo-400/10 text-indigo-300',
};

export function Badge({
  tone = 'neutral',
  children,
  className,
}: {
  tone?: BadgeTone;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={clsx(
        'inline-flex items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-medium leading-4',
        badgeTone[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

const statusColor: Record<BadgeTone, string> = {
  neutral: 'text-zinc-500',
  success: 'text-emerald-400',
  warning: 'text-amber-400',
  danger: 'text-rose-400',
  info: 'text-sky-400',
  accent: 'text-indigo-400',
};

/**
 * Ikon status (pengganti titik warna):
 * - success: ikon HP bila `device`, selain itu centang
 * - warning: segitiga peringatan (caution)
 * - danger: tanda seru dalam lingkaran
 * - accent: sedang berjalan (spinner), info: info, neutral: menunggu (jam)
 */
export function StatusDot({
  tone = 'neutral',
  device = false,
  className,
}: {
  tone?: BadgeTone;
  /** Status koneksi perangkat: status "success" ditampilkan sebagai ikon HP. */
  device?: boolean;
  className?: string;
}) {
  const Icon =
    tone === 'success'
      ? device
        ? Smartphone
        : CircleCheck
      : tone === 'warning'
        ? TriangleAlert
        : tone === 'danger'
          ? CircleAlert
          : tone === 'accent'
            ? Loader2
            : tone === 'info'
              ? Info
              : Clock;
  return (
    <Icon
      aria-hidden
      strokeWidth={2}
      className={clsx('h-3.5 w-3.5 shrink-0', statusColor[tone], tone === 'accent' && 'animate-spin', className)}
    />
  );
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={clsx('animate-spin text-zinc-500', className ?? 'h-5 w-5')} />;
}

export function ProgressBar({
  value,
  indeterminate = false,
  className,
  barClassName,
}: {
  value?: number;
  indeterminate?: boolean;
  className?: string;
  barClassName?: string;
}) {
  const percent = Math.max(0, Math.min(100, (value ?? 0) * 100));
  return (
    <div
      className={clsx(
        'relative h-1 w-full overflow-hidden rounded-full bg-white/[0.07]',
        indeterminate && 'indeterminate-bar',
        className,
      )}
    >
      {!indeterminate && (
        <div
          className={clsx('h-full rounded-full transition-[width] duration-200', barClassName ?? 'bg-indigo-400')}
          style={{ width: `${percent}%` }}
        />
      )}
    </div>
  );
}

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  children,
  maxWidth = 'max-w-2xl',
  closable = true,
}: {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  subtitle?: ReactNode;
  children: ReactNode;
  maxWidth?: string;
  closable?: boolean;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && closable) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose, closable]);

  if (!open) return null;
  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 animate-fade-in"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && closable) onClose();
      }}
    >
      <div
        className={clsx(
          'flex max-h-[90vh] w-full flex-col overflow-hidden rounded-2xl bg-[#161618] ring-1 ring-white/[0.07] animate-scale-in',
          maxWidth,
        )}
        role="dialog"
        aria-modal="true"
      >
        {(title || closable) && (
          <div className="flex items-start justify-between gap-4 px-6 pb-2 pt-5">
            <div className="min-w-0">
              {title && <h2 className="truncate text-base font-semibold text-zinc-50">{title}</h2>}
              {subtitle && <p className="mt-1 text-[13px] text-zinc-500">{subtitle}</p>}
            </div>
            {closable && (
              <button
                type="button"
                onClick={onClose}
                className="-mr-2 -mt-1 rounded-md p-1.5 text-zinc-500 transition-colors hover:bg-white/[0.06] hover:text-zinc-100"
                aria-label="Tutup"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
}: {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={clsx('flex flex-col items-center justify-center px-6 py-16 text-center', className)}>
      {icon && <div className="mb-3 text-zinc-600">{icon}</div>}
      <h3 className="text-sm font-medium text-zinc-200">{title}</h3>
      {description && <p className="mt-1 max-w-sm text-[13px] leading-relaxed text-zinc-500">{description}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function Checkbox({
  checked,
  onChange,
  label,
  disabled,
  className,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: ReactNode;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <label className={clsx('inline-flex cursor-pointer items-center gap-2 text-sm', disabled && 'cursor-not-allowed opacity-50', className)}>
      <span
        className={clsx(
          'flex h-4 w-4 shrink-0 items-center justify-center rounded-[5px] border transition-colors',
          checked
            ? 'border-indigo-400 bg-indigo-400 text-zinc-950'
            : 'border-white/20 text-transparent hover:border-white/40',
        )}
      >
        <svg viewBox="0 0 16 16" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="2.6">
          <path d="M3.5 8.5l3 3 6-7" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </span>
      <input
        type="checkbox"
        className="sr-only"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      {label}
    </label>
  );
}

export interface TextInputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  hint?: string;
  error?: string;
}

export function TextInput({ label, hint, error, className, id, ...rest }: TextInputProps) {
  return (
    <label className="block">
      {label && <span className="mb-1.5 block text-xs text-zinc-400">{label}</span>}
      <input
        id={id}
        className={clsx(
          'h-10 w-full rounded-lg bg-white/[0.04] px-3 text-sm text-zinc-100 placeholder:text-zinc-600',
          'outline-none ring-1 ring-inset transition-shadow focus:ring-white/25',
          error ? 'ring-rose-400/50' : 'ring-transparent',
          className,
        )}
        {...rest}
      />
      {error ? (
        <span className="mt-1.5 block text-xs text-rose-300">{error}</span>
      ) : hint ? (
        <span className="mt-1.5 block text-xs text-zinc-500">{hint}</span>
      ) : null}
    </label>
  );
}
