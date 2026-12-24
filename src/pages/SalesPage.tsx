import { ChevronDown, Minus, Pencil, Plus, ReceiptIndianRupee, Search, Trash2, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ProductPhoto } from '../components/ProductPhoto'
import { Profit } from '../components/Profit'
import { useToast } from '../components/Toast'
import { Alert, Badge, Button, Card, EmptyState, Field, IconButton, Input, Modal, Select, Spinner, Toggle, cx } from '../components/ui'
import { useAuth } from '../lib/auth'
import { errorText, fetchAll, fetchLocations, pickShop, rememberShop, type Location } from '../lib/data'
import { formatDate, formatINR, formatNumber, todayISO } from '../lib/format'
import { supabase } from '../lib/supabase'

interface Lot {
  lot_id: string
  product_id: string
  model_no: string
  product_name: string | null
  photo_path: string | null
  photo_url: string | null
  lot_label: string
  here_pieces: number | null
  remaining_pieces: number | null
  is_default: boolean
  quote_price: number | null
  final_price: number | null
  cost: number | null
}
interface Line {
  lot: Lot
  qty: number
  price: number
  isReturn: boolean
}
interface Sale {
  id: string
  sale_date: string
  location_id: string | null
  location_name: string | null
  bill_no: string | null
  lot_id: string
  model_no: string
  product_name: string | null
  sale_unit: string
  quantity: number
  unit_price: number
  amount: number
  is_return: boolean
  gst_included: boolean
  notes: string | null
  entered_by: string | null
  can_edit: boolean
}

function EditSale({ sale, locations, onClose, onDone }: { sale: Sale | null; locations: Location[]; onClose: () => void; onDone: () => void }) {
  const toast = useToast()
  const [f, setF] = useState({ date: '', loc: '', qty: '', price: '', bill: '', ret: false })
  const [busy, setBusy] = useState<'save' | 'delete' | null>(null)
  const [sure, setSure] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (!sale) return
    setF({ date: sale.sale_date, loc: sale.location_id ?? '', qty: String(sale.quantity), price: String(Number(sale.unit_price)), bill: sale.bill_no ?? '', ret: sale.is_return })
    setSure(false)
    setError(null)
  }, [sale])
  async function save() {
    const qty = Number(f.qty)
    if (!Number.isInteger(qty) || qty < 1) return setError('Type how many pieces.')
    if (f.price.trim() === '' || !(Number(f.price) >= 0)) return setError('Type the price.')
    setBusy('save')
    const { error } = await supabase!.rpc('update_sale_safe', {
      p_sale_id: sale!.id, p_sale_date: f.date, p_location_id: f.loc, p_bill_no: f.bill, p_lot_id: sale!.lot_id, p_sale_unit: sale!.sale_unit,
      p_quantity: qty, p_unit_price: Number(f.price), p_is_return: f.ret, p_gst_included: sale!.gst_included, p_notes: sale!.notes,
    })
    setBusy(null)
    if (error) return setError(errorText(error))
    toast.success('Sale changed')
    onDone()
  }
  async function remove() {
    if (!sure) return setSure(true)
    setBusy('delete')
    const { error } = await supabase!.rpc('delete_sale_safe', { p_sale_id: sale!.id })
    setBusy(null)
    if (error) return setError(errorText(error))
    toast.success('Sale deleted. The pieces are back in stock.')
    onDone()
  }
  return (
    <Modal
      open={!!sale}
      onClose={onClose}
      title={`Change sale · ${sale?.model_no ?? ''}`}
      footer={
        <>
          <Button variant="danger" size="lg" loading={busy === 'delete'} icon={<Trash2 className="h-4 w-4" />} onClick={remove}>{sure ? 'Tap again to delete' : 'Delete sale'}</Button>
          <Button size="lg" loading={busy === 'save'} onClick={save}>Save</Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-4">
          <Field label="How many"><Input type="number" inputMode="numeric" min={1} value={f.qty} onChange={(e) => setF({ ...f, qty: e.target.value })} /></Field>
          <Field label="Price each ₹"><Input type="number" inputMode="decimal" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} /></Field>
          <Field label="Shop">
            <Select value={f.loc} onChange={(e) => setF({ ...f, loc: e.target.value })}>
              {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </Select>
          </Field>
          <Field label="Date"><Input type="date" max={todayISO()} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
        </div>
        <Field label="Bill number (optional)"><Input value={f.bill} onChange={(e) => setF({ ...f, bill: e.target.value })} /></Field>
        <Toggle checked={f.ret} onChange={(ret) => setF({ ...f, ret })} label="Customer returned it" />
        {error && <Alert>{error}</Alert>}
      </div>
    </Modal>
  )
}

