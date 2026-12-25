import { ChevronDown, Minus, Pencil, Plus, ReceiptIndianRupee, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ItemSearch } from '../components/ItemSearch'
import { Profit } from '../components/Profit'
import { useToast } from '../components/Toast'
import { Alert, Badge, Button, Card, EmptyState, Field, IconButton, Input, Modal, Segmented, Select, Spinner, Toggle, cx } from '../components/ui'
import { useAuth } from '../lib/auth'
import { errorText, fetchLocations, pickShop, rememberShop, type Location } from '../lib/data'
import { formatDate, formatINR, formatNumber, todayISO } from '../lib/format'
import { supabase } from '../lib/supabase'

type Basis = 'landing' | 'wholesale'

/** Which price the profit of this sale is counted on (owners, and admins if the owner allows). */
function BasisChoice({ value, onChange }: { value: Basis; onChange: (b: Basis) => void }) {
  return (
    <div>
      <span className="mb-1.5 block text-sm font-medium text-zinc-200">Count profit on</span>
      <Segmented value={value} onChange={onChange} options={[{ value: 'landing' as const, label: 'Landing price' }, { value: 'wholesale' as const, label: 'Wholesale price' }]} />
    </div>
  )
}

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
  /** only for people who may choose the basis */
  basis: Basis | null
  landing_cost: number | null
  wholesale_cost: number | null
}
/** One line of the bill. Numbers stay as typed text until saving. */
interface Line {
  lots: Lot[]
  lotId: string
  qty: string
  price: string
  isReturn: boolean
}
type Pay = '' | 'cash' | 'upi' | 'credit'
const PAYS: { value: Pay; label: string }[] = [{ value: 'cash', label: 'Cash' }, { value: 'upi', label: 'UPI' }, { value: 'credit', label: 'Credit' }]
const payLabel = (p: string | null) => PAYS.find((x) => x.value === p)?.label

/** Cash / UPI / Credit; tapping the chosen one again clears it. */
function PayButtons({ value, onChange }: { value: Pay; onChange: (p: Pay) => void }) {
  return (
    <div role="group" aria-label="Payment" className="grid grid-cols-3 gap-2">
      {PAYS.map((p) => (
        <button key={p.value} type="button" aria-pressed={value === p.value} onClick={() => onChange(value === p.value ? '' : p.value)} className={cx('h-12 rounded-xl font-medium ring-1', value === p.value ? 'bg-white text-zinc-900 ring-white' : 'bg-white/[0.05] text-zinc-200 ring-white/10 hover:bg-white/10')}>
          {p.label}
        </button>
      ))}
    </div>
  )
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
  customer_name: string | null
  customer_phone: string | null
  payment_mode: Pay | null
  cost: number | null
  profit: number | null
  profit_basis: Basis | null
  entered_by: string | null
  can_edit: boolean
}

