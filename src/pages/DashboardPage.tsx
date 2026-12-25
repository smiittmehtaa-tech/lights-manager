import { ChevronRight, ClipboardList, FileSpreadsheet, IndianRupee, ReceiptIndianRupee, Search, Ship, Store, Warehouse, type LucideIcon } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ItemSearch } from '../components/ItemSearch'
import { Profit } from '../components/Profit'
import { Card, cx } from '../components/ui'
import { useAuth } from '../lib/auth'
import { formatDate, formatINR, formatNumber, formatPct, plural, profitPct, todayISO } from '../lib/format'
import { supabase } from '../lib/supabase'

function greeting() {
  const h = Number(
    new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hour12: false, timeZone: 'Asia/Kolkata' }).format(new Date()),
  )
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
}
function weekday() {
  return new Intl.DateTimeFormat('en-IN', { weekday: 'long', timeZone: 'Asia/Kolkata' }).format(new Date())
}

/** One big button that says what it does. */
function Tile({ to, icon: Icon, title, text }: { to: string; icon: LucideIcon; title: string; text: string }) {
  return (
    <Link to={to} className="flex items-center gap-4 rounded-2xl bg-zinc-900/80 p-4 ring-1 ring-white/[0.07] transition-colors hover:bg-zinc-800/80 active:scale-[0.99]">
      <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-white/[0.06] text-zinc-200"><Icon className="h-6 w-6" /></span>
      <span className="min-w-0 flex-1">
        <span className="block text-lg font-semibold">{title}</span>
        <span className="block text-sm text-zinc-400">{text}</span>
      </span>
      <ChevronRight className="h-5 w-5 shrink-0 text-zinc-600" />
    </Link>
  )
}

interface Totals { lines: number; pieces: number; net_amount: number; cost: number | null; profit: number | null; missing_lines: number; real_cost?: number; real_profit?: number; margin_lines?: number }

function ProfitCard({ title, t, to }: { title: string; t: Totals | null; to: string }) {
  const pct = t ? profitPct(t.profit, t.cost) : null
  const loss = !!t && Number(t.profit) < 0
  return (
    <Link to={to} className="block rounded-3xl bg-zinc-900/80 p-5 ring-1 ring-white/[0.07] hover:bg-zinc-800/80">
      <p className="flex items-center justify-between font-medium text-zinc-300">{title} <ChevronRight className="h-5 w-5 text-zinc-600" /></p>
      <p className={cx('tabular mt-2 flex flex-wrap items-baseline gap-x-3 font-bold tracking-tight', loss ? 'text-brand-400' : 'text-emerald-300')}>
        <span className="text-4xl">{t ? formatINR(t.profit, true) : '…'}</span>
        {pct !== null && <span className="text-2xl">{formatPct(pct)}</span>}
      </p>
      <p className="tabular mt-1 text-sm text-zinc-400">
        {t && t.lines > 0 ? `Sold ${formatINR(t.net_amount, true)} · ${formatNumber(t.pieces)} pieces` : t ? 'No sales yet' : ''}
      </p>
      {t && Number(t.margin_lines) > 0 && <p className="mt-1 text-sm text-zinc-300">Real profit (on landing) <Profit profit={t.real_profit!} cost={t.real_cost!} /></p>}
      {t && t.missing_lines > 0 && <p className="mt-1 text-sm text-amber-300">{t.missing_lines} sold without a cost price, not counted</p>}
    </Link>
  )
}

/** A shop login's own sales; profit only when the owner allowed it. */
function MySales({ title, t }: { title: string; t: Totals | null }) {
  return (
    <Link to="/sales" className="block rounded-3xl bg-zinc-900/80 p-5 ring-1 ring-white/[0.07] hover:bg-zinc-800/80">
      <p className="font-medium text-zinc-300">{title}</p>
      <p className="tabular mt-2 text-4xl font-bold tracking-tight">{t ? formatINR(t.net_amount, true) : '…'}</p>
      {t && <p className="tabular mt-1 text-sm text-zinc-400">{plural(t.pieces, 'piece')}{t.profit !== null && <> · profit <Profit profit={t.profit} cost={t.cost} /></>}</p>}
    </Link>
  )
}

interface PlaceTotal {
  location_id: string
  location_name: string
  kind: string
  products: number
  pieces: number
}