export default function SalesPage() {
  const { perms, profile, settings } = useAuth()
  const toast = useToast()
  const [params, setParams] = useSearchParams()
  const [locations, setLocations] = useState<Location[]>([])
  const [shop, setShop] = useState('')
  const [date, setDate] = useState(todayISO())
  const [q, setQ] = useState(params.get('q') ?? '')
  const [lots, setLots] = useState<Lot[] | null>(null)
  // item being entered
  const [pick, setPick] = useState<Lot[] | null>(null)
  const [lotId, setLotId] = useState('')
  const [qty, setQty] = useState('1')
  const [price, setPrice] = useState('')
  const [isReturn, setIsReturn] = useState(false)
  // the bill
  const [bill, setBill] = useState<Line[]>([])
  const [more, setMore] = useState(false)
  const [info, setInfo] = useState({ bill_no: '', name: '', city: '', gst: false })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // sales of the day
  const [sales, setSales] = useState<Sale[] | null>(null)
  const [gains, setGains] = useState<Map<string, { cost: number | null; profit: number | null }>>(new Map())
  const [editing, setEditing] = useState<Sale | null>(null)
  const searchBox = useRef<HTMLInputElement>(null)
  const priceBox = useRef<HTMLInputElement>(null)

  useEffect(() => {
    fetchLocations(true).then((ls) => {
      setLocations(ls)
      setShop(pickShop(ls, profile?.default_location_id))
    })
  }, [profile?.default_location_id])
  useEffect(() => {
    if (params.has('q')) setParams({}, { replace: true })
  }, [params, setParams])

  const loadSales = useCallback(async () => {
    const [s, r] = await Promise.all([
      supabase!.rpc('list_sales_safe', { p_date: date }),
      perms.profit
        ? fetchAll<{ id: string; cost: number | null; profit: number | null }>((a, b) => supabase!.rpc('report_lines', { p_from: date, p_to: date }).range(a, b)).catch(() => [])
        : Promise.resolve([]),
    ])
    if (s.error) toast.error(errorText(s.error))
    setSales(((s.data as Sale[]) ?? []).slice().reverse())
    setGains(new Map(r.map((x) => [x.id, x])))
  }, [date, perms.profit, toast])
  useEffect(() => {
    loadSales()
  }, [loadSales])

  useEffect(() => {
    const term = q.trim()
    if (!term || !shop) return setLots(null)
    let alive = true
    const t = setTimeout(async () => {
      const { data, error } = await supabase!.rpc('search_lots_for_sale', { p_query: term, p_location_id: shop })
      if (!alive) return
      if (error) toast.error(errorText(error))
      setLots((data as Lot[]) ?? [])
    }, 250)
    return () => {
      alive = false
      clearTimeout(t)
    }
  }, [q, shop, toast])

  const items = useMemo(() => {
    const m = new Map<string, Lot[]>()
    for (const l of lots ?? []) m.set(l.product_id, [...(m.get(l.product_id) ?? []), l])
    return [...m.values()]
  }, [lots])

  const lot = pick?.find((l) => l.lot_id === lotId) ?? null
  const n = Number(qty)
  const p = price.trim() === '' ? null : Number(price)
  const gstDiv = info.gst && settings ? 1 + Number(settings.gst_rate) / 100 : 1
  const shopName = locations.find((l) => l.id === shop)?.name ?? ''
  const inBill = (id: string) => bill.filter((b) => b.lot.lot_id === id).reduce((s, b) => s + (b.isReturn ? -b.qty : b.qty), 0)

  function choose(group: Lot[]) {
    const d = group.find((l) => l.is_default) ?? group[0]
    setPick(group)
    setLotId(d.lot_id)
    setQty('1')
    setPrice(d.final_price === null ? '' : String(d.final_price))
    setIsReturn(false)
    setError(null)
    setQ('')
    setTimeout(() => priceBox.current?.select(), 50)
  }
  function add() {
    if (!lot) return
    if (!Number.isInteger(n) || n < 1) return setError('Type how many pieces.')
    if (p === null || !(p >= 0)) return setError('Type the selling price of one piece.')
    setBill((b) => [...b, { lot, qty: n, price: p, isReturn }])
    setPick(null)
    setError(null)
    searchBox.current?.focus()
  }
  async function save() {
    setSaving(true)
    setError(null)
    const { error } = await supabase!.rpc('record_sales', {
      p_sale_date: date,
      p_location_id: shop,
      p_bill_no: info.bill_no,
      p_customer_name: info.name,
      p_customer_city: info.city,
      p_items: bill.map((b) => ({ lot_id: b.lot.lot_id, sale_unit: 'piece', quantity: b.qty, unit_price: b.price, is_return: b.isReturn, gst_included: info.gst })),
    })
    setSaving(false)
    if (error) return setError(errorText(error))
    toast.success('Sale saved')
    setBill([])
    setInfo((i) => ({ bill_no: '', name: '', city: '', gst: i.gst }))
    loadSales()
  }

  const sign = (b: Line) => (b.isReturn ? -1 : 1)
  const billTotal = bill.reduce((s, b) => s + sign(b) * b.qty * b.price, 0)
  const lineGain = (b: { lot: Lot; qty: number; price: number; isReturn: boolean }) =>
    b.lot.cost === null ? null : { cost: sign(b as Line) * b.qty * b.lot.cost, profit: sign(b as Line) * b.qty * (b.price / gstDiv - b.lot.cost) }
  const sum = (xs: ({ cost: number | null; profit: number | null } | null | undefined)[]) =>
    xs.reduce<{ cost: number; profit: number }>((s, x) => (x?.profit == null ? s : { cost: s.cost + Number(x.cost), profit: s.profit + Number(x.profit) }), { cost: 0, profit: 0 })
  const billGain = sum(bill.map(lineGain))
  const dayTotal = (sales ?? []).reduce((s, x) => s + (x.is_return ? -1 : 1) * Number(x.amount), 0)
  const dayGain = sum((sales ?? []).map((x) => gains.get(x.id)))
  const now = lot && p !== null && n > 0 ? lineGain({ lot, qty: n, price: p, isReturn }) : null
  const short = lot && !isReturn && lot.here_pieces !== null && n + inBill(lot.lot_id) > lot.here_pieces

  return (
    <div className="animate-fade-up mx-auto max-w-3xl">
      <h1 className="mb-4 hidden text-2xl font-semibold tracking-tight lg:block">Sell</h1>

      <div className="mb-3 grid grid-cols-2 gap-3">
        <Field label="Shop" hint={bill.length ? 'Save the bill first to change shop' : undefined}>
          <Select value={shop} disabled={bill.length > 0 || !!pick} onChange={(e) => { setShop(e.target.value); rememberShop(e.target.value) }} className="h-12">
            {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </Select>
        </Field>
        <Field label="Date"><Input type="date" value={date} max={todayISO()} onChange={(e) => e.target.value && setDate(e.target.value)} className="h-12" /></Field>
      </div>

      {!pick && (
        <>
          <div className="relative">
            <Search className="pointer-events-none absolute left-5 top-1/2 h-6 w-6 -translate-y-1/2 text-zinc-500" />
            <input
              ref={searchBox}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={bill.length ? 'Add another model' : 'Which model was sold?'}
              autoCapitalize="characters"
              autoCorrect="off"
              spellCheck={false}
              className="h-16 w-full rounded-2xl border-0 bg-zinc-900 pl-14 pr-4 text-xl text-white ring-1 ring-white/10 outline-none placeholder:text-zinc-500 focus:ring-2 focus:ring-brand-500"
            />
          </div>
          {q.trim() && (
            <Card className="mt-2 overflow-hidden">
              {lots === null ? (
                <div className="flex justify-center py-8"><Spinner /></div>
              ) : items.length === 0 ? (
                <p className="px-5 py-6 text-zinc-400">No item found for “{q.trim()}”.</p>
              ) : (
                <ul className="divide-y divide-white/[0.06]">
                  {items.map((g) => {
                    const here = g[0].here_pieces === null ? null : g.reduce((s, l) => s + (l.here_pieces ?? 0), 0)
                    const all = g.reduce((s, l) => s + (l.remaining_pieces ?? 0), 0)
                    return (
                      <li key={g[0].product_id}>
                        <button onClick={() => choose(g)} className="flex w-full items-center gap-4 px-4 py-3.5 text-left hover:bg-white/[0.04]">
                          {(g[0].photo_path || g[0].photo_url) && <ProductPhoto path={g[0].photo_path} link={g[0].photo_url} className="h-14 w-14" />}
                          <span className="min-w-0 flex-1">
                            <span className="block text-lg font-semibold break-words">{g[0].model_no}</span>
                            {g[0].product_name && <span className="block truncate text-sm text-zinc-400">{g[0].product_name}</span>}
                          </span>
                          {here !== null && (
                            <span className="text-right">
                              <span className={cx('tabular block text-3xl font-bold', here > 0 ? 'text-emerald-300' : 'text-zinc-500')}>{formatNumber(here)}</span>
                              <span className="block text-xs text-zinc-400">{all > here ? `here · ${formatNumber(all)} in all` : 'here'}</span>
                            </span>
                          )}
                        </button>
                      </li>
                    )
                  })}
                </ul>
              )}
            </Card>
          )}
        </>
      )}

      {pick && lot && (
        <Card className="p-4 sm:p-6">
          <form onSubmit={(e) => { e.preventDefault(); add() }} className="space-y-4">
            <div className="flex items-start gap-3">
              <div className="min-w-0 flex-1">
                <p className="text-2xl font-bold tracking-tight break-words">{lot.model_no}</p>
                <p className="text-sm text-zinc-400">
                  {lot.product_name && `${lot.product_name} · `}
                  {lot.here_pieces !== null && <><b className="text-zinc-200">{formatNumber(lot.here_pieces)}</b> at {shopName}</>}
                </p>
              </div>
              <IconButton type="button" label="Cancel this item" onClick={() => { setPick(null); setError(null) }}><X className="h-5 w-5" /></IconButton>
            </div>
            {pick.length > 1 && (
              <Field label="Which purchase?" hint="The oldest one with stock is already chosen.">
                <Select value={lotId} onChange={(e) => { const l = pick.find((x) => x.lot_id === e.target.value)!; setLotId(l.lot_id); setPrice(l.final_price === null ? '' : String(l.final_price)) }}>
                  {pick.map((l) => <option key={l.lot_id} value={l.lot_id}>{l.lot_label.replace(/^.*?\(/, '').replace(/\)$/, '')}{l.here_pieces !== null ? ` · ${l.here_pieces} here` : ''}</option>)}
                </Select>
              </Field>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="How many">
                <span className="flex gap-2">
                  <button type="button" aria-label="One less" onClick={() => setQty(String(Math.max(1, (n || 1) - 1)))} className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-white/[0.08] hover:bg-white/15"><Minus className="h-5 w-5" /></button>
                  <Input aria-label="How many" type="number" inputMode="numeric" min={1} value={qty} onFocus={(e) => e.target.select()} onChange={(e) => setQty(e.target.value)} className="h-14 text-center text-2xl font-bold" />
                  <button type="button" aria-label="One more" onClick={() => setQty(String((n || 0) + 1))} className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-white/[0.08] hover:bg-white/15"><Plus className="h-5 w-5" /></button>
                </span>
              </Field>
              <Field label="Selling price of one ₹">
                <Input ref={priceBox} type="number" inputMode="decimal" step="any" min={0} value={price} onFocus={(e) => e.target.select()} onChange={(e) => setPrice(e.target.value)} className="h-14 text-2xl font-bold" />
              </Field>
            </div>
            {lot.final_price !== null && (
              <div className="flex flex-wrap gap-2">
                {([['Final', lot.final_price], ['Quote', lot.quote_price]] as const).map(([k, v]) => v !== null && (
                  <button key={k} type="button" onClick={() => setPrice(String(v))} className={cx('tabular h-11 rounded-full px-4 text-sm ring-1', p === Number(v) ? 'bg-white/15 ring-white/30' : 'bg-white/[0.05] ring-white/10 hover:bg-white/10')}>
                    {k} <b>{formatINR(v, true)}</b>
                  </button>
                ))}
              </div>
            )}
            {p !== null && n > 0 && (
              <div className="flex flex-wrap items-baseline justify-between gap-2 rounded-2xl bg-white/[0.04] px-4 py-3">
                <span className="tabular text-lg">Total <b className="text-2xl">{formatINR(n * p, true)}</b></span>
                {perms.profit && <span>{now && !isReturn && now.profit < 0 ? 'Loss ' : 'Profit '}<Profit profit={now?.profit ?? null} cost={now?.cost ?? null} className="text-2xl" /></span>}
              </div>
            )}
            {short && <Alert tone="amber">Only {formatNumber(Math.max(0, (lot.here_pieces ?? 0) - inBill(lot.lot_id)))} left at {shopName} in the app. You can still sell it, but check the stock.</Alert>}
            {!isReturn && p !== null && lot.final_price !== null && p < Number(lot.final_price) && <p className="text-sm text-amber-300">This is below the final price.</p>}
            <Toggle checked={isReturn} onChange={setIsReturn} label="Customer is returning it" description="Goes back into stock and is taken off today’s sales." />
            {error && <Alert>{error}</Alert>}
            <Button type="submit" size="lg" className="h-14 w-full text-lg" icon={<Plus className="h-5 w-5" />}>Add to bill</Button>
          </form>
        </Card>
      )}

      {bill.length > 0 && !pick && (
        <Card className="mt-4 ring-brand-500/40">
          <h2 className="border-b border-white/[0.06] px-4 py-3 text-lg font-semibold sm:px-5">Bill · {shopName}</h2>
          <ul className="divide-y divide-white/[0.06]">
            {bill.map((b, i) => {
              const g = lineGain(b)
              return (
                <li key={i} className="flex items-center gap-3 px-4 py-3 sm:px-5">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold break-words">{b.lot.model_no} {b.isReturn && <Badge tone="amber">Return</Badge>}</p>
                    <p className="tabular text-sm text-zinc-400">{b.qty} × {formatINR(b.price, true)}</p>
                  </div>
                  <div className="text-right">
                    <p className="tabular text-lg font-semibold">{formatINR(sign(b) * b.qty * b.price, true)}</p>
                    {perms.profit && <Profit profit={g?.profit ?? null} cost={g?.cost ?? null} className="text-sm" />}
                  </div>
                  <IconButton label="Remove" onClick={() => setBill((x) => x.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></IconButton>
                </li>
              )
            })}
          </ul>
          <div className="space-y-4 border-t border-white/[0.06] p-4 sm:p-5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="tabular text-lg">Total <b className="text-3xl">{formatINR(billTotal, true)}</b></span>
              {perms.profit && <span>Profit <Profit profit={billGain.profit} cost={billGain.cost} className="text-xl" /></span>}
            </div>
            <button type="button" onClick={() => setMore((m) => !m)} aria-expanded={more} className="flex items-center gap-1.5 py-1 text-sm text-zinc-300">
              <ChevronDown className={cx('h-4 w-4 transition-transform', more && 'rotate-180')} /> Bill number and customer (optional)
            </button>
            {more && (
              <div className="grid gap-4 sm:grid-cols-3">
                <Field label="Bill number"><Input value={info.bill_no} onChange={(e) => setInfo({ ...info, bill_no: e.target.value })} /></Field>
                <Field label="Customer"><Input value={info.name} onChange={(e) => setInfo({ ...info, name: e.target.value })} /></Field>
                <Field label="City"><Input value={info.city} onChange={(e) => setInfo({ ...info, city: e.target.value })} placeholder="e.g. Surat" /></Field>
              </div>
            )}
            {settings?.gst_enabled && <Toggle checked={info.gst} onChange={(gst) => setInfo({ ...info, gst })} label={`Prices include GST (${Number(settings.gst_rate)}%)`} />}
            {error && <Alert>{error}</Alert>}
            <Button size="lg" className="h-14 w-full text-lg" loading={saving} onClick={save}>Save sale</Button>
          </div>
        </Card>
      )}

      <Card className="mt-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-white/[0.06] px-4 py-3 sm:px-5">
          <h2 className="font-semibold">{date === todayISO() ? 'Sold today' : `Sold on ${formatDate(date)}`}</h2>
          {!!sales?.length && (
            <span className="tabular"><b>{formatINR(dayTotal, true)}</b>{perms.profit && <> · profit <Profit profit={dayGain.profit} cost={dayGain.cost} /></>}</span>
          )}
        </div>
        {sales === null ? (
          <div className="flex justify-center py-10"><Spinner /></div>
        ) : sales.length === 0 ? (
          <EmptyState icon={<ReceiptIndianRupee className="h-6 w-6" />} title="Nothing sold yet">Search a model above to enter a sale.</EmptyState>
        ) : (
          <ul className="divide-y divide-white/[0.06]">
            {sales.map((s) => {
              const g = gains.get(s.id)
              return (
                <li key={s.id} className="flex items-center gap-3 px-4 py-3 sm:px-5">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold break-words">{s.model_no} {s.is_return && <Badge tone="amber">Return</Badge>}</p>
                    <p className="tabular text-sm text-zinc-400">
                      {s.quantity} × {formatINR(s.unit_price, true)} · {s.location_name}{s.bill_no ? ` · Bill ${s.bill_no}` : ''}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="tabular text-lg font-semibold">{formatINR((s.is_return ? -1 : 1) * Number(s.amount), true)}</p>
                    {perms.profit && g && <Profit profit={g.profit} cost={g.cost} className="text-sm" />}
                  </div>
                  {s.can_edit && <IconButton label="Change this sale" onClick={() => setEditing(s)}><Pencil className="h-4 w-4" /></IconButton>}
                </li>
              )
            })}
          </ul>
        )}
      </Card>
      <EditSale sale={editing} locations={locations} onClose={() => setEditing(null)} onDone={() => { setEditing(null); loadSales() }} />
    </div>
  )
}