function EditSale({ sale, locations, fixedShop, onClose, onDone }: { sale: Sale | null; locations: Location[]; fixedShop: boolean; onClose: () => void; onDone: () => void }) {
  const toast = useToast()
  const { perms } = useAuth()
  const [f, setF] = useState({ date: '', loc: '', qty: '', price: '', bill: '', ret: false, name: '', phone: '', pay: '' as Pay, note: '', basis: 'landing' as Basis })
  const [busy, setBusy] = useState<'save' | 'delete' | null>(null)
  const [sure, setSure] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (!sale) return
    setF({ date: sale.sale_date, loc: sale.location_id ?? '', qty: String(sale.quantity), price: String(Number(sale.unit_price)), bill: sale.bill_no ?? '', ret: sale.is_return, name: sale.customer_name ?? '', phone: sale.customer_phone ?? '', pay: sale.payment_mode ?? '', note: sale.notes ?? '', basis: sale.profit_basis ?? 'landing' })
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
      p_quantity: qty, p_unit_price: Number(f.price), p_is_return: f.ret, p_gst_included: sale!.gst_included, p_notes: f.note,
      p_customer: { name: f.name, phone: f.phone, payment: f.pay },
      p_basis: perms.choose_basis ? f.basis : null,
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
            <Select value={f.loc} disabled={fixedShop} onChange={(e) => setF({ ...f, loc: e.target.value })}>
              {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </Select>
          </Field>
          <Field label="Date"><Input type="date" max={todayISO()} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
        </div>
        {perms.choose_basis && <BasisChoice value={f.basis} onChange={(basis) => setF({ ...f, basis })} />}
        <PayButtons value={f.pay} onChange={(pay) => setF({ ...f, pay })} />
        <div className="grid grid-cols-2 gap-4">
          <Field label="Customer"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label="Phone"><Input type="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
          <Field label="Bill number"><Input value={f.bill} onChange={(e) => setF({ ...f, bill: e.target.value })} /></Field>
          <Field label="Note"><Input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
        </div>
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
  const [q, setQ] = useState('')
  const [bill, setBill] = useState<Line[]>([])
  const [picked, setPicked] = useState<Basis | null>(null) // null = the usual one for this shop
  const [adding, setAdding] = useState(false)
  const [more, setMore] = useState(false)
  const [info, setInfo] = useState({ bill_no: '', name: '', phone: '', city: '', note: '', pay: '' as Pay, gst: false })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sales, setSales] = useState<Sale[] | null>(null)
  const [editing, setEditing] = useState<Sale | null>(null)
  const searchBox = useRef<HTMLInputElement>(null)

  // a shop login always sells in its own shop (the database checks this too)
  const fixedShop = profile?.role === 'staff'
  useEffect(() => {
    fetchLocations(true).then((ls) => {
      setLocations(ls)
      setShop(fixedShop ? (profile?.default_location_id ?? '') : pickShop(ls, profile?.default_location_id))
    })
  }, [profile?.default_location_id, fixedShop])

  const loadSales = useCallback(async () => {
    const { data, error } = await supabase!.rpc('list_sales_safe', { p_date: date })
    if (error) toast.error(errorText(error))
    setSales(((data as Sale[]) ?? []).slice().reverse())
  }, [date, toast])
  useEffect(() => {
    loadSales()
  }, [loadSales])

  const add = useCallback(async (productId: string, model: string) => {
    setQ('')
    setError(null)
    setAdding(true)
    const { data, error } = await supabase!.rpc('lots_for_sale', { p_product_id: productId, p_location_id: shop })
    setAdding(false)
    if (error) return toast.error(errorText(error))
    const lots = (data as Lot[]) ?? []
    const lot = lots.find((l) => l.is_default) ?? lots[0]
    if (!lot) return toast.error(`${model} has no stock entry yet. Upload or count it first.`)
    setBill((b) => {
      const at = b.findIndex((x) => x.lotId === lot.lot_id && !x.isReturn)
      if (at >= 0) return b.map((x, i) => (i === at ? { ...x, qty: String((Number(x.qty) || 0) + 1) } : x))
      return [...b, { lots, lotId: lot.lot_id, qty: '1', price: lot.final_price === null ? '' : String(lot.final_price), isReturn: false }]
    })
    searchBox.current?.focus()
  }, [shop, toast])

  // opened from Check price with "Sell"
  const wanted = params.get('item')
  useEffect(() => {
    if (!wanted || !shop) return
    setParams({}, { replace: true })
    add(wanted, 'This item')
  }, [wanted, shop, add, setParams])

  const set = (i: number, patch: Partial<Line>) => setBill((b) => b.map((x, j) => (j === i ? { ...x, ...patch } : x)))
  const gstDiv = info.gst && settings ? 1 + Number(settings.gst_rate) / 100 : 1
  const shopName = locations.find((l) => l.id === shop)?.name ?? ''

  const basis: Basis = picked ?? bill[0]?.lots[0].basis ?? 'landing'
  const calc = bill.map((b) => {
    const lot = b.lots.find((l) => l.lot_id === b.lotId)!
    const each = perms.choose_basis ? (basis === 'wholesale' ? lot.wholesale_cost : lot.landing_cost) : lot.cost
    const n = Number(b.qty) || 0
    const p = Number(b.price) || 0
    const sign = b.isReturn ? -1 : 1
    const inBill = bill.filter((x) => x.lotId === b.lotId && !x.isReturn).reduce((s, x) => s + (Number(x.qty) || 0), 0)
    return {
      lot,
      total: sign * n * p,
      cost: each === null ? null : sign * n * Number(each),
      profit: each === null || b.price.trim() === '' ? null : sign * n * (p / gstDiv - Number(each)),
      short: !b.isReturn && lot.here_pieces !== null && inBill > lot.here_pieces,
      low: !b.isReturn && b.price.trim() !== '' && lot.final_price !== null && p < Number(lot.final_price),
    }
  })
  const sum = (xs: { cost: number | null; profit: number | null }[]) =>
    xs.reduce<{ cost: number; profit: number }>((s, x) => (x.profit === null ? s : { cost: s.cost + Number(x.cost), profit: s.profit + Number(x.profit) }), { cost: 0, profit: 0 })
  const billTotal = calc.reduce((s, c) => s + c.total, 0)
  const billGain = sum(calc)
  const dayTotal = (sales ?? []).reduce((s, x) => s + (x.is_return ? -1 : 1) * Number(x.amount), 0)
  const dayGain = sum(sales ?? [])

  async function save() {
    for (const [i, b] of bill.entries()) {
      const model = calc[i].lot.model_no
      if (!Number.isInteger(Number(b.qty)) || Number(b.qty) < 1) return setError(`${model}: type how many.`)
      if (b.price.trim() === '' || !(Number(b.price) >= 0)) return setError(`${model}: type the price.`)
    }
    setSaving(true)
    setError(null)
    const { error } = await supabase!.rpc('record_sales', {
      p_sale_date: date,
      p_location_id: shop,
      p_bill_no: info.bill_no,
      p_customer_name: info.name,
      p_customer_city: info.city,
      p_customer_phone: info.phone,
      p_payment_mode: info.pay || null,
      p_note: info.note,
      p_basis: perms.choose_basis ? basis : null,
      p_items: bill.map((b) => ({ lot_id: b.lotId, sale_unit: 'piece', quantity: Number(b.qty), unit_price: Number(b.price), is_return: b.isReturn, gst_included: info.gst })),
    })
    setSaving(false)
    if (error) return setError(errorText(error))
    toast.success(`Sale saved · ${formatINR(billTotal, true)}`)
    setBill([])
    setPicked(null)
    setMore(false)
    setInfo((i) => ({ bill_no: '', name: '', phone: '', city: '', note: '', pay: '', gst: i.gst }))
    loadSales()
  }

  if (fixedShop && !profile?.default_location_id) {
    return <Alert tone="amber">Your login has no shop yet. Please ask the owner to choose your shop in “Users &amp; logins”.</Alert>
  }
  const step = 'flex h-13 w-11 shrink-0 items-center justify-center rounded-xl bg-white/[0.08] hover:bg-white/15 active:scale-95'

  return (
    <div className={cx('animate-fade-up mx-auto max-w-3xl', bill.length > 0 && 'pb-24')}>
      <h1 className="mb-4 hidden text-2xl font-semibold tracking-tight lg:block">Sell</h1>

      <div className="mb-3 grid grid-cols-2 gap-3">
        <Select aria-label="Shop" value={shop} disabled={fixedShop || bill.length > 0} onChange={(e) => { setShop(e.target.value); rememberShop(e.target.value) }} className="h-12">
          {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </Select>
        <Input aria-label="Date" type="date" value={date} max={todayISO()} onChange={(e) => e.target.value && setDate(e.target.value)} className="h-12" />
      </div>

      <ItemSearch inputRef={searchBox} value={q} onChange={setQ} locationId={shop} onPick={(s) => add(s.product_id, s.model_no)} placeholder={bill.length ? 'Add another model' : 'Which model was sold?'} />
      {adding && <div className="flex justify-center py-4"><Spinner /></div>}

      {bill.length > 0 && (
        <>
          <Card className="mt-4">
            <ul className="divide-y divide-white/[0.08]">
              {bill.map((b, i) => {
                const c = calc[i]
                return (
                  <li key={i} className="px-4 py-4 sm:px-5">
                    <div className="flex items-start gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="text-xl font-bold break-words">{c.lot.model_no} {b.isReturn && <Badge tone="amber">Return</Badge>}</p>
                        <p className="text-sm text-zinc-400">{[c.lot.product_name, c.lot.here_pieces !== null && `${formatNumber(c.lot.here_pieces)} at ${shopName}`].filter(Boolean).join(' · ')}</p>
                      </div>
                      <IconButton label={`Remove ${c.lot.model_no}`} className="h-11 w-11" onClick={() => setBill((x) => x.filter((_, j) => j !== i))}><Trash2 className="h-5 w-5" /></IconButton>
                    </div>
                    <div className="mt-2 grid grid-cols-[9.75rem_minmax(0,1fr)] items-end gap-2.5 sm:grid-cols-[13rem_minmax(0,1fr)]">
                      <div>
                        <span className="mb-1 block text-sm text-zinc-400">How many</span>
                        <span className="grid grid-cols-[2.75rem_minmax(0,1fr)_2.75rem] gap-1.5">
                          <button type="button" aria-label="One less" className={step} onClick={() => set(i, { qty: String(Math.max(1, (Number(b.qty) || 1) - 1)) })}><Minus className="h-5 w-5" /></button>
                          <Input aria-label="How many" type="number" inputMode="numeric" min={1} value={b.qty} onFocus={(e) => e.target.select()} onChange={(e) => set(i, { qty: e.target.value })} className="h-13 px-0.5 text-center text-xl font-bold [appearance:textfield] sm:text-2xl [&::-webkit-inner-spin-button]:appearance-none" />
                          <button type="button" aria-label="One more" className={step} onClick={() => set(i, { qty: String((Number(b.qty) || 0) + 1) })}><Plus className="h-5 w-5" /></button>
                        </span>
                      </div>
                      <label>
                        <span className="mb-1 block text-sm text-zinc-400">Price each ₹</span>
                        <Input type="number" inputMode="decimal" step="any" min={0} value={b.price} onFocus={(e) => e.target.select()} onChange={(e) => set(i, { price: e.target.value })} className="h-13 min-w-0 px-3 text-xl font-bold [appearance:textfield] sm:text-2xl [&::-webkit-inner-spin-button]:appearance-none" />
                      </label>
                    </div>
                    <div className="mt-2.5 flex flex-wrap items-baseline justify-between gap-x-4">
                      <span className="tabular text-xl font-bold">{formatINR(c.total, true)}</span>
                      {perms.own_profit && (c.cost === null || b.price.trim() !== '') && <Profit profit={c.profit} cost={c.cost} className="text-lg" />}
                    </div>
                    {c.short && <p className="mt-1 text-sm text-amber-300">Only {formatNumber(Math.max(0, c.lot.here_pieces ?? 0))} in stock at {shopName}. You can still sell it.</p>}
                    {c.low && <p className="mt-1 text-sm text-amber-300">Below the final price of {formatINR(c.lot.final_price, true)}.</p>}
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <button type="button" aria-pressed={b.isReturn} onClick={() => set(i, { isReturn: !b.isReturn })} className={cx('h-10 rounded-full px-4 text-sm ring-1', b.isReturn ? 'bg-amber-400/15 text-amber-200 ring-amber-400/40' : 'text-zinc-300 ring-white/15 hover:bg-white/10')}>Customer return</button>
                      {b.lots.length > 1 && (
                        <Select aria-label="Which purchase" value={b.lotId} onChange={(e) => { const l = b.lots.find((x) => x.lot_id === e.target.value)!; set(i, { lotId: l.lot_id, price: l.final_price === null ? '' : String(l.final_price) }) }} className="h-10 text-sm">
                          {b.lots.map((l) => <option key={l.lot_id} value={l.lot_id}>{l.lot_label.replace(/^.*?\(/, '').replace(/\)$/, '')}{l.here_pieces !== null ? ` · ${l.here_pieces} here` : ''}</option>)}
                        </Select>
                      )}
                    </div>
                  </li>
                )
              })}
            </ul>
            <div className="space-y-4 border-t border-white/[0.08] p-4 sm:p-5">
              <Button size="lg" variant="secondary" className="w-full" icon={<Plus className="h-5 w-5" />} onClick={() => { window.scrollTo({ top: 0, behavior: 'smooth' }); searchBox.current?.focus({ preventScroll: true }) }}>
                Add another item
              </Button>
              {perms.choose_basis && <BasisChoice value={basis} onChange={setPicked} />}
              <button type="button" onClick={() => setMore((m) => !m)} aria-expanded={more} className="flex min-h-11 items-center gap-1.5 text-zinc-300">
                <ChevronDown className={cx('h-5 w-5 transition-transform', more && 'rotate-180')} /> Customer, payment and note (optional)
              </button>
              {more && (
                <div className="space-y-4">
                  <PayButtons value={info.pay} onChange={(pay) => setInfo({ ...info, pay })} />
                  <div className="grid grid-cols-2 gap-4">
                    <Field label="Customer name"><Input value={info.name} onChange={(e) => setInfo({ ...info, name: e.target.value })} /></Field>
                    <Field label="Phone"><Input type="tel" value={info.phone} onChange={(e) => setInfo({ ...info, phone: e.target.value })} /></Field>
                    <Field label="City"><Input value={info.city} onChange={(e) => setInfo({ ...info, city: e.target.value })} /></Field>
                    <Field label="Bill number"><Input value={info.bill_no} onChange={(e) => setInfo({ ...info, bill_no: e.target.value })} /></Field>
                  </div>
                  <Field label="Note"><Input value={info.note} onChange={(e) => setInfo({ ...info, note: e.target.value })} /></Field>
                </div>
              )}
              {settings?.gst_enabled && <Toggle checked={info.gst} onChange={(gst) => setInfo({ ...info, gst })} label={`Prices include GST (${Number(settings.gst_rate)}%)`} />}
              {error && <Alert>{error}</Alert>}
            </div>
          </Card>
          <div className="fixed inset-x-0 bottom-[calc(5.25rem+env(safe-area-inset-bottom))] z-20 px-3 lg:bottom-5 lg:pl-67">
            <div className="mx-auto flex max-w-3xl items-center gap-3 rounded-2xl bg-zinc-800 py-2.5 pr-2.5 pl-4 shadow-2xl shadow-black/70 ring-1 ring-white/15">
              <div className="min-w-0 flex-1 leading-tight">
                <p className="tabular text-2xl font-extrabold">{formatINR(billTotal, true)}</p>
                {perms.own_profit ? <Profit profit={billGain.profit} cost={billGain.cost} className="text-sm" /> : <p className="text-sm text-zinc-400">{bill.length} item{bill.length === 1 ? '' : 's'}</p>}
              </div>
              <Button size="lg" className="h-14 px-7 text-lg" loading={saving} onClick={save}>Save sale</Button>
            </div>
          </div>
        </>
      )}

      <Card className="mt-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-white/[0.06] px-4 py-3 sm:px-5">
          <h2 className="font-semibold">{date === todayISO() ? 'Sold today' : `Sold on ${formatDate(date)}`}</h2>
          {!!sales?.length && (
            <span className="tabular"><b>{formatINR(dayTotal, true)}</b>{perms.own_profit && <> · profit <Profit profit={dayGain.profit} cost={dayGain.cost} /></>}</span>
          )}
        </div>
        {sales === null ? (
          <div className="flex justify-center py-10"><Spinner /></div>
        ) : sales.length === 0 ? (
          <EmptyState icon={<ReceiptIndianRupee className="h-6 w-6" />} title="Nothing sold yet">Search a model above to enter a sale.</EmptyState>
        ) : (
          <ul className="divide-y divide-white/[0.06]">
            {sales.map((s) => (
              <li key={s.id} className="flex items-center gap-3 px-4 py-3 sm:px-5">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold break-words">{s.model_no} {s.is_return && <Badge tone="amber">Return</Badge>}</p>
                  <p className="tabular text-sm text-zinc-400">
                    {[`${s.quantity} × ${formatINR(s.unit_price, true)}`, !fixedShop && s.location_name, payLabel(s.payment_mode), s.customer_name, s.bill_no && `Bill ${s.bill_no}`].filter(Boolean).join(' · ')}
                  </p>
                </div>
                <div className="text-right">
                  <p className="tabular text-lg font-semibold">{formatINR((s.is_return ? -1 : 1) * Number(s.amount), true)}</p>
                  {perms.own_profit && <Profit profit={s.profit} cost={s.cost} className="text-sm" />}
                </div>
                {s.can_edit && <IconButton label="Change this sale" className="h-11 w-11" onClick={() => setEditing(s)}><Pencil className="h-4 w-4" /></IconButton>}
              </li>
            ))}
          </ul>
        )}
      </Card>
      <EditSale sale={editing} locations={locations} fixedShop={fixedShop} onClose={() => setEditing(null)} onDone={() => { setEditing(null); loadSales() }} />
    </div>
  )
}