export default function DashboardPage() {
  const { profile, perms } = useAuth()
  const navigate = useNavigate()
  const [q, setQ] = useState('')
  const [places, setPlaces] = useState<PlaceTotal[] | null>(null)
  const [incoming, setIncoming] = useState(0)
  const [unpriced, setUnpriced] = useState(0)
  const [today, setToday] = useState<Totals | null>(null)
  const [month, setMonth] = useState<Totals | null>(null)

  useEffect(() => {
    if (!supabase || !perms.stock) return
    supabase.rpc('stock_summary').then(({ data }) => setPlaces((data as PlaceTotal[]) ?? []))
    if (perms.manage) {
      supabase
        .from('import_batches')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'incoming')
        .then(({ count }) => setIncoming(count ?? 0))
      supabase
        .from('purchase_lots')
        .select('id', { count: 'exact', head: true })
        .is('archived_at', null)
        .or('landing_cost_per_piece.is.null,wholesale_price_per_piece.is.null')
        .then(({ count }) => setUnpriced(count ?? 0))
    }
  }, [perms.stock, perms.manage])
  useEffect(() => {
    if (!supabase || (!perms.profit && !perms.sell)) return
    const d = todayISO()
    const get = (from: string) => supabase!.rpc(perms.profit ? 'report_totals' : 'my_totals', { p_from: from, p_to: d }).then(({ data }) => (data as Totals[] | null)?.[0] ?? null)
    get(d).then(setToday)
    get(`${d.slice(0, 8)}01`).then(setMonth)
  }, [perms.profit, perms.sell])

  if (!profile) return null
  const firstName = (profile.full_name || profile.login || '').split(' ')[0]

  function search(e: FormEvent) {
    e.preventDefault()
    go(q)
  }
  function go(model: string) {
    if (model.trim()) navigate(`/price?q=${encodeURIComponent(model.trim())}`)
  }

  return (
    <div className="animate-fade-up">
      <p className="text-sm font-medium text-brand-400">
        {weekday()}, {formatDate(todayISO())}
      </p>
      <h1 className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">
        {greeting()}, {firstName} 👋
      </h1>

      {/* Big search: type a model number */}
      <form onSubmit={search} className="mt-6">
        <ItemSearch
          value={q}
          onChange={setQ}
          onPick={(s) => go(s.model_no)}
          onEnter={() => go(q)}
          placeholder="Model number"
          right={<button type="submit" className="absolute right-2 top-2 bottom-2 rounded-xl bg-brand-500 px-5 font-semibold text-white hover:bg-brand-600">Search</button>}
        />
      </form>

      <div className="mt-3 grid grid-cols-2 gap-3">
        {perms.sell && <Link to="/sales" className="flex h-16 items-center justify-center gap-3 rounded-2xl bg-brand-500 text-xl font-semibold text-white hover:bg-brand-600 active:scale-[0.99]">
          <ReceiptIndianRupee className="h-6 w-6" /> Sell
        </Link>}
        <Link to={perms.stock ? '/stock' : '/price'} className="flex h-16 items-center justify-center gap-3 rounded-2xl bg-white/[0.08] text-xl font-semibold ring-1 ring-white/10 hover:bg-white/[0.12] active:scale-[0.99]">
          {perms.stock ? <><Warehouse className="h-6 w-6" /> Stock</> : <><Search className="h-6 w-6" /> Price</>}
        </Link>
      </div>

      {perms.profit && (
        <div className="mt-6 grid gap-3 sm:grid-cols-2">
          <ProfitCard title="Today’s profit" t={today} to="/reports" />
          <ProfitCard title="This month’s profit" t={month} to="/reports?period=month" />
        </div>
      )}
      {!perms.profit && perms.sell && (
        <div className="mt-6 grid gap-3 sm:grid-cols-2">
          <MySales title="My sales today" t={today} />
          <MySales title="My sales this month" t={month} />
        </div>
      )}

      {(unpriced > 0 || incoming > 0) && (
        <div className="mt-6 space-y-2">
          <h2 className="font-semibold">To do</h2>
          {unpriced > 0 && <Tile to="/shipments" icon={IndianRupee} title={`${formatNumber(unpriced)} item${unpriced === 1 ? '' : 's'} without a price`} text="Open the upload and fill landing and wholesale" />}
          {incoming > 0 && <Tile to="/shipments?show=incoming" icon={Ship} title={`${formatNumber(incoming)} shipment${incoming === 1 ? '' : 's'} on the way`} text="Tap “Mark arrived” when the goods reach" />}
        </div>
      )}

      {perms.manage && (
        <div className="mt-6">
          <h2 className="mb-2 font-semibold">New goods</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <Tile to="/import" icon={FileSpreadsheet} title="Upload Excel" text="New goods or a stock list" />
            <Tile to="/count" icon={ClipboardList} title="Count stock" text="Type what is in the shop now" />
          </div>
        </div>
      )}

      {perms.stock && places && places.length > 0 && (
        <Card className="mt-6">
          <div className="flex items-center justify-between border-b border-white/[0.06] px-5 py-4">
            <h2 className="font-semibold">Pieces in each place</h2>
            <Link to="/stock" className="text-sm text-brand-400 hover:text-brand-300">
              Open stock →
            </Link>
          </div>
          <ul className="grid divide-y divide-white/[0.06] sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-5">
            {places.map((p) => (
              <li key={p.location_id}>
                <Link to={`/stock?place=${p.location_id}`} className="flex items-center gap-3 px-5 py-4 hover:bg-white/[0.03]">
                  <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/[0.06] text-zinc-300">
                    {p.kind === 'godown' ? <Warehouse className="h-5 w-5" /> : <Store className="h-5 w-5" />}
                  </span>
                  <span>
                    <span className="block font-medium">{p.location_name}</span>
                    <span className="tabular block text-2xl font-bold">{formatNumber(p.pieces)}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  )
}
