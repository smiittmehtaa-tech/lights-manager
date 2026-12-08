import { Pencil, Search, Ship, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ProductPhoto } from '../components/ProductPhoto'
import { Badge, Card, EmptyState, Spinner, cx } from '../components/ui'
import { useAuth } from '../lib/auth'
import { formatDate, formatINR, formatNumber } from '../lib/format'
import { supabase } from '../lib/supabase'

interface PriceRow {
  lot_id: string
  product_id: string
  model_no: string
  product_name: string | null
  category: string | null
  photo_path: string | null
  photo_url: string | null
  lot_no: number
  lot_label: string
  batch_date: string
  batch_status: 'incoming' | 'received'
  pcs_per_set: number
  rmb_per_piece: number | null
  landing: number | null
  wholesale: number | null
  stock_total: number | null
  incoming: number | null
  stock: { location_id: string; name: string; kind: string; qty: number }[] | null
  prices: { location_id: string; name: string; quote: number; final: number }[] | null
}

function PriceBox({ label, value, tone }: { label: string; value: number | null; tone: 'landing' | 'wholesale' }) {
  return (
    <div
      className={cx(
        'rounded-2xl px-4 py-3 ring-1',
        tone === 'landing' ? 'bg-brand-500/10 ring-brand-500/25' : 'bg-white/[0.05] ring-white/10',
      )}
    >
      <p className={cx('text-xs font-medium uppercase tracking-wide', tone === 'landing' ? 'text-brand-300' : 'text-zinc-400')}>
        {label}
      </p>
      <p className="tabular mt-0.5 text-2xl font-semibold text-white sm:text-3xl">
        {value == null ? <span className="text-base font-normal text-zinc-500">not set</span> : formatINR(value, true)}
      </p>
    </div>
  )
}

