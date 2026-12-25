import * as XLSX from '@e965/xlsx'
import { ChartNoAxesColumnIncreasing, Download, Printer, Search } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Profit } from '../components/Profit'
import { useToast } from '../components/Toast'
import { Alert, Badge, Button, Card, EmptyState, Field, Input, Segmented, Select, Spinner, cx } from '../components/ui'
import { useAuth } from '../lib/auth'
import { errorText, fetchAll, fetchLocations, pickShop, type Location } from '../lib/data'
import { addDays, formatDate, formatINR, formatNumber, formatPct, profitPct, todayISO } from '../lib/format'
import { supabase } from '../lib/supabase'

type Basis = 'seller' | 'landing' | 'wholesale'
type View = 'product' | 'day' | 'location' | 'user' | 'lines'
interface Totals { lines: number; pieces: number; amount: number; net_amount: number; cost: number; profit: number; missing_lines: number; real_cost: number; real_profit: number; real_missing: number; margin: number; margin_cost: number; margin_lines: number }
interface Group extends Totals { group_key: string; group_label: string }
interface SaleLine {
  id: string; sale_date: string; location_name: string | null; model_no: string; product_name: string | null; bill_no: string | null
  customer_name: string | null; customer_city: string | null; pieces: number; unit_price: number; net_amount: number; cost: number | null; profit: number | null; entered_by: string | null
  customer_phone: string | null; payment_mode: string | null; profit_basis: 'landing' | 'wholesale'; real_cost: number | null; real_profit: number | null; margin: number | null
}

const PERIODS = [['today', 'Today'], ['yesterday', 'Yesterday'], ['week', 'Last 7 days'], ['month', 'This month'], ['last', 'Last month'], ['custom', 'Choose dates']] as const
type Period = (typeof PERIODS)[number][0]
function range(p: Period): [string, string] {
  const t = todayISO()
  const first = `${t.slice(0, 8)}01`
  if (p === 'yesterday') return [addDays(t, -1), addDays(t, -1)]
  if (p === 'week') return [addDays(t, -6), t]
  if (p === 'month') return [first, t]
  if (p === 'last') {
    const end = addDays(first, -1)
    return [`${end.slice(0, 8)}01`, end]
  }
  return [t, t]
}
const pct1 = (profit: number | null, cost: number | null) => {
  const v = profitPct(profit, cost)
  return v === null ? null : Math.round(v * 10) / 10
}

