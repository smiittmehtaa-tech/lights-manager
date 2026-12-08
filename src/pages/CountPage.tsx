import { CheckCircle2, ClipboardList, Minus, Plus, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useToast } from '../components/Toast'
import { Alert, Badge, Button, Card, EmptyState, Field, IconButton, Input, PageHeader, Select } from '../components/ui'
import { errorText, fetchLocations, type Location } from '../lib/data'
import { normalizeModel } from '../lib/excel'
import { formatINR, formatNumber, todayISO } from '../lib/format'
import { supabase } from '../lib/supabase'

/** One counted item. Prices are optional and can be filled later. */
interface Item {
  key: string
  model_no: string
  name: string
  qty: number
  landing: number | null
  wholesale: number | null
  known: boolean
  here: number // stock already in the app at this place
}
interface Draft {
  loc: string
  date: string
  items: Item[]
}
interface Found {
  key: string
  name: string | null
  landing: number | null
  wholesale: number | null
  here: number
}

const DRAFT_KEY = 'fl-count-draft'
const loadDraft = (): Draft | null => {
  try {
    return JSON.parse(localStorage.getItem(DRAFT_KEY) ?? 'null')
  } catch {
    return null
  }
}
const num = (s: string) => (s.trim() === '' ? null : Number(s))