function LotCard({ lot }: { lot: PriceRow }) {
  const { perms } = useAuth()
  const showLanding = perms.landing
  const showWholesale = perms.wholesale
  return (
    <div className="rounded-2xl bg-black/20 p-4 ring-1 ring-white/[0.06]">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-medium text-zinc-200">{lot.lot_label}</span>
        {lot.batch_status === 'incoming' && (
          <Badge tone="amber">
            <Ship className="h-3 w-3" /> On the way
          </Badge>
        )}
        {lot.pcs_per_set > 1 && <Badge>Set of {lot.pcs_per_set}</Badge>}
        <span className="text-zinc-500">· {formatDate(lot.batch_date)}</span>
      </div>

      {(showLanding || showWholesale) && (
        <div className={cx('mt-3 grid gap-3', showLanding && showWholesale ? 'grid-cols-2' : 'grid-cols-1')}>
          {showLanding && <PriceBox label="Landing price" value={lot.landing} tone="landing" />}
          {showWholesale && <PriceBox label="Wholesale price" value={lot.wholesale} tone="wholesale" />}
        </div>
      )}
      {perms.rmb && lot.rmb_per_piece != null && (
        <p className="mt-2 text-sm text-zinc-400">RMB ¥{formatNumber(lot.rmb_per_piece)} per piece</p>
      )}
      {lot.pcs_per_set > 1 && (showLanding || showWholesale) && (
        <p className="mt-2 text-xs text-zinc-500">Prices are per piece. Full set = {lot.pcs_per_set} pieces.</p>
      )}

      {lot.prices && lot.prices.length > 0 && (
        <div className="mt-4">
          <p className="mb-2 text-xs font-medium uppercase tracking-wide text-zinc-500">Selling price per shop</p>
          <div className="overflow-hidden rounded-xl ring-1 ring-white/[0.06]">
            <table className="w-full text-sm">
              <thead className="bg-white/[0.03] text-xs text-zinc-400">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">Shop</th>
                  <th className="px-3 py-2 text-right font-medium">Quote</th>
                  <th className="px-3 py-2 text-right font-medium">Final</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {lot.prices.map((p) => (
                  <tr key={p.location_id}>
                    <td className="px-3 py-2 text-zinc-300">{p.name}</td>
                    <td className="tabular px-3 py-2 text-right font-medium text-white">{formatINR(p.quote, true)}</td>
                    <td className="tabular px-3 py-2 text-right font-semibold text-emerald-300">{formatINR(p.final, true)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {perms.stock && (
        <div className="mt-4">
          <p className="mb-2 text-xs font-medium uppercase tracking-wide text-zinc-500">
            Stock: <span className="text-zinc-200">{formatNumber(lot.stock_total ?? 0)} pcs</span>
            {lot.incoming ? <span className="text-amber-300"> · {formatNumber(lot.incoming)} on the way</span> : null}
          </p>
          <div className="flex flex-wrap gap-2">
            {(lot.stock ?? []).length === 0 && <span className="text-sm text-zinc-500">No stock anywhere</span>}
            {(lot.stock ?? []).map((s) => (
              <span
                key={s.location_id}
                className={cx(
                  'tabular rounded-xl px-3 py-1.5 text-sm ring-1',
                  s.qty < 0 ? 'bg-brand-500/10 text-brand-300 ring-brand-500/30' : 'bg-white/[0.05] text-zinc-200 ring-white/10',
                )}
              >
                {s.name}: <b>{formatNumber(s.qty)}</b>
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

export default function PricePage() {
  const { perms } = useAuth()
  const [params, setParams] = useSearchParams()
  const [q, setQ] = useState(params.get('q') ?? '')
  const [rows, setRows] = useState<PriceRow[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  // Search as you type (short pause so we don't search on every key).
  useEffect(() => {
    const term = q.trim()
    setParams(term ? { q: term } : {}, { replace: true })
    if (!term || !supabase) {
      setRows(null)
      return
    }
    setLoading(true)
    const t = setTimeout(async () => {
      const { data, error } = await supabase!.rpc('price_check', { p_query: term })
      setLoading(false)
      if (error) setError(error.message)
      else {
        setError(null)
        setRows((data as PriceRow[]) ?? [])
      }
    }, 300)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q])

  const products = useMemo(() => {
    const map = new Map<string, { head: PriceRow; lots: PriceRow[] }>()
    for (const r of rows ?? []) {
      if (!map.has(r.product_id)) map.set(r.product_id, { head: r, lots: [] })
      map.get(r.product_id)!.lots.push(r)
    }
    // newest lot first — that is usually the price wanted today
    for (const p of map.values()) p.lots.sort((a, b) => b.lot_no - a.lot_no)
    return [...map.values()]
  }, [rows])

  return (
    <div className="animate-fade-up">
      <h1 className="mb-4 hidden text-2xl font-semibold tracking-tight lg:block">Check price</h1>
      <div className="sticky top-[57px] z-10 -mx-4 bg-[#0b0b0d]/95 px-4 pb-3 pt-1 backdrop-blur lg:static lg:mx-0 lg:bg-transparent lg:px-0">
        <div className="relative">
          <Search className="pointer-events-none absolute left-5 top-1/2 h-6 w-6 -translate-y-1/2 text-zinc-500" />
          <input
            ref={inputRef}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Type model number or name…"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            className="h-16 w-full rounded-2xl border-0 bg-zinc-900 pl-14 pr-14 text-xl text-white ring-1 ring-white/10 outline-none placeholder:text-base placeholder:text-zinc-500 focus:ring-2 focus:ring-brand-500"
          />
          {q && (
            <button
              onClick={() => {
                setQ('')
                inputRef.current?.focus()
              }}
              className="absolute right-3 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-xl text-zinc-400 hover:bg-white/10"
              aria-label="Clear"
            >
              <X className="h-5 w-5" />
            </button>
          )}
        </div>
      </div>

      <div className="mt-3 space-y-4">
        {error && <p className="text-sm text-brand-300">{error}</p>}
        {loading && !rows && (
          <div className="flex justify-center py-10">
            <Spinner />
          </div>
        )}
        {!q.trim() && (
          <EmptyState icon={<Search className="h-6 w-6" />} title="Type a model number">
            For example <b className="text-zinc-300">TD-101</b>. Spaces and dashes don’t matter.
          </EmptyState>
        )}
        {rows && rows.length === 0 && q.trim() && !loading && (
          <EmptyState icon={<Search className="h-6 w-6" />} title={`Nothing found for “${q.trim()}”`}>
            Check the model number, or import the Excel or count the stock first.
          </EmptyState>
        )}
        {products.map(({ head, lots }) => (
          <Card key={head.product_id} className="p-4 sm:p-5">
            <div className="flex gap-4">
              <ProductPhoto path={head.photo_path} link={head.photo_url} className="h-20 w-20 sm:h-24 sm:w-24" />
              <div className="min-w-0 flex-1">
                <p className="text-2xl font-bold tracking-tight text-white">{head.model_no}</p>
                {head.product_name && <p className="text-zinc-300">{head.product_name}</p>}
                {head.category && <p className="text-sm text-zinc-500">{head.category}</p>}
              </div>
              {perms.manage && (
                <Link
                  to={`/products/${head.product_id}`}
                  className="flex h-10 items-center gap-1.5 self-start rounded-xl px-3 text-sm text-zinc-400 ring-1 ring-white/10 hover:bg-white/5 hover:text-white"
                >
                  <Pencil className="h-4 w-4" /> Edit
                </Link>
              )}
            </div>
            <div className="mt-4 space-y-3">
              {lots.map((l) => (
                <LotCard key={l.lot_id} lot={l} />
              ))}
            </div>
          </Card>
        ))}
      </div>
    </div>
  )
}