// ------------------------------------------------------------------ profit made
function Made({ locations }: { locations: Location[] }) {
  const { perms } = useAuth()
  const toast = useToast()
  const [params] = useSearchParams()
  const start: Period = PERIODS.find(([k]) => k === params.get('period'))?.[0] ?? 'today'
  const [period, setPeriod] = useState<Period>(start)
  const [[from, to], setDates] = useState(range(start))
  const [shop, setShop] = useState('')
  const [basis, setBasis] = useState<Basis>('seller')
  const [user, setUser] = useState('')
  const [users, setUsers] = useState<{ id: string; full_name: string; login: string | null }[]>([])
  useEffect(() => {
    supabase!.from('profiles').select('id, full_name, login').order('full_name').then(({ data }) => setUsers(data ?? []))
  }, [])
  const [view, setView] = useState<View>('product')
  const [totals, setTotals] = useState<Totals | null>(null)
  const [rows, setRows] = useState<Group[]>([])
  const [lines, setLines] = useState<SaleLine[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [version, setVersion] = useState(0)
  const [exporting, setExporting] = useState(false)

  const args = useMemo(() => ({ p_from: from, p_to: to, p_location_id: shop || null, p_basis: basis, p_user_id: user || null }), [from, to, shop, basis, user])
  const getLines = useCallback(() => fetchAll<SaleLine>((a, b) => supabase!.rpc('report_lines', args).range(a, b)), [args])
  const getGroups = useCallback((g: string) => fetchAll<Group>((a, b) => supabase!.rpc('report_grouped', { ...args, p_group: g }).range(a, b)), [args])

  useEffect(() => {
    let alive = true
    setLoading(true)
    setError(null)
    async function load() {
      const [t, r] = await Promise.all([supabase!.rpc('report_totals', args), view === 'lines' ? getLines() : getGroups(view)])
      if (t.error) throw t.error
      if (!alive) return
      setTotals((t.data as Totals[])[0] ?? null)
      if (view === 'lines') setLines(r as SaleLine[])
      else setRows((r as Group[]).sort((a, b) => (view === 'day' ? b.group_key.localeCompare(a.group_key) : Number(b.profit) - Number(a.profit))))
    }
    load().catch((e) => alive && setError(errorText(e))).finally(() => alive && setLoading(false))
    return () => {
      alive = false
    }
  }, [args, view, version, getLines, getGroups])

  async function fillMissing() {
    const { data, error } = await supabase!.rpc('refresh_missing_sale_costs')
    if (error) return toast.error(errorText(error))
    if (data) toast.success(`Cost filled in ${data} sale${data === 1 ? '' : 's'}`)
    else toast.error('These items still have no cost price. Fill it in “Uploads & prices” first.')
    setVersion((v) => v + 1)
  }

  async function excel() {
    setExporting(true)
    try {
      const [item, day, place, person, all] = await Promise.all([getGroups('product'), getGroups('day'), getGroups('location'), getGroups('user'), getLines()])
      const wb = XLSX.utils.book_new()
      const sheet = (name: string, data: (string | number | null)[][], widths: number[]) => {
        const ws = XLSX.utils.aoa_to_sheet(data)
        ws['!cols'] = widths.map((wch) => ({ wch }))
        XLSX.utils.book_append_sheet(wb, ws, name)
      }
      const group = (name: string, first: string, gs: Group[]) =>
        sheet(name, [[first, 'Pieces', 'Sales ₹', 'Cost ₹', 'Profit ₹', 'Profit %', 'Sales without cost', 'Real profit ₹', 'Wholesale margin ₹'], ...gs.map((g) => [g.group_label, Number(g.pieces), Number(g.net_amount), Number(g.cost), Number(g.profit), pct1(g.profit, g.cost), Number(g.missing_lines), Number(g.real_profit), Number(g.margin)])], [34, 9, 14, 14, 14, 10, 18, 14, 18])
      const t = totals!
      sheet('Summary', [['From', formatDate(from)], ['To', formatDate(to)], ['Shop', shopName], ['User', userName], ['Profit counted on', basisText], [], ['Sales ₹', Number(t.net_amount)], ['Cost ₹', Number(t.cost)], ['Profit ₹', Number(t.profit)], ['Profit %', pct1(t.profit, t.cost)], ['Real profit ₹ (on landing)', Number(t.real_profit)], ['Real profit %', pct1(t.real_profit, t.real_cost)], ['Wholesale margin ₹', Number(t.margin)], ['Pieces', Number(t.pieces)], ['Sales without cost', Number(t.missing_lines)]], [22, 24])
      group('By item', 'Item', item)
      group('By day', 'Date', day)
      group('By shop', 'Shop', place)
      group('By user', 'User', person)
      sheet('All sales', [['Date', 'Shop', 'Model', 'Name', 'Pieces', 'Price each ₹', 'Sales ₹', 'Cost ₹', 'Profit ₹', 'Profit %', 'Bill', 'Customer', 'City', 'Entered by', 'Basis', 'Real profit ₹', 'Wholesale margin ₹', 'Phone', 'Payment'],
        ...all.map((l) => [formatDate(l.sale_date), l.location_name, l.model_no, l.product_name, Number(l.pieces), Number(l.unit_price), Number(l.net_amount), l.cost === null ? null : Number(l.cost), l.profit === null ? null : Number(l.profit), pct1(l.profit, l.cost), l.bill_no, l.customer_name, l.customer_city, l.entered_by, l.profit_basis, l.real_profit === null ? null : Number(l.real_profit), l.margin === null ? null : Number(l.margin), l.customer_phone, l.payment_mode])],
        [12, 14, 22, 24, 8, 13, 13, 13, 13, 9, 10, 18, 14, 16, 11, 14, 18, 14, 10])
      XLSX.writeFile(wb, `FL-Lights-profit-${from}-to-${to}.xlsx`)
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setExporting(false)
    }
  }

  const shopName = shop ? (locations.find((l) => l.id === shop)?.name ?? '') : 'All shops'
  const u1 = users.find((x) => x.id === user)
  const userName = u1 ? u1.full_name || u1.login || '' : 'Everyone'
  const basisText = basis === 'seller' ? 'Each user’s basis' : basis === 'landing' ? 'Landing price' : 'Wholesale price'
  const dates = from === to ? formatDate(from) : `${formatDate(from)} to ${formatDate(to)}`
  const list = view === 'lines'
    ? lines.map((l) => ({ key: l.id, title: l.model_no, sub: `${formatDate(l.sale_date)} · ${l.location_name ?? ''}${l.customer_name ? ` · ${l.customer_name}` : ''}${l.customer_city ? ` · ${l.customer_city}` : ''}${l.entered_by && users.length > 1 ? ` · by ${l.entered_by}` : ''}`, pieces: l.pieces, sales: l.net_amount, cost: l.cost, profit: l.profit, missing: 0, real: l.real_profit, realCost: l.real_cost, margin: l.margin }))
    : rows.map((g) => ({ key: g.group_key, title: g.group_label, sub: '', pieces: g.pieces, sales: g.net_amount, cost: g.cost, profit: Number(g.missing_lines) === Number(g.lines) ? null : g.profit, missing: Number(g.missing_lines), real: Number(g.real_missing) === Number(g.lines) ? null : g.real_profit, realCost: g.real_cost, margin: Number(g.margin) || null }))
  // the second figure only says something new when it isn't already the main one
  const showReal = perms.landing && !!totals && basis !== 'landing' && (basis === 'wholesale' || Number(totals.margin_lines) > 0)
  const pct = totals ? profitPct(totals.profit, totals.cost) : null

  return (
    <>
      <div className="print:hidden">
        <div className="-mx-4 mb-3 flex gap-2 overflow-x-auto px-4 py-1 sm:mx-0 sm:flex-wrap sm:px-0">
          {PERIODS.map(([k, label]) => (
            <button key={k} onClick={() => { setPeriod(k); if (k !== 'custom') setDates(range(k)) }} className={cx('h-11 shrink-0 rounded-full px-4 font-medium ring-1', period === k ? 'bg-brand-500 text-white ring-brand-500' : 'bg-zinc-900 text-zinc-300 ring-white/10 hover:bg-zinc-800')}>
              {label}
            </button>
          ))}
        </div>
        {period === 'custom' && (
          <div className="mb-3 grid grid-cols-2 gap-3 sm:max-w-md">
            <Field label="From"><Input type="date" value={from} max={to} onChange={(e) => e.target.value && setDates([e.target.value, to])} /></Field>
            <Field label="To"><Input type="date" value={to} min={from} max={todayISO()} onChange={(e) => e.target.value && setDates([from, e.target.value])} /></Field>
          </div>
        )}
        <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
          <Field label="Shop">
            <Select value={shop} onChange={(e) => setShop(e.target.value)}>
              <option value="">All shops</option>
              {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </Select>
          </Field>
          {users.length > 1 && (
            <Field label="User">
              <Select value={user} onChange={(e) => setUser(e.target.value)}>
                <option value="">Everyone</option>
                {users.map((u) => <option key={u.id} value={u.id}>{u.full_name || u.login}</option>)}
              </Select>
            </Field>
          )}
          <div className="col-span-2 sm:col-span-1"><Field label="Profit counted on">
            <Select value={basis} onChange={(e) => setBasis(e.target.value as Basis)}>
              <option value="seller">Each user’s basis</option>
              <option value="landing">Landing price</option>
              <option value="wholesale">Wholesale price</option>
            </Select>
          </Field></div>
        </div>

        {error && <div className="mb-4"><Alert>{error}</Alert></div>}
        <Card className={cx('mb-4 p-5 transition-opacity sm:p-6', loading && 'opacity-60')}>
          <p className="text-zinc-400">Profit · {dates} · {shopName}{user && ` · ${userName}`}</p>
          <p className={cx('tabular mt-1 flex flex-wrap items-baseline gap-x-4 font-extrabold tracking-tight', totals && Number(totals.profit) < 0 ? 'text-brand-400' : 'text-emerald-300')}>
            <span className="text-5xl">{totals ? formatINR(totals.profit, true) : '…'}</span>
            {pct !== null && <span className="text-3xl">{formatPct(pct)}</span>}
          </p>
          {totals && (
            <dl className="mt-4 grid grid-cols-3 gap-3 border-t border-white/[0.07] pt-4">
              {[['Sales', formatINR(totals.net_amount, true)], ['Cost', formatINR(totals.cost, true)], ['Pieces', formatNumber(totals.pieces)]].map(([k, v]) => (
                <div key={k} className="min-w-0"><dt className="text-sm text-zinc-400">{k}</dt><dd className="tabular text-lg font-semibold sm:text-xl">{v}</dd></div>
              ))}
            </dl>
          )}
          {totals && showReal && (
            <div className="mt-4 grid gap-3 border-t border-white/[0.07] pt-4 sm:grid-cols-2">
              <div>
                <p className="text-sm text-zinc-400">Your real profit (selling − landing)</p>
                <Profit profit={totals.real_profit} cost={totals.real_cost} className="text-2xl" />
                {Number(totals.real_missing) > 0 && <p className="text-sm text-amber-300">{totals.real_missing} without landing, not counted</p>}
              </div>
              {Number(totals.margin_lines) > 0 && (
                <div>
                  <p className="text-sm text-zinc-400">Your wholesale margin (wholesale − landing)</p>
                  <Profit profit={totals.margin} cost={totals.margin_cost} className="text-2xl" />
                </div>
              )}
            </div>
          )}
          <p className="mt-3 text-sm text-zinc-500">% is profit on cost: bought at ₹100, sold at ₹140 is 40%.</p>
        </Card>

        {!!totals && Number(totals.missing_lines) > 0 && (
          <div className="mb-4">
            <Alert tone="amber">
              <span className="flex flex-wrap items-center justify-between gap-3">
                {formatNumber(totals.missing_lines)} sold item{Number(totals.missing_lines) === 1 ? ' has' : 's have'} no cost price, so {Number(totals.missing_lines) === 1 ? 'it is' : 'they are'} not in the profit.
                {perms.manage && <Button size="sm" variant="secondary" onClick={fillMissing}>Fill missing costs</Button>}
              </span>
            </Alert>
          </div>
        )}

        <Segmented value={view} onChange={setView} options={[{ value: 'product', label: 'Items' }, { value: 'day', label: 'Days' }, { value: 'location', label: 'Shops' }, { value: 'user', label: 'Users' }, { value: 'lines', label: 'Sales' }]} />
        <Card className={cx('mt-3 transition-opacity', loading && 'opacity-60')}>
          {loading && !totals ? (
            <div className="flex justify-center py-14"><Spinner /></div>
          ) : list.length === 0 ? (
            <EmptyState icon={<ChartNoAxesColumnIncreasing className="h-6 w-6" />} title="No sales in these dates">
              Enter sales on the <Link to="/sales" className="text-brand-400">Sell</Link> page and the profit shows here.
            </EmptyState>
          ) : (
            <ul className="divide-y divide-white/[0.06]">
              {list.slice(0, 300).map((r) => (
                <li key={r.key} className="flex items-center justify-between gap-4 px-4 py-3.5 sm:px-5">
                  <div className="min-w-0">
                    <p className="font-semibold break-words">{r.title} {r.missing > 0 && r.profit !== null && <Badge tone="amber">{r.missing} without cost</Badge>}</p>
                    <p className="tabular text-sm text-zinc-400">{r.sub ? `${r.sub} · ` : ''}{formatNumber(r.pieces)} pcs · sold {formatINR(r.sales, true)}</p>
                  </div>
                  <div className="shrink-0 text-right">
                    <Profit profit={r.profit} cost={r.cost} className="text-lg" />
                    {showReal && <p className="text-sm text-zinc-400">real <Profit profit={r.real} cost={r.realCost} /></p>}
                    {showReal && r.margin !== null && <p className="tabular text-sm text-zinc-400">margin {formatINR(r.margin, true)}</p>}
                  </div>
                </li>
              ))}
            </ul>
          )}
          {list.length > 300 && <p className="border-t border-white/[0.06] p-3 text-center text-sm text-zinc-400">Showing 300 of {formatNumber(list.length)}. The Excel has all of them.</p>}
        </Card>
        {list.length > 0 && (
          <div className="mt-4 grid grid-cols-2 gap-3 sm:flex">
            <Button size="lg" variant="secondary" loading={exporting} icon={<Download className="h-5 w-5" />} onClick={excel}>Excel</Button>
            <Button size="lg" variant="secondary" icon={<Printer className="h-5 w-5" />} onClick={() => window.print()}>Print / PDF</Button>
          </div>
        )}
      </div>

      {/* what goes on paper */}
      <div className="hidden bg-white text-black print:block">
        <h1 className="text-2xl font-bold">FL Lights · Profit</h1>
        <p>{dates} · {shopName}{user && ` · ${userName}`} · counted on: {basisText}</p>
        {totals && <p className="my-3 text-lg"><b>Profit {formatINR(totals.profit, true)} ({formatPct(pct)})</b> · Sales {formatINR(totals.net_amount, true)} · Cost {formatINR(totals.cost, true)}{Number(totals.missing_lines) > 0 && ` · ${totals.missing_lines} without cost, not counted`}</p>}
        <table className="tabular w-full border-collapse text-left">
          <thead><tr>{['', 'Pieces', 'Sales', 'Cost', 'Profit', '%'].map((h, i) => <th key={h} className={cx('border-b-2 border-black py-1', i > 0 && 'text-right')}>{h}</th>)}</tr></thead>
          <tbody>
            {list.map((r) => (
              <tr key={r.key} className="break-inside-avoid border-b border-zinc-300">
                <td className="py-1 pr-2">{r.title}{r.sub && <span className="block text-zinc-600">{r.sub}</span>}</td>
                {[formatNumber(r.pieces), formatINR(r.sales, true), r.profit === null ? 'missing' : formatINR(r.cost, true), formatINR(r.profit, true), formatPct(profitPct(r.profit, r.cost))].map((v, i) => <td key={i} className="py-1 pl-2 text-right">{v}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}

// ------------------------------------------------------------------ profit on each item
interface LotRow { id: string; product_id: string; model_no: string; product_name: string | null; batch_date: string; created_at: string; landing_cost_per_piece: number | null; wholesale_price_per_piece: number | null; stock_pieces: number }

function PerItem({ locations }: { locations: Location[] }) {
  const { profile } = useAuth()
  const [lots, setLots] = useState<LotRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [shop, setShop] = useState('')
  const [q, setQ] = useState('')
  const [sort, setSort] = useState<'high' | 'low' | 'money' | 'model'>('high')

  useEffect(() => setShop(pickShop(locations, profile?.default_location_id)), [locations, profile?.default_location_id])
  useEffect(() => {
    fetchAll<LotRow>((a, b) =>
      supabase!.from('lots_v').select('id, product_id, model_no, product_name, batch_date, created_at, landing_cost_per_piece, wholesale_price_per_piece, stock_pieces').is('archived_at', null).order('batch_date', { ascending: false }).order('created_at', { ascending: false }).order('id').range(a, b),
    ).then(setLots, (e) => {
      setError(errorText(e))
      setLots([])
    })
  }, [])

  const place = locations.find((l) => l.id === shop)
  const items = useMemo(() => {
    const m = new Map<string, { lot: LotRow; stock: number }>() // newest purchase of each item
    for (const l of lots ?? []) {
      const x = m.get(l.product_id)
      if (x) x.stock += Number(l.stock_pieces)
      else m.set(l.product_id, { lot: l, stock: Number(l.stock_pieces) })
    }
    const nn = (v: number | null) => (v === null ? null : Number(v))
    const key = q.replace(/[\s\-_./\\]+/g, '').toUpperCase()
    const out = [...m.values()]
      .filter(({ lot }) => !key || lot.model_no.replace(/[\s\-_./\\]+/g, '').toUpperCase().includes(key) || (lot.product_name ?? '').toLowerCase().includes(q.trim().toLowerCase()))
      .map(({ lot, stock }) => {
        const landing = nn(lot.landing_cost_per_piece)
        const wholesale = nn(lot.wholesale_price_per_piece)
        const base = place?.profit_basis === 'wholesale' ? wholesale : landing
        const final = place && base !== null ? Math.round(base * (1 + Number(place.final_markup_pct) / 100)) : null
        const gain = landing !== null && wholesale !== null ? wholesale - landing : null
        return { lot, stock, landing, wholesale, base, final, gain, pct: profitPct(gain, landing) }
      })
    const by = (v: number | null, dir: 1 | -1) => (v === null ? Infinity : v * dir)
    return out.sort((a, b) =>
      sort === 'model' ? a.lot.model_no.localeCompare(b.lot.model_no)
        : sort === 'money' ? by(a.gain, -1) - by(b.gain, -1) || 0
          : by(a.pct, sort === 'high' ? -1 : 1) - by(b.pct, sort === 'high' ? -1 : 1) || 0)
  }, [lots, q, sort, place])
  const worth = useMemo(() => {
    let cost = 0
    let gain = 0
    for (const l of lots ?? []) {
      if (l.landing_cost_per_piece === null || l.wholesale_price_per_piece === null || Number(l.stock_pieces) <= 0) continue
      cost += Number(l.stock_pieces) * Number(l.landing_cost_per_piece)
      gain += Number(l.stock_pieces) * (Number(l.wholesale_price_per_piece) - Number(l.landing_cost_per_piece))
    }
    return { cost, gain }
  }, [lots])

  if (!lots) return <div className="flex justify-center py-14"><Spinner /></div>
  return (
    <>
      {error && <div className="mb-4"><Alert>{error}</Alert></div>}
      <Card className="mb-4 grid gap-4 p-5 sm:grid-cols-2">
        <div><p className="text-zinc-400">Your stock cost you (landing)</p><p className="tabular text-3xl font-bold">{formatINR(worth.cost, true)}</p></div>
        <div><p className="text-zinc-400">Profit if all of it sells at wholesale</p><Profit profit={worth.gain} cost={worth.cost} className="text-3xl font-bold" /></div>
      </Card>
      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-[1fr_12rem_12rem]">
        <div className="relative col-span-2 self-end sm:col-span-1">
          <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-zinc-500" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search model or name" className="pl-12" aria-label="Search model or name" />
        </div>
        <Field label="Final price of">
          <Select value={shop} onChange={(e) => setShop(e.target.value)}>{locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</Select>
        </Field>
        <Field label="Show first">
          <Select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}>
            <option value="high">Highest %</option>
            <option value="low">Lowest %</option>
            <option value="money">Most ₹ profit</option>
            <option value="model">Model A to Z</option>
          </Select>
        </Field>
      </div>
      <Card>
        {items.length === 0 ? (
          <EmptyState icon={<Search className="h-6 w-6" />} title="No items">Upload an Excel to see the profit on each item.</EmptyState>
        ) : (
          <ul className="divide-y divide-white/[0.06]">
            {items.slice(0, 300).map(({ lot, stock, landing, wholesale, base, final, gain }) => (
              <li key={lot.product_id}>
                <Link to={`/products/${lot.product_id}`} className="block px-4 py-4 hover:bg-white/[0.03] sm:px-5">
                  <p className="flex items-baseline justify-between gap-3">
                    <span className="min-w-0 text-lg font-semibold break-words">{lot.model_no}{lot.product_name && <span className="ml-2 text-sm font-normal text-zinc-400">{lot.product_name}</span>}</span>
                    <span className="tabular shrink-0 text-sm text-zinc-400"><b className="text-lg text-white">{formatNumber(stock)}</b> in stock</span>
                  </p>
                  <dl className="mt-2 grid grid-cols-3 gap-2 text-sm">
                    <div><dt className="text-zinc-400">Landing</dt><dd className="tabular text-base font-semibold">{landing === null ? <span className="text-amber-300">missing</span> : formatINR(landing, true)}</dd></div>
                    <div>
                      <dt className="text-zinc-400">Wholesale</dt>
                      <dd className="tabular text-base font-semibold">{wholesale === null ? <span className="text-amber-300">missing</span> : formatINR(wholesale, true)}</dd>
                      {gain !== null && <dd><Profit profit={gain} cost={landing} stack /></dd>}
                    </div>
                    <div>
                      <dt className="text-zinc-400">Final price</dt>
                      <dd className="tabular text-base font-semibold">{formatINR(final, true)}</dd>
                      {final !== null && base !== null && <dd><Profit profit={final - base} cost={base} stack /></dd>}
                    </div>
                  </dl>
                </Link>
              </li>
            ))}
          </ul>
        )}
        {items.length > 300 && <p className="border-t border-white/[0.06] p-3 text-center text-sm text-zinc-400">Showing 300 of {formatNumber(items.length)}. Search to find others.</p>}
      </Card>
    </>
  )
}

export default function ReportsPage() {
  const { perms } = useAuth()
  const [tab, setTab] = useState<'made' | 'items'>('made')
  const [locations, setLocations] = useState<Location[]>([])
  useEffect(() => {
    fetchLocations(true).then(setLocations)
  }, [])
  return (
    <div className="animate-fade-up mx-auto max-w-4xl print:max-w-none">
      <h1 className="mb-4 hidden text-2xl font-semibold tracking-tight lg:block print:hidden">Profit</h1>
      {perms.manage && (
        <div className="mb-5 print:hidden">
          <Segmented value={tab} onChange={setTab} options={[{ value: 'made', label: 'Profit made' }, { value: 'items', label: 'Profit on each item' }]} />
        </div>
      )}
      {tab === 'made' ? <Made locations={locations} /> : <PerItem locations={locations} />}
    </div>
  )
}
