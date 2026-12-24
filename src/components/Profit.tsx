import { formatINR, formatPct, profitPct } from '../lib/format'
import { cx } from './ui'

/** Profit in rupees and percent together: "+₹14,025 · 40%". Red when it is a loss.
 *  stack: percent on its own line, for narrow columns. */
export function Profit({ profit, cost, className, stack }: { profit: number | null; cost: number | null; className?: string; stack?: boolean }) {
  if (profit === null) return <span className={cx('text-amber-300', className)}>Cost missing</span>
  const p = Number(profit)
  const pct = profitPct(p, cost)
  return (
    <span className={cx('tabular whitespace-nowrap font-semibold', p < 0 ? 'text-brand-400' : 'text-emerald-300', className)}>
      {p > 0 ? '+' : ''}{formatINR(p, true)}{pct !== null && (stack ? <span className="block">{formatPct(pct)}</span> : ` · ${formatPct(pct)}`)}
    </span>
  )
}
