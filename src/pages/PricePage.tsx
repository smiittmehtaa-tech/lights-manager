import { Boxes, Pencil, ReceiptIndianRupee, Search, Ship, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { EditStockModal } from '../components/EditStockModal'
import { ProductPhoto } from '../components/ProductPhoto'
import { Profit } from '../components/Profit'
import { Badge, Button, Card, EmptyState, Spinner, cx } from '../components/ui'
import { useAuth } from '../lib/auth'
import { fetchLocations, type Location } from '../lib/data'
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

const plain = (s: string) => s.replace(/^.*?\(/, '').replace(/\)$/, '')

function PriceBox({ label, value, tone, children }: { label: string; value: number | null; tone: 'red' | 'plain'; children?: ReactNode }) {
  return (
    <div className={cx('min-w-0 rounded-2xl px-4 py-3 ring-1', tone === 'red' ? 'bg-brand-500/10 ring-brand-500/25' : 'bg-white/[0.05] ring-white/10')}>
      <p className={cx('text-sm font-medium', tone === 'red' ? 'text-brand-300' : 'text-zinc-400')}>{label}</p>
      <p className="tabular mt-0.5 text-2xl font-bold text-white sm:text-3xl">
        {value == null ? <span className="text-base font-normal text-zinc-500">not set</span> : formatINR(value, true)}
      </p>
      {children && <p className="mt-1 text-sm">{children}</p>}
    </div>
  )
}

/** Prices of one purchase, with profit in ₹ and % next to every selling price. */
function LotPrices({ lot, locations, title }: { lot: PriceRow; locations: Location[]; title: string }) {
  const { perms } = useAuth()
  const prices = lot.prices ?? []
  // cost used by a shop: landing or wholesale, as set in Settings
  const costAt = (id: string) => (locations.find((l) => l.id === id)?.profit_basis === 'wholesale' ? lot.wholesale : lot.landing)
  const gain = (price: number, id: string) => {
    const cost = costAt(id)
    return perms.profit && cost != null ? <Profit profit={price - Number(cost)} cost={Number(cost)} /> : null
  }
  const same = prices.length > 0 && prices.every((p) => p.quote === prices[0].quote && p.final === prices[0].final && costAt(p.location_id) === costAt(prices[0].location_id))
  return (
    <div className="space-y-3">
      <p className="flex flex-wrap items-center gap-2 text-sm text-zinc-400">
        {title}
        {lot.batch_status === 'incoming' && <Badge tone="amber"><Ship className="h-3 w-3" /> On the way</Badge>}
      </p>
      {(perms.landing || perms.wholesale) && (
        <div className={cx('grid gap-3', perms.landing && perms.wholesale && 'grid-cols-2')}>
          {perms.landing && (
            <PriceBox label="Landing" value={lot.landing} tone="red">
              {perms.rmb && lot.rmb_per_piece != null && <span className="text-zinc-400">RMB ¥{formatNumber(lot.rmb_per_piece)}</span>}
            </PriceBox>
          )}
          {perms.wholesale && (
            <PriceBox label="Wholesale" value={lot.wholesale} tone="plain">
              {perms.profit && lot.landing != null && lot.wholesale != null && <Profit profit={lot.wholesale - lot.landing} cost={lot.landing} />}
            </PriceBox>
          )}
        </div>
      )}
      {same ? (
        <div className="grid grid-cols-2 gap-3">
          <PriceBox label="Quote price" value={prices[0].quote} tone="plain">{gain(prices[0].quote, prices[0].location_id)}</PriceBox>
          <PriceBox label="Final price" value={prices[0].final} tone="plain">{gain(prices[0].final, prices[0].location_id)}</PriceBox>
        </div>
      ) : prices.length > 0 && (
        <ul className="divide-y divide-white/[0.06] rounded-2xl ring-1 ring-white/[0.08]">
          {prices.map((p) => (
            <li key={p.location_id} className="px-4 py-3">
              <p className="mb-1 font-medium">{p.name}</p>
              <div className="grid grid-cols-2 gap-3">
                {([['Quote', p.quote], ['Final', p.final]] as const).map(([label, v]) => (
                  <div key={label}>
                    <p className="tabular"><span className="text-sm text-zinc-400">{label} </span><b className="text-lg">{formatINR(v, true)}</b></p>
                    <p className="text-sm">{gain(v, p.location_id)}</p>
                  </div>
                ))}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function ItemCard({ head, lots, locations, onEdit }: { head: PriceRow; lots: PriceRow[]; locations: Location[]; onEdit: () => void }) {
  const { perms } = useAuth()
  const [older, setOlder] = useState(false)
  const total = lots.reduce((s, l) => s + (l.stock_total ?? 0), 0)
  const coming = lots.reduce((s, l) => s + (l.incoming ?? 0), 0)
  const places = new Map<string, { name: string; qty: number }>()
  for (const s of lots.flatMap((l) => l.stock ?? [])) {
    places.set(s.location_id, { name: s.name, qty: (places.get(s.location_id)?.qty ?? 0) + s.qty })
  }
  const label = (l: PriceRow) => `${plain(l.lot_label)} · ${formatDate(l.batch_date)}`
  return (
    <Card className="p-4 sm:p-6">
      <div className="flex gap-4">
        {(head.photo_path || head.photo_url) && <ProductPhoto path={head.photo_path} link={head.photo_url} className="h-20 w-20 sm:h-24 sm:w-24" />}
        <div className="min-w-0 flex-1">
          <p className="text-2xl font-bold tracking-tight break-words text-white">{head.model_no}</p>
          {(head.product_name || head.category) && <p className="text-zinc-400">{[head.product_name, head.category].filter(Boolean).join(' · ')}</p>}
        </div>
      </div>

      {perms.stock && (
        <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-3 rounded-2xl bg-white/[0.04] p-4 ring-1 ring-white/[0.08]">
          <div>
            <p className="text-sm font-medium text-zinc-400">In stock</p>
            <p className={cx('tabular text-6xl leading-none font-extrabold tracking-tight', total > 0 ? 'text-emerald-300' : 'text-brand-400')}>{formatNumber(total)}</p>
            {coming > 0 && <p className="mt-1.5 text-sm font-medium text-amber-300">+ {formatNumber(coming)} on the way</p>}
          </div>
          <ul className="min-w-40 flex-1 space-y-1">
            {[...places.values()].filter((p) => p.qty !== 0).map((p) => (
              <li key={p.name} className="flex items-baseline justify-between gap-3 text-lg">
                <span className="text-zinc-300">{p.name}</span>
                <b className={cx('tabular text-2xl', p.qty < 0 && 'text-brand-400')}>{formatNumber(p.qty)}</b>
              </li>
            ))}
            {total === 0 && places.size === 0 && <li className="text-zinc-400">Not in any shop or godown</li>}
          </ul>
        </div>
      )}

      <div className="mt-3 flex flex-wrap gap-2">
        <Link to={`/sales?q=${encodeURIComponent(head.model_no)}`} className="flex h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-brand-500 px-4 font-medium whitespace-nowrap text-white hover:bg-brand-600">
          <ReceiptIndianRupee className="h-5 w-5" /> Sell
        </Link>
        {perms.manage && (
          <>
            <Button variant="secondary" size="lg" className="flex-1" icon={<Boxes className="h-5 w-5" />} onClick={onEdit}>Edit stock</Button>
            <Link to={`/products/${head.product_id}`} className="flex h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-white/[0.06] px-4 font-medium whitespace-nowrap ring-1 ring-white/10 ring-inset hover:bg-white/10">
              <Pencil className="h-5 w-5" /> Edit item
            </Link>
          </>
        )}
      </div>

      <div className="mt-5 space-y-6">
        <LotPrices lot={lots[0]} locations={locations} title={lots.length > 1 ? `Newest: ${label(lots[0])}` : label(lots[0])} />
        {older && lots.slice(1).map((l) => (
          <LotPrices key={l.lot_id} lot={l} locations={locations} title={`${label(l)}${perms.stock ? ` · ${formatNumber(l.stock_total ?? 0)} left` : ''}`} />
        ))}
        {lots.length > 1 && (
          <Button variant="ghost" className="w-full" onClick={() => setOlder((o) => !o)}>
            {older ? 'Hide older purchases' : `Show ${lots.length - 1} older purchase${lots.length > 2 ? 's' : ''}`}
          </Button>
        )}
      </div>
    </Card>
  )
}

export default function PricePage() {
  const [params, setParams] = useSearchParams()
  const [q, setQ] = useState(params.get('q') ?? '')
  const [rows, setRows] = useState<PriceRow[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [locations, setLocations] = useState<Location[]>([])
  const [editing, setEditing] = useState<PriceRow | null>(null)
  const [version, setVersion] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!q) inputRef.current?.focus()
    fetchLocations(true).then(setLocations)
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
    let alive = true
    const t = setTimeout(async () => {
      const { data, error } = await supabase!.rpc('price_check', { p_query: term })
      if (!alive) return
      setLoading(false)
      if (error) setError(error.message)
      else {
        setError(null)
        setRows((data as PriceRow[]) ?? [])
      }
    }, 300)
    return () => {
      alive = false
      clearTimeout(t)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, version])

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
            Check the model number, or or upload its Excel first.
          </EmptyState>
        )}
        {products.map(({ head, lots }) => (
          <ItemCard key={head.product_id} head={head} lots={lots} locations={locations} onEdit={() => setEditing(head)} />
        ))}
      </div>
      <EditStockModal item={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); setVersion((v) => v + 1) }} />
    </div>
  )
}