export default function CountPage() {
  const toast = useToast()
  const navigate = useNavigate()
  const [locations, setLocations] = useState<Location[]>([])
  const [draft, setDraft] = useState<Draft>(() => loadDraft() ?? { loc: '', date: todayISO(), items: [] })
  // the entry boxes
  const [model, setModel] = useState('')
  const [qty, setQty] = useState('')
  const [name, setName] = useState('')
  const [landing, setLanding] = useState('')
  const [wholesale, setWholesale] = useState('')
  const [suggest, setSuggest] = useState<{ model_no: string; name: string | null }[]>([])
  const [found, setFound] = useState<Found | null>(null)
  const [looking, setLooking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [done, setDone] = useState<{ batch_id: string; lots_created: number; new_products: number } | null>(null)
  const modelBox = useRef<HTMLInputElement>(null)
  const qtyBox = useRef<HTMLInputElement>(null)

  useEffect(() => {
    fetchLocations(true).then((ls) => {
      setLocations(ls)
      setDraft((d) => (d.loc && ls.some((l) => l.id === d.loc) ? d : { ...d, loc: (ls.find((l) => /mahavir/i.test(l.name)) ?? ls[0])?.id ?? '' }))
    })
  }, [])

  // keep the list safe in this phone/PC until it is saved
  useEffect(() => {
    localStorage.setItem(DRAFT_KEY, JSON.stringify(draft))
  }, [draft])

  const key = normalizeModel(model.trim())

  // suggestions + details of the typed model
  useEffect(() => {
    let alive = true
    setFound(null)
    if (!key) {
      setSuggest([])
      return
    }
    setLooking(true)
    const t = setTimeout(async () => {
      const safe = key.replace(/[%_,()]/g, '')
      const { data: list } = await supabase!.from('products').select('id, model_no, model_key, name').ilike('model_key', `${safe}%`).order('model_key').limit(6)
      if (!alive) return
      const rows = (list as { id: string; model_no: string; model_key: string; name: string | null }[]) ?? []
      setSuggest(rows.filter((r) => r.model_key !== key))
      const exact = rows.find((r) => r.model_key === key)
      if (exact) {
        const [{ data: lots }, { data: stock }] = await Promise.all([
          supabase!.from('lots_v').select('landing_cost_per_piece, wholesale_price_per_piece').eq('product_id', exact.id).order('batch_date', { ascending: false }).limit(1),
          supabase!.from('stock_v').select('qty_pieces').eq('product_id', exact.id).eq('location_id', draft.loc),
        ])
        if (!alive) return
        const last = (lots as { landing_cost_per_piece: number | null; wholesale_price_per_piece: number | null }[] | null)?.[0]
        setFound({
          key,
          name: exact.name,
          landing: last?.landing_cost_per_piece ?? null,
          wholesale: last?.wholesale_price_per_piece ?? null,
          here: ((stock as { qty_pieces: number }[] | null) ?? []).reduce((s, r) => s + r.qty_pieces, 0),
        })
      }
      setLooking(false)
    }, 300)
    return () => {
      alive = false
      clearTimeout(t)
    }
  }, [key, draft.loc])

  // fill last prices of a known model into empty boxes
  useEffect(() => {
    if (!found) return
    if (found.landing !== null) setLanding((v) => v || String(Math.round(found.landing! * 100) / 100))
    if (found.wholesale !== null) setWholesale((v) => v || String(Math.round(found.wholesale! * 100) / 100))
  }, [found])

  const counted = draft.items.find((i) => i.key === key)
  const isNew = !!key && !looking && !found && !counted

  function add(e?: FormEvent) {
    e?.preventDefault()
    setError(null)
    const q = Math.round(Number(qty))
    if (!key) return setError('Type the model number.')
    if (!(q > 0)) return setError('Type how many there are.')
    const l = num(landing)
    const w = num(wholesale)
    if ((l !== null && !(l >= 0)) || (w !== null && !(w >= 0))) return setError('Prices must be numbers.')
    setDraft((d) => {
      const prev = d.items.find((i) => i.key === key)
      const items = prev
        ? d.items.map((i) => (i.key === key ? { ...i, qty: i.qty + q, landing: l ?? i.landing, wholesale: w ?? i.wholesale, name: name.trim() || i.name } : i))
        : [
            {
              key,
              model_no: model.trim(),
              name: name.trim() || found?.name || '',
              qty: q,
              landing: l,
              wholesale: w,
              known: !!found,
              here: found?.here ?? 0,
            },
            ...d.items,
          ]
      return { ...d, items }
    })
    toast.success(prev(key) ? `${model.trim()}: added ${q} more` : `${model.trim()}: ${q}`)
    setModel('')
    setQty('')
    setName('')
    setLanding('')
    setWholesale('')
    modelBox.current?.focus()
  }
  const prev = (k: string) => draft.items.some((i) => i.key === k)

  const changeQty = (k: string, by: number) =>
    setDraft((d) => ({ ...d, items: d.items.map((i) => (i.key === k ? { ...i, qty: Math.max(1, i.qty + by) } : i)) }))
  const remove = (k: string) => setDraft((d) => ({ ...d, items: d.items.filter((i) => i.key !== k) }))

  const total = useMemo(() => draft.items.reduce((s, i) => s + i.qty, 0), [draft.items])
  const already = draft.items.filter((i) => i.here > 0)
  const place = locations.find((l) => l.id === draft.loc)?.name ?? ''

  async function save() {
    setSaving(true)
    setError(null)
    const { data, error } = await supabase!.rpc('import_file', {
      p_kind: 'opening',
      p_status: 'received',
      p_vendor_id: null,
      p_location_id: draft.loc,
      p_batch_date: draft.date || null,
      p_expected_date: null,
      p_landed_rate: null,
      p_wholesale_pct: null,
      p_file_name: null,
      p_sheet_name: null,
      p_notes: `Stock count at ${place}`,
      p_rows: [...draft.items].reverse().map((i, n) => ({
        model_no: i.model_no,
        name: i.name || null,
        qty_pieces: i.qty,
        pcs_per_set: 1,
        price_basis: 'piece',
        landing_per_piece: i.landing,
        wholesale_per_piece: i.wholesale,
        source_row: n + 1,
      })),
    })
    setSaving(false)
    if (error) return setError(errorText(error))
    setDone(data)
    setDraft((d) => ({ ...d, items: [] }))
    toast.success('Stock saved')
  }

  if (done) {
    return (
      <div className="animate-fade-up mx-auto max-w-xl">
        <Card className="p-8 text-center">
          <CheckCircle2 className="mx-auto h-14 w-14 text-emerald-400" />
          <h1 className="mt-4 text-2xl font-semibold">Stock saved</h1>
          <p className="mt-2 text-zinc-400">
            {formatNumber(done.lots_created)} items added to {place}
            {done.new_products ? ` · ${formatNumber(done.new_products)} new models` : ''}
          </p>
          <div className="mt-8 flex flex-col gap-2 sm:flex-row sm:justify-center">
            <Button onClick={() => navigate(`/shipments/${done.batch_id}`)}>Check / fill prices</Button>
            <Button variant="secondary" onClick={() => setDone(null)}>Count more</Button>
          </div>
        </Card>
      </div>
    )
  }

  return (
    <div className="animate-fade-up mx-auto max-w-3xl pb-28">
      <PageHeader
        title="Count stock"
        subtitle="Walk through the shop or godown. Type each model and how many are there."
        actions={<Link to="/import" className="text-sm text-zinc-400 hover:text-white">Have an Excel list? Import it →</Link>}
      />

      <Card className="mb-4 grid grid-cols-2 gap-4 p-4 sm:p-5">
        <Field label="Place">
          <Select value={draft.loc} onChange={(e) => setDraft({ ...draft, loc: e.target.value })} disabled={draft.items.length > 0}>
            {locations.map((l) => (
              <option key={l.id} value={l.id}>{l.name}</option>
            ))}
          </Select>
        </Field>
        <Field label="Date">
          <Input type="date" value={draft.date} max={todayISO()} onChange={(e) => setDraft({ ...draft, date: e.target.value })} />
        </Field>
      </Card>

      <Card className="mb-4 p-4 sm:p-5">
        <form onSubmit={add} className="space-y-4">
          <div className="grid grid-cols-[1fr_7rem] gap-3 sm:grid-cols-[1fr_9rem]">
            <Field label="Model number">
              <Input
                ref={modelBox}
                value={model}
                onChange={(e) => setModel(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    qtyBox.current?.focus()
                  }
                }}
                placeholder="e.g. TD-101"
                autoCapitalize="characters"
                autoComplete="off"
                className="h-13 text-lg"
              />
            </Field>
            <Field label="How many">
              <Input ref={qtyBox} type="number" inputMode="numeric" min={1} value={qty} onChange={(e) => setQty(e.target.value)} className="h-13 text-center text-lg" />
            </Field>
          </div>

          {suggest.length > 0 && !found && (
            <div className="flex flex-wrap gap-2">
              {suggest.map((s) => (
                <button
                  key={s.model_no}
                  type="button"
                  onClick={() => {
                    setModel(s.model_no)
                    qtyBox.current?.focus()
                  }}
                  className="rounded-full bg-white/[0.06] px-3 py-1.5 text-sm ring-1 ring-white/10 hover:bg-white/10"
                >
                  {s.model_no}
                  {s.name && <span className="text-zinc-400"> · {s.name.slice(0, 24)}</span>}
                </button>
              ))}
            </div>
          )}

          {key && (
            <p className="text-sm">
              {looking ? (
                <span className="text-zinc-500">Looking…</span>
              ) : found ? (
                <span className="text-zinc-300">
                  <Badge tone="green">known</Badge> {found.name ?? ''}
                  {found.here > 0 && <span className="text-amber-300"> · already {formatNumber(found.here)} at {place} in the app</span>}
                </span>
              ) : counted ? (
                <span className="text-zinc-300">Already counted {formatNumber(counted.qty)} — this will add more.</span>
              ) : (
                <span className="text-zinc-400"><Badge tone="amber">new model</Badge> It will be added to products.</span>
              )}
            </p>
          )}

          {isNew && (
            <Field label="Name (optional)">
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Crystal chandelier 8 arm" />
            </Field>
          )}

          <div className="grid grid-cols-2 gap-3">
            <Field label="Landing ₹ (optional)">
              <Input type="number" inputMode="decimal" value={landing} onChange={(e) => setLanding(e.target.value)} />
            </Field>
            <Field label="Wholesale ₹ (optional)">
              <Input type="number" inputMode="decimal" value={wholesale} onChange={(e) => setWholesale(e.target.value)} />
            </Field>
          </div>

          {error && <Alert>{error}</Alert>}
          <Button type="submit" size="lg" className="w-full" icon={<Plus className="h-5 w-5" />}>Add to list</Button>
        </form>
      </Card>

      <Card>
        <div className="flex items-center justify-between border-b border-white/[0.06] px-4 py-3 sm:px-5">
          <p className="font-medium">Counted at {place || '…'}</p>
          <p className="tabular text-sm text-zinc-400">{formatNumber(draft.items.length)} models · {formatNumber(total)} items</p>
        </div>
        {draft.items.length === 0 ? (
          <EmptyState icon={<ClipboardList className="h-6 w-6" />} title="Nothing counted yet">
            The list stays on this phone until you save, even if you close the app.
          </EmptyState>
        ) : (
          <ul className="divide-y divide-white/[0.06]">
            {draft.items.map((i) => (
              <li key={i.key} className="flex items-center gap-3 px-4 py-3 sm:px-5">
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-2 font-semibold">
                    {i.model_no} {!i.known && <Badge tone="amber">new</Badge>}
                  </p>
                  <p className="truncate text-xs text-zinc-400">
                    {[i.name, i.landing !== null && `L ${formatINR(i.landing, true)}`, i.wholesale !== null && `W ${formatINR(i.wholesale, true)}`]
                      .filter(Boolean)
                      .join(' · ') || 'No price yet'}
                  </p>
                </div>
                <div className="flex items-center gap-1">
                  <IconButton label="One less" onClick={() => changeQty(i.key, -1)}><Minus className="h-4 w-4" /></IconButton>
                  <span className="tabular w-10 text-center text-lg font-semibold">{i.qty}</span>
                  <IconButton label="One more" onClick={() => changeQty(i.key, 1)}><Plus className="h-4 w-4" /></IconButton>
                  <IconButton label="Remove" onClick={() => remove(i.key)}><Trash2 className="h-4 w-4 text-zinc-500" /></IconButton>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {already.length > 0 && (
        <div className="mt-4">
          <Alert tone="amber">
            {already.length === 1 ? `${already[0].model_no} already has` : `${already.length} models already have`} stock at {place} in the app.
            Saving will <b>add</b> to it. To replace a number instead, open the product and use “Correct count”.
          </Alert>
        </div>
      )}

      {draft.items.length > 0 && (
        <div className="fixed inset-x-0 bottom-20 z-30 flex justify-center px-4 lg:bottom-6 lg:pl-64">
          <Button size="lg" loading={saving} onClick={save} className="shadow-2xl shadow-black/60">
            Save {formatNumber(draft.items.length)} models to {place}
          </Button>
        </div>
      )}
    </div>
  )
}
