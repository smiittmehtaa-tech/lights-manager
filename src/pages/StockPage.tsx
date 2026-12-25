import { ArrowRightLeft, ListChecks, Minus, Pencil, Plus, Search, Ship, Store, Trash2, Warehouse } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { DeleteItemsModal, SelectBar, type Picked } from '../components/DeleteItems'
import { EditStockModal } from '../components/EditStockModal'
import { ItemSearch } from '../components/ItemSearch'
import { ProductPhoto } from '../components/ProductPhoto'
import { useToast } from '../components/Toast'
import { Alert, Badge, Button, Card, EmptyState, Field, IconButton, Input, Modal, Select, Spinner, cx } from '../components/ui'
import { useAuth } from '../lib/auth'
import { errorText, fetchLocations, toggled, type Location } from '../lib/data'
import { formatDate, formatNumber, todayISO } from '../lib/format'
import { supabase } from '../lib/supabase'

interface StockItem {
  lot_id: string
  product_id: string
  model_no: string
  product_name: string | null
  category: string | null
  photo_path: string | null
  photo_url: string | null
  lot_label: string
  location_id: string
  location_name: string
  qty_pieces: number
  pcs_per_set: number
}

function MoveModal({ open, from: initialFrom, locations, onClose, onDone }: { open: boolean; from: string; locations: Location[]; onClose: () => void; onDone: () => void }) {
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [date, setDate] = useState(todayISO())
  const [notes, setNotes] = useState('')
  const [q, setQ] = useState('')
  const [found, setFound] = useState<StockItem[]>([])
  const [picked, setPicked] = useState<{ item: StockItem; qty: string }[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setFrom(initialFrom)
    setTo('')
    setDate(todayISO())
    setNotes('')
    setQ('')
    setPicked([])
    setError(null)
  }, [open, initialFrom])

  useEffect(() => {
    if (!open || !from || !q.trim()) return setFound([])
    let alive = true
    const t = setTimeout(async () => {
      const { data } = await supabase!.rpc('stock_list', { p_location_id: from, p_query: q.trim() })
      if (alive) setFound(((data as StockItem[]) ?? []).filter((x) => x.qty_pieces > 0).slice(0, 8))
    }, 250)
    return () => {
      alive = false
      clearTimeout(t)
    }
  }, [open, from, q])

  async function save() {
    if (!from || !to) return setError('Choose both places.')
    if (from === to) return setError('Choose two different places.')
    if (!picked.length) return setError('Add at least one item.')
    for (const p of picked) {
      const n = Math.round(Number(p.qty))
      if (!(n > 0)) return setError(`Type the pieces for ${p.item.model_no}.`)
      if (n > p.item.qty_pieces) return setError(`${p.item.model_no}: only ${p.item.qty_pieces} pcs at ${p.item.location_name}.`)
    }
    setBusy(true)
    const { error } = await supabase!.rpc('record_transfer', {
      p_from: from,
      p_to: to,
      p_date: date,
      p_notes: notes,
      p_items: picked.map((p) => ({ lot_id: p.item.lot_id, qty_pieces: Math.round(Number(p.qty)) })),
    })
    setBusy(false)
    if (error) return setError(errorText(error))
    onDone()
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title="Move goods"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button loading={busy} onClick={save} disabled={!picked.length}>Move {picked.length ? `${picked.length} item${picked.length === 1 ? '' : 's'}` : ''}</Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="From">
            <Select value={from} onChange={(e) => { setFrom(e.target.value); setPicked([]) }}>
              <option value="">Choose…</option>
              {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </Select>
          </Field>
          <Field label="To">
            <Select value={to} onChange={(e) => setTo(e.target.value)}>
              <option value="">Choose…</option>
              {locations.filter((l) => l.id !== from).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </Select>
          </Field>
          <Field label="Date"><Input type="date" value={date} max={todayISO()} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label="Note (optional)"><Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Tempo, challan 45" /></Field>
        </div>

        {from && (
          <div>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Type model number to add" className="pl-9" autoCapitalize="characters" />
            </div>
            {found.length > 0 && (
              <ul className="mt-2 divide-y divide-white/[0.05] rounded-xl ring-1 ring-white/10">
                {found.map((f) => {
                  const already = picked.some((p) => p.item.lot_id === f.lot_id)
                  return (
                    <li key={f.lot_id}>
                      <button
                        disabled={already}
                        onClick={() => {
                          setPicked((p) => [...p, { item: f, qty: '' }])
                          setQ('')
                        }}
                        className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-white/[0.04] disabled:opacity-40"
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block font-medium">{f.model_no}</span>
                          <span className="block truncate text-xs text-zinc-500">{f.lot_label}</span>
                        </span>
                        <span className="tabular text-sm text-zinc-300">{formatNumber(f.qty_pieces)} pcs</span>
                        <Plus className="h-4 w-4 text-brand-400" />
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        )}

        {picked.length > 0 && (
          <ul className="space-y-2">
            {picked.map((p, i) => (
              <li key={p.item.lot_id} className="flex items-center gap-3 rounded-xl bg-white/[0.04] px-3 py-2">
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{p.item.model_no}</span>
                  <span className="block truncate text-xs text-zinc-500">has {formatNumber(p.item.qty_pieces)} pcs · {p.item.lot_label}</span>
                </span>
                <Input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  placeholder="pcs"
                  value={p.qty}
                  onChange={(e) => setPicked((ps) => ps.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)))}
                  className="w-24 text-right"
                />
                <IconButton label="Remove" onClick={() => setPicked((ps) => ps.filter((_, j) => j !== i))}><Minus className="h-4 w-4" /></IconButton>
              </li>
            ))}
          </ul>
        )}
        {error && <Alert>{error}</Alert>}
      </div>
    </Modal>
  )
}

interface Transfer {
  id: string
  transfer_date: string
  notes: string | null
  from: { name: string } | null
  to: { name: string } | null
  stock_transfer_items: { qty_pieces: number }[]
}

export default function StockPage() {
  const { perms } = useAuth()
  const toast = useToast()
  const [params, setParams] = useSearchParams()
  const place = params.get('place') ?? ''
  const [locations, setLocations] = useState<Location[]>([])
  const [q, setQ] = useState('')
  const [items, setItems] = useState<StockItem[] | null>(null)
  const [moving, setMoving] = useState(false)
  const [editing, setEditing] = useState<{ product_id: string; model_no: string } | null>(null)
  const [ticked, setTicked] = useState<Set<string> | null>(null) // selecting several
  const [deleting, setDeleting] = useState<Picked[]>([])
  const [incoming, setIncoming] = useState<{ id: string; batch_date: string; expected_date: string | null; file_name: string | null; purchase_lots: { count: number }[] }[]>([])
  const [transfers, setTransfers] = useState<Transfer[]>([])

  useEffect(() => {
    fetchLocations(true).then(setLocations)
  }, [])

  const load = useCallback(async () => {
    const { data, error } = await supabase!.rpc('stock_list', { p_location_id: place || null, p_query: q.trim() || null })
    if (error) toast.error(errorText(error))
    setItems((data as StockItem[]) ?? [])
  }, [place, q, toast])
  useEffect(() => {
    setTicked((t) => (t ? new Set() : t)) // never delete something that is no longer on the screen
    const t = setTimeout(load, 250)
    return () => clearTimeout(t)
  }, [load])

  const loadOwner = useCallback(async () => {
    if (!perms.manage) return
    const [inc, tr] = await Promise.all([
      supabase!.from('import_batches').select('id, batch_date, expected_date, file_name, purchase_lots(count)').eq('status', 'incoming').order('expected_date', { nullsFirst: false }),
      supabase!
        .from('stock_transfers')
        .select('id, transfer_date, notes, from:locations!stock_transfers_from_location_id_fkey(name), to:locations!stock_transfers_to_location_id_fkey(name), stock_transfer_items(qty_pieces)')
        .order('transfer_date', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(10),
    ])
    setIncoming((inc.data as never) ?? [])
    setTransfers((tr.data as never) ?? [])
  }, [perms.manage])
  useEffect(() => {
    loadOwner()
  }, [loadOwner])

  // group rows by product so one model shows once with all its places
  const groups = useMemo(() => {
    const m = new Map<string, { first: StockItem; rows: StockItem[]; total: number }>()
    for (const it of items ?? []) {
      const g = m.get(it.product_id)
      if (g) {
        g.rows.push(it)
        g.total += it.qty_pieces
      } else m.set(it.product_id, { first: it, rows: [it], total: it.qty_pieces })
    }
    return [...m.values()]
  }, [items])
  const shown = groups.slice(0, 300)
  const totalPcs = groups.reduce((s, g) => s + g.total, 0)

  async function undoTransfer(id: string) {
    if (!confirm('Undo this movement? The goods go back to where they came from.')) return
    const { error } = await supabase!.rpc('delete_transfer', { p_id: id })
    if (error) return toast.error(errorText(error))
    toast.success('Movement undone')
    load()
    loadOwner()
  }

  return (
    <div className="animate-fade-up">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Stock</h1>
          <p className="mt-1 text-zinc-400">{items ? `${formatNumber(groups.length)} items · ${formatNumber(totalPcs)} pieces` : 'What is where'}</p>
        </div>
        <div className="flex gap-2">
          {perms.manage && groups.length > 0 && !ticked && (
            <Button size="lg" variant="secondary" icon={<ListChecks className="h-5 w-5" />} onClick={() => setTicked(new Set())}>Select</Button>
          )}
          {perms.transfer && (
            <Button size="lg" icon={<ArrowRightLeft className="h-5 w-5" />} onClick={() => setMoving(true)}>Move goods</Button>
          )}
        </div>
      </div>

      {/* Place chips */}
      <div className="-mx-4 mb-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0">
        {[{ id: '', name: 'All places', kind: 'all' }, ...locations].map((l) => (
          <button
            key={l.id}
            onClick={() => setParams(l.id ? { place: l.id } : {})}
            className={cx(
              'flex shrink-0 items-center gap-2 rounded-full px-4 py-2.5 text-[15px] font-medium ring-1 transition-colors',
              place === l.id ? 'bg-brand-500 text-white ring-brand-500' : 'bg-zinc-900 text-zinc-300 ring-white/10 hover:bg-zinc-800',
            )}
          >
            {l.kind === 'godown' ? <Warehouse className="h-4 w-4" /> : l.kind === 'all' ? null : <Store className="h-4 w-4" />}
            {l.name}
          </button>
        ))}
      </div>

      <div className="mb-4"><ItemSearch big={false} value={q} onChange={setQ} locationId={place} onPick={(x) => setQ(x.model_no)} onEnter={() => {}} placeholder="Search model or name" /></div>

      <Card>
        {items === null ? (
          <div className="flex justify-center py-14"><Spinner /></div>
        ) : groups.length === 0 ? (
          <EmptyState icon={<Warehouse className="h-6 w-6" />} title={q ? 'No match' : 'No stock here yet'}>
            {q ? 'Try another search.' : perms.manage ? 'Upload an Excel or count the stock to begin.' : ''}
          </EmptyState>
        ) : (
          <ul className="divide-y divide-white/[0.06]">
            {shown.map((g) => {
              const inner = (
                <>
                  <ProductPhoto path={g.first.photo_path} link={g.first.photo_url} className="hidden h-16 w-16 sm:flex" />
                  <div className="min-w-0 flex-1">
                    <p className="text-lg font-semibold">{g.first.model_no}</p>
                    {g.first.product_name && <p className="truncate text-sm text-zinc-400">{g.first.product_name}</p>}
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {g.rows.map((r) => (
                        <span key={r.lot_id + r.location_id} title={r.lot_label} className={cx('rounded-lg px-2 py-0.5 text-xs ring-1', r.qty_pieces < 0 ? 'bg-brand-500/10 text-brand-300 ring-brand-500/30' : 'bg-white/[0.05] text-zinc-300 ring-white/10')}>
                          {place ? r.lot_label.replace(/^.*?\(/, '(') : r.location_name}: <b className="tabular">{formatNumber(r.qty_pieces)}</b>
                        </span>
                      ))}
                    </div>
                  </div>
                  <p className={cx('tabular min-w-12 text-right text-4xl font-bold tracking-tight', g.total <= 0 && 'text-brand-400')}>{formatNumber(g.total)}</p>
                </>
              )
              return (
                <li key={g.first.product_id} className="flex items-center pr-3 sm:pr-4">
                  {ticked ? (
                    <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 py-3.5 pl-4 pr-1 sm:pl-5">
                      <input type="checkbox" checked={ticked.has(g.first.product_id)} onChange={() => setTicked(toggled(ticked, g.first.product_id))} className="h-6 w-6 shrink-0 accent-[#ed1c24]" />
                      {inner}
                    </label>
                  ) : (
                    <>
                      <Link to={`/price?q=${encodeURIComponent(g.first.model_no)}`} className="flex min-w-0 flex-1 items-center gap-3 py-3.5 pl-4 pr-3 hover:bg-white/[0.03] sm:gap-4 sm:pl-5">{inner}</Link>
                      {perms.manage && (
                        <span className="flex shrink-0 gap-1.5">
                          <IconButton label={`Edit stock of ${g.first.model_no}`} className="h-12 w-11 bg-white/[0.06] text-white ring-1 ring-white/10" onClick={() => setEditing(g.first)}><Pencil className="h-4 w-4" /></IconButton>
                          <IconButton label={`Delete ${g.first.model_no}`} className="h-12 w-11 bg-white/[0.06] text-brand-300 ring-1 ring-white/10" onClick={() => setDeleting([g.first])}><Trash2 className="h-4 w-4" /></IconButton>
                        </span>
                      )}
                    </>
                  )}
                </li>
              )
            })}
          </ul>
        )}
        {groups.length > 300 && <p className="border-t border-white/[0.06] p-3 text-center text-sm text-zinc-400">Showing 300 — search to find others.</p>}
      </Card>

      {perms.manage && incoming.length > 0 && (
        <Card className="mt-6">
          <div className="flex items-center justify-between border-b border-white/[0.06] px-5 py-4">
            <h2 className="flex items-center gap-2 font-semibold"><Ship className="h-5 w-5 text-amber-300" /> On the way</h2>
            <Link to="/shipments" className="text-sm text-brand-400">All shipments →</Link>
          </div>
          <ul className="divide-y divide-white/[0.06]">
            {incoming.map((b) => (
              <li key={b.id}>
                <Link to={`/shipments/${b.id}`} className="flex items-center justify-between px-5 py-3 hover:bg-white/[0.03]">
                  <span>
                    <span className="block font-medium">{b.file_name?.replace(/\.(xlsx|xlsm|xls|csv)$/i, '') || 'Goods on the way'}</span>
                    <span className="text-sm text-zinc-400">{formatNumber(b.purchase_lots?.[0]?.count ?? 0)} items · ordered {formatDate(b.batch_date)}</span>
                  </span>
                  {b.expected_date && <Badge tone="amber">Expected {formatDate(b.expected_date)}</Badge>}
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {perms.manage && transfers.length > 0 && (
        <Card className="mt-6">
          <div className="border-b border-white/[0.06] px-5 py-4">
            <h2 className="flex items-center gap-2 font-semibold"><ArrowRightLeft className="h-5 w-5 text-zinc-400" /> Recent movements</h2>
          </div>
          <ul className="divide-y divide-white/[0.06]">
            {transfers.map((t) => (
              <li key={t.id} className="flex items-center gap-3 px-5 py-3">
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{t.from?.name} → {t.to?.name}</span>
                  <span className="block truncate text-sm text-zinc-400">
                    {formatDate(t.transfer_date)} · {t.stock_transfer_items.length} items · {formatNumber(t.stock_transfer_items.reduce((s, i) => s + i.qty_pieces, 0))} pcs
                    {t.notes ? ` · ${t.notes}` : ''}
                  </span>
                </span>
                <IconButton label="Undo" onClick={() => undoTransfer(t.id)}><Trash2 className="h-4 w-4" /></IconButton>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {ticked && (
        <SelectBar
          count={ticked.size}
          total={shown.length}
          onCancel={() => setTicked(null)}
          onAll={() => setTicked(new Set(ticked.size === shown.length ? [] : shown.map((g) => g.first.product_id)))}
          onDelete={() => setDeleting(shown.filter((g) => ticked.has(g.first.product_id)).map((g) => g.first))}
        />
      )}
      <DeleteItemsModal
        items={deleting}
        stock
        place={locations.find((l) => l.id === place) ?? null}
        onClose={() => setDeleting([])}
        onDone={() => { setDeleting([]); setTicked(null); load() }}
      />
      <EditStockModal item={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load() }} />
      <MoveModal
        open={moving}
        from={place}
        locations={locations}
        onClose={() => setMoving(false)}
        onDone={() => {
          setMoving(false)
          toast.success('Goods moved')
          load()
          loadOwner()
        }}
      />
    </div>
  )
}
