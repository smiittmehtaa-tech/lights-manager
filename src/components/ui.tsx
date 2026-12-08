// Small set of reusable, branded building blocks used on every screen.
import { Loader2, X } from 'lucide-react'
import { createPortal } from 'react-dom'
import {
  useEffect,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
} from 'react'

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(' ')
}

// ---------------------------------------------------------------- Button
type Variant = 'primary' | 'dark' | 'secondary' | 'ghost' | 'danger'
const variants: Record<Variant, string> = {
  primary:
    'bg-brand-500 text-white shadow-sm shadow-brand-500/20 hover:bg-brand-600 active:bg-brand-700 focus-visible:ring-brand-500/40',
  dark: 'bg-white text-zinc-900 hover:bg-zinc-200 active:bg-zinc-300 focus-visible:ring-zinc-500/40',
  secondary:
    'bg-white/[0.06] text-zinc-100 ring-1 ring-inset ring-white/10 hover:bg-white/10 active:bg-white/15 focus-visible:ring-zinc-400/40',
  ghost: 'text-zinc-300 hover:bg-white/10 hover:text-white focus-visible:ring-zinc-400/40',
  danger: 'bg-transparent text-brand-400 ring-1 ring-inset ring-brand-500/30 hover:bg-brand-500/15 focus-visible:ring-brand-500/30',
}

export function Button({
  variant = 'primary',
  size = 'md',
  loading,
  icon,
  className,
  children,
  disabled,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variant
  size?: 'sm' | 'md' | 'lg'
  loading?: boolean
  icon?: ReactNode
}) {
  const sizes = { sm: 'h-8 px-3 text-sm gap-1.5', md: 'h-10 px-4 text-sm gap-2', lg: 'h-12 px-5 text-base gap-2' }
  return (
    <button
      {...rest}
      disabled={disabled || loading}
      className={cx(
        'inline-flex items-center justify-center rounded-xl font-medium transition-colors outline-none focus-visible:ring-4 disabled:opacity-50 disabled:pointer-events-none whitespace-nowrap',
        sizes[size],
        variants[variant],
        className,
      )}
    >
      {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : icon}
      {children}
    </button>
  )
}

export function IconButton({
  label,
  className,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      {...rest}
      aria-label={label}
      title={label}
      className={cx(
        'inline-flex h-9 w-9 items-center justify-center rounded-xl text-zinc-400 hover:bg-white/10 hover:text-white transition-colors outline-none focus-visible:ring-4 focus-visible:ring-zinc-400/30',
        className,
      )}
    >
      {children}
    </button>
  )
}

// ---------------------------------------------------------------- Form fields
export function Field({
  label,
  hint,
  error,
  children,
  className,
}: {
  label: string
  hint?: ReactNode
  error?: string | null
  children: ReactNode
  className?: string
}) {
  return (
    <label className={cx('block', className)}>
      <span className="mb-1.5 block text-sm font-medium text-zinc-200">{label}</span>
      {children}
      {error ? (
        <span className="mt-1.5 block text-xs text-brand-400">{error}</span>
      ) : hint ? (
        <span className="mt-1.5 block text-xs text-zinc-400">{hint}</span>
      ) : null}
    </label>
  )
}

const inputBase =
  'block w-full rounded-xl border-0 bg-black/30 px-3.5 py-2.5 text-zinc-50 ring-1 ring-inset ring-white/10 placeholder:text-zinc-500 transition-shadow outline-none focus:ring-2 focus:ring-brand-500 disabled:bg-white/5 disabled:text-zinc-400'

export function Input({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...rest} className={cx(inputBase, className)} />
}

export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select {...rest} className={cx(inputBase, 'pr-9 appearance-none bg-no-repeat', className)} style={{
      backgroundImage:
        "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 20 20' fill='%2371717a'%3E%3Cpath d='M5.23 7.21a.75.75 0 011.06.02L10 11.06l3.71-3.83a.75.75 0 111.08 1.04l-4.25 4.39a.75.75 0 01-1.08 0L5.21 8.27a.75.75 0 01.02-1.06z'/%3E%3C/svg%3E\")",
      backgroundPosition: 'right 0.6rem center',
      backgroundSize: '1.25rem',
    }}>
      {children}
    </select>
  )
}

