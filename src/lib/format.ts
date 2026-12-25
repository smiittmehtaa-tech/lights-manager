// Indian formats used everywhere in the app.
// Money: ₹1,00,000.00   Dates: DD-MM-YYYY   Timezone: Asia/Kolkata

export const TIME_ZONE = 'Asia/Kolkata'

const inr = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})
const inrWhole = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0,
})
const num = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 })

/** ₹1,00,000.00 (or ₹1,00,000 with whole=true). Empty values show "—". */
export function formatINR(value: number | string | null | undefined, whole = false): string {
  if (value === null || value === undefined || value === '') return '—'
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n)) return '—'
  return (whole ? inrWhole : inr).format(n)
}

/** 1,00,000 — plain number with Indian grouping. */
export function formatNumber(value: number | string | null | undefined): string {
  if (value === null || value === undefined || value === '') return '—'
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(n) ? num.format(n) : '—'
}

/** Parts of a moment in India time. */
function istParts(d: Date) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(d)
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? ''
  return { y: get('year'), m: get('month'), d: get('day'), hh: get('hour'), mm: get('minute') }
}

/** Today's date in India as "YYYY-MM-DD" (the format the database uses). */
export function todayISO(now: Date = new Date()): string {
  const p = istParts(now)
  return `${p.y}-${p.m}-${p.d}`
}

/**
 * Shows a date as DD-MM-YYYY.
 * Accepts "YYYY-MM-DD" (database date) or a full timestamp / Date.
 */
export function formatDate(value: string | Date | null | undefined): string {
  if (!value) return '—'
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [y, m, d] = value.split('-')
    return `${d}-${m}-${y}`
  }
  const date = typeof value === 'string' ? new Date(value) : value
  if (Number.isNaN(date.getTime())) return '—'
  const p = istParts(date)
  return `${p.d}-${p.m}-${p.y}`
}

/** DD-MM-YYYY HH:MM in India time, for "entered at" columns. */
export function formatDateTime(value: string | Date | null | undefined): string {
  if (!value) return '—'
  const date = typeof value === 'string' ? new Date(value) : value
  if (Number.isNaN(date.getTime())) return '—'
  const p = istParts(date)
  return `${p.d}-${p.m}-${p.y} ${p.hh}:${p.mm}`
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "2026-12-01" → "Dec 2026" (used in lot labels). */
export function formatMonthYear(isoDate: string | null | undefined): string {
  if (!isoDate || !/^\d{4}-\d{2}/.test(isoDate)) return '—'
  const [y, m] = isoDate.split('-')
  return `${MONTHS[Number(m) - 1]} ${y}`
}

/** Profit as % of cost ("bought at 100, sold at 140" = 40%). null when it can't be worked out. */
export function profitPct(profit: number | null | undefined, cost: number | null | undefined): number | null {
  if (profit === null || profit === undefined || cost === null || cost === undefined) return null
  const c = Number(cost)
  return c === 0 ? null : (Number(profit) / Math.abs(c)) * 100
}

/** 39.96 → "40%", 19.79 → "19.8%" */
export function formatPct(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  return `${num.format(Math.round(value * 10) / 10)}%`
}

/** Move an ISO date by days. */
export function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/** "1 item", "2 items", "1,234 pieces" */
export function plural(n: number | string | null | undefined, word: string): string {
  return `${formatNumber(n)} ${word}${Number(n) === 1 ? '' : 's'}`
}
