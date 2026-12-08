import { cx } from './ui'

export const LOGO_SRC = `${import.meta.env.BASE_URL}brand/logo.png`

/** The FL Lights round logo badge. */
export function Logo({ className }: { className?: string }) {
  return (
    <img
      src={LOGO_SRC}
      alt="FL Lights"
      className={cx('rounded-full bg-white object-contain shadow-sm ring-1 ring-white/20', className)}
    />
  )
}