export function Toggle({
  checked,
  onChange,
  label,
  description,
}: {
  checked: boolean
  onChange: (v: boolean) => void
  label: string
  description?: string
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="flex w-full items-start justify-between gap-4 text-left"
    >
      <span>
        <span className="block text-sm font-medium text-zinc-100">{label}</span>
        {description && <span className="mt-0.5 block text-xs text-zinc-400">{description}</span>}
      </span>
      <span
        className={cx(
          'relative mt-0.5 inline-flex h-6 w-11 shrink-0 rounded-full transition-colors',
          checked ? 'bg-brand-500' : 'bg-zinc-700',
        )}
      >
        <span
          className={cx(
            'absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform',
            checked ? 'translate-x-5.5' : 'translate-x-0.5',
          )}
        />
      </span>
    </button>
  )
}

/** Two or three options side by side (e.g. Admin / Staff). */
export function Segmented<T extends string>({
  value,
  onChange,
  options,
}: {
  value: T
  onChange: (v: T) => void
  options: { value: T; label: string }[]
}) {
  return (
    <div className="inline-flex w-full rounded-xl bg-white/[0.07] p-1">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => onChange(o.value)}
          className={cx(
            'flex-1 rounded-lg px-3 py-2 text-sm font-medium transition-all',
            value === o.value ? 'bg-zinc-700 text-white shadow-sm' : 'text-zinc-400 hover:text-white',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

// ---------------------------------------------------------------- Layout pieces
export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div className={cx('rounded-2xl bg-zinc-900/80 ring-1 ring-white/[0.07]', className)}>
      {children}
    </div>
  )
}

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string
  subtitle?: ReactNode
  actions?: ReactNode
}) {
  return (
    <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-50">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-zinc-400">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  )
}

export function Badge({
  tone = 'zinc',
  children,
  className,
}: {
  tone?: 'zinc' | 'brand' | 'green' | 'amber' | 'dark'
  children: ReactNode
  className?: string
}) {
  const tones = {
    zinc: 'bg-white/[0.07] text-zinc-200 ring-white/10',
    brand: 'bg-brand-500/15 text-brand-300 ring-brand-500/30',
    green: 'bg-emerald-500/10 text-emerald-300 ring-emerald-500/30',
    amber: 'bg-amber-500/10 text-amber-200 ring-amber-500/30',
    dark: 'bg-white/90 text-zinc-900 ring-white/90',
  }
  return (
    <span
      className={cx(
        'inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset',
        tones[tone],
        className,
      )}
    >
      {children}
    </span>
  )
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cx('h-5 w-5 animate-spin text-zinc-500', className)} />
}

export function EmptyState({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-6 py-14 text-center">
      <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-white/[0.07] text-zinc-400">
        {icon}
      </div>
      <p className="font-medium text-zinc-50">{title}</p>
      {children && <div className="mt-1 max-w-sm text-sm text-zinc-400">{children}</div>}
    </div>
  )
}

export function Alert({ tone = 'brand', children }: { tone?: 'brand' | 'amber' | 'green'; children: ReactNode }) {
  const tones = {
    brand: 'bg-brand-500/15 text-brand-200 ring-brand-500/30',
    amber: 'bg-amber-500/10 text-amber-100 ring-amber-500/30',
    green: 'bg-emerald-500/10 text-emerald-200 ring-emerald-500/30',
  }
  return <div className={cx('rounded-xl px-4 py-3 text-sm ring-1 ring-inset', tones[tone])}>{children}</div>
}

// ---------------------------------------------------------------- Modal
export function Modal({
  open,
  onClose,
  title,
  children,
  footer,
  size = 'md',
}: {
  open: boolean
  onClose: () => void
  title: string
  children: ReactNode
  footer?: ReactNode
  size?: 'sm' | 'md' | 'lg'
}) {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = prev
    }
  }, [open, onClose])

  if (!open) return null
  const widths = { sm: 'sm:max-w-sm', md: 'sm:max-w-lg', lg: 'sm:max-w-2xl' }
  // Rendered at the top of the page so it always covers everything.
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4">
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={cx(
          'animate-fade-up relative flex max-h-[92dvh] w-full flex-col rounded-t-3xl bg-zinc-900 ring-1 ring-white/10 shadow-2xl sm:rounded-2xl',
          widths[size],
        )}
      >
        <div className="flex items-center justify-between border-b border-white/[0.06] px-5 py-4">
          <h2 className="text-base font-semibold text-zinc-50">{title}</h2>
          <IconButton label="Close" onClick={onClose}>
            <X className="h-5 w-5" />
          </IconButton>
        </div>
        <div className="overflow-y-auto px-5 py-5">{children}</div>
        {footer && (
          <div className="safe-bottom flex flex-col-reverse gap-2 border-t border-white/[0.06] px-5 py-4 sm:flex-row sm:justify-end">
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body,
  )
}
