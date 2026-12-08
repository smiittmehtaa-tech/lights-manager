import { ArrowLeft, Camera, Pencil, Plus, Save, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ProductPhoto } from '../components/ProductPhoto'
import { useToast } from '../components/Toast'
import { Alert, Badge, Button, Card, Field, IconButton, Input, Modal, Select, Spinner, Toggle, cx } from '../components/ui'
import { errorText, fetchLocations, type Location } from '../lib/data'
import { formatDate, formatINR, formatNumber, todayISO } from '../lib/format'
import { supabase } from '../lib/supabase'
import type { Product } from './ProductsPage'

interface LotV {
  id: string
  batch_id: string
  lot_label: string
  lot_no: number
  vendor_name: string | null
  batch_status: 'incoming' | 'received'
  batch_kind: 'purchase' | 'opening'
  batch_date: string
  pcs_per_set: number
  rmb_cost_per_piece: number | null
  qty_imported_pieces: number
  landing_cost_per_piece: number | null
  wholesale_price_per_piece: number | null
  wholesale_pct: number | null
  sold_pieces: number
  stock_pieces: number
}
interface StockRow {
  lot_id: string
  location_id: string
  location_name: string
  qty_pieces: number
}

/** Shrink a phone photo to max 1200px JPEG before uploading. */
async function shrink(file: File): Promise<Blob> {
  const bmp = await createImageBitmap(file)
  const scale = Math.min(1, 1200 / Math.max(bmp.width, bmp.height))
  const c = document.createElement('canvas')
  c.width = Math.round(bmp.width * scale)
  c.height = Math.round(bmp.height * scale)
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height)
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Could not read photo'))), 'image/jpeg', 0.85))
}

function LotModal({ lot, onClose, onSaved }: { lot: LotV | null; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ landing: '', wholesale: '', pct: '', pcs: '1' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (!lot) return
    const s = (n: number | null) => (n === null ? '' : String(Math.round(Number(n) * 100) / 100))
    setF({ landing: s(lot.landing_cost_per_piece), wholesale: s(lot.wholesale_price_per_piece), pct: s(lot.wholesale_pct), pcs: String(lot.pcs_per_set) })
    setError(null)
  }, [lot])
  const n = (s: string) => (s.trim() === '' ? null : Number(s))
  function setLanding(v: string) {
    const p = n(f.pct)
    const l = n(v)
    setF({ ...f, landing: v, wholesale: p !== null && l !== null ? String(Math.round(l * (1 + p / 100) * 100) / 100) : f.wholesale })
  }
  function setPct(v: string) {
    const p = n(v)
    const l = n(f.landing)
    setF({ ...f, pct: v, wholesale: p !== null && l !== null ? String(Math.round(l * (1 + p / 100) * 100) / 100) : f.wholesale })
  }
  async function save() {
    const vals = [f.landing, f.wholesale, f.pct].map(n)
    if (vals.some((v) => v !== null && !(v >= 0))) return setError('Prices must be numbers.')
    const pcs = Math.round(Number(f.pcs))
    if (!(pcs >= 1)) return setError('Pieces per set must be 1 or more.')
    setBusy(true)
    const { error } = await supabase!
      .from('purchase_lots')
      .update({ landing_cost_per_piece: vals[0], wholesale_price_per_piece: vals[1], wholesale_pct: vals[2], pcs_per_set: pcs })
      .eq('id', lot!.id)
    setBusy(false)
    if (error) return setError(errorText(error))
    onSaved()
  }
  return (
    <Modal
      open={!!lot}
      onClose={onClose}
      title={lot ? `Prices · ${lot.lot_label}` : ''}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button loading={busy} onClick={save}>Save</Button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="text-sm text-zinc-400">
          All prices are <b className="text-zinc-200">per piece</b>.
          {lot?.rmb_cost_per_piece != null && <> RMB per piece: ¥{Math.round(Number(lot.rmb_cost_per_piece) * 100) / 100}.</>}
        </p>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Landing price ₹"><Input type="number" inputMode="decimal" value={f.landing} onChange={(e) => setLanding(e.target.value)} /></Field>
          <Field label="Wholesale % above landing"><Input type="number" inputMode="decimal" value={f.pct} onChange={(e) => setPct(e.target.value)} /></Field>
          <Field label="Wholesale price ₹"><Input type="number" inputMode="decimal" value={f.wholesale} onChange={(e) => setF({ ...f, wholesale: e.target.value })} /></Field>
          <Field label="Pieces per set"><Input type="number" inputMode="numeric" min={1} value={f.pcs} onChange={(e) => setF({ ...f, pcs: e.target.value })} /></Field>
        </div>
        <p className="text-xs text-zinc-500">Changing prices never changes profit of sales already saved.</p>
        {error && <Alert>{error}</Alert>}
      </div>
    </Modal>
  )
}

function StockModal({
  open,
  lots,
  locations,
  preset,
  onClose,
  onSaved,
}: {
  open: boolean
  lots: LotV[]
  locations: Location[]
  preset: { lot_id: string; location_id: string; qty: number } | null
  onClose: () => void
  onSaved: () => void
}) {
  const [lotId, setLotId] = useState('')
  const [locId, setLocId] = useState('')
  const [qty, setQty] = useState('')
  const [notes, setNotes] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (!open) return
    setLotId(preset?.lot_id ?? lots.find((l) => l.batch_status === 'received')?.id ?? '')
    setLocId(preset?.location_id ?? '')
    setQty(preset ? String(preset.qty) : '')
    setNotes('')
    setError(null)
  }, [open, preset, lots])
  async function save() {
    const q = Math.round(Number(qty))
    if (!lotId || !locId) return setError('Choose the lot and the place.')
    if (qty.trim() === '' || !(q >= 0)) return setError('Type the number of pieces counted (0 or more).')
    setBusy(true)
    const { error } = await supabase!.rpc('set_stock', { p_lot_id: lotId, p_location_id: locId, p_qty: q, p_notes: notes || 'Counted' })
    setBusy(false)
    if (error) return setError(errorText(error))
    onSaved()
  }
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Correct stock count"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button loading={busy} onClick={save}>Save</Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Lot">
          <Select value={lotId} onChange={(e) => setLotId(e.target.value)}>
            <option value="">Choose…</option>
            {lots.filter((l) => l.batch_status === 'received').map((l) => (
              <option key={l.id} value={l.id}>{l.lot_label}</option>
            ))}
          </Select>
        </Field>
        <Field label="Place">
          <Select value={locId} onChange={(e) => setLocId(e.target.value)}>
            <option value="">Choose…</option>
            {locations.map((l) => (
              <option key={l.id} value={l.id}>{l.name}</option>
            ))}
          </Select>
        </Field>
        <Field label="Pieces actually there now">
          <Input type="number" inputMode="numeric" min={0} value={qty} onChange={(e) => setQty(e.target.value)} />
        </Field>
        <Field label="Reason (optional)"><Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Counted on Sunday, 2 broken" /></Field>
        {error && <Alert>{error}</Alert>}
      </div>
    </Modal>
  )
}

function AddStockModal({ open, product, locations, onClose, onSaved }: { open: boolean; product: Product; locations: Location[]; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ loc: '', qty: '', pcs: '1', landing: '', wholesale: '', date: todayISO() })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (open) {
      setF({ loc: locations[0]?.id ?? '', qty: '', pcs: '1', landing: '', wholesale: '', date: todayISO() })
      setError(null)
    }
  }, [open, locations])
  async function save() {
    const qty = Math.round(Number(f.qty))
    if (!f.loc) return setError('Choose the place.')
    if (!(qty > 0)) return setError('Type how many pieces.')
    setBusy(true)
    const n = (s: string) => (s.trim() === '' ? null : Number(s))
    const { error } = await supabase!.rpc('import_file', {
      p_kind: 'opening',
      p_status: 'received',
      p_vendor_id: null,
      p_location_id: f.loc,
      p_batch_date: f.date,
      p_expected_date: null,
      p_landed_rate: null,
      p_wholesale_pct: null,
      p_file_name: null,
      p_sheet_name: null,
      p_notes: `Added by hand: ${product.model_no}`,
      p_rows: [
        {
          model_no: product.model_no,
          qty_pieces: qty,
          pcs_per_set: Math.max(1, Math.round(Number(f.pcs) || 1)),
          price_basis: 'piece',
          landing_per_piece: n(f.landing),
          wholesale_per_piece: n(f.wholesale),
        },
      ],
    })
    setBusy(false)
    if (error) return setError(errorText(error))
    onSaved()
  }
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add stock by hand"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button loading={busy} onClick={save}>Add</Button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="text-sm text-zinc-400">For stock that is not in any Excel. It is saved as a new lot (opening stock).</p>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Place">
            <Select value={f.loc} onChange={set('loc')}>
              {locations.map((l) => (
                <option key={l.id} value={l.id}>{l.name}</option>
              ))}
            </Select>
          </Field>
          <Field label="Date"><Input type="date" value={f.date} max={todayISO()} onChange={set('date')} /></Field>
          <Field label="Pieces"><Input type="number" inputMode="numeric" value={f.qty} onChange={set('qty')} autoFocus /></Field>
          <Field label="Pieces per set"><Input type="number" inputMode="numeric" value={f.pcs} onChange={set('pcs')} /></Field>
          <Field label="Landing ₹ / piece"><Input type="number" inputMode="decimal" value={f.landing} onChange={set('landing')} /></Field>
          <Field label="Wholesale ₹ / piece"><Input type="number" inputMode="decimal" value={f.wholesale} onChange={set('wholesale')} /></Field>
        </div>
        {error && <Alert>{error}</Alert>}
      </div>
    </Modal>
  )
}

export default function ProductPage() {
  const { id } = useParams()
  const toast = useToast()
  const [product, setProduct] = useState<Product | null>(null)
  const [form, setForm] = useState<Product | null>(null)
  const [lots, setLots] = useState<LotV[]>([])
  const [stock, setStock] = useState<StockRow[]>([])
  const [locations, setLocations] = useState<Location[]>([])
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [editLot, setEditLot] = useState<LotV | null>(null)
  const [stockOpen, setStockOpen] = useState(false)
  const [stockPreset, setStockPreset] = useState<{ lot_id: string; location_id: string; qty: number } | null>(null)
  const [addOpen, setAddOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const load = useCallback(async () => {
    const [p, l, s] = await Promise.all([
      supabase!.from('products').select('*').eq('id', id!).single(),
      supabase!.from('lots_v').select('*').eq('product_id', id!).order('batch_date', { ascending: false }),
      supabase!.from('stock_v').select('lot_id, location_id, location_name, qty_pieces').eq('product_id', id!),
    ])
    if (p.error) return setError(errorText(p.error))
    setProduct(p.data as Product)
    setForm(p.data as Product)
    setLots((l.data as LotV[]) ?? [])
    setStock(((s.data as StockRow[]) ?? []).filter((x) => x.qty_pieces !== 0))
  }, [id])
  useEffect(() => {
    load()
    fetchLocations(true).then(setLocations)
  }, [load])

  if (error) return <Alert>{error}</Alert>
  if (!product || !form) return <div className="flex justify-center py-20"><Spinner /></div>

  const dirty = (['model_no', 'name', 'description', 'category', 'photo_url', 'active'] as const).some((k) => (form[k] ?? '') !== (product[k] ?? ''))

  async function save() {
    if (!form!.model_no.trim()) return toast.error('Model number cannot be empty.')
    setSaving(true)
    const t = (s: string | null) => (s ?? '').trim() || null
    const { error } = await supabase!
      .from('products')
      .update({ model_no: form!.model_no.trim(), name: t(form!.name), description: t(form!.description), category: t(form!.category), photo_url: t(form!.photo_url), active: form!.active })
      .eq('id', id!)
    setSaving(false)
    if (error) return toast.error(/duplicate|unique/i.test(error.message) ? 'Another product already has this model number.' : errorText(error))
    toast.success('Product saved')
    load()
  }

  async function upload(file: File) {
    setUploading(true)
    try {
      const blob = await shrink(file)
      const path = `${id}/${Date.now()}.jpg`
      const up = await supabase!.storage.from('product-photos').upload(path, blob, { contentType: 'image/jpeg' })
      if (up.error) throw up.error
      const old = product!.photo_path
      const { error } = await supabase!.from('products').update({ photo_path: path }).eq('id', id!)
      if (error) throw error
      if (old) await supabase!.storage.from('product-photos').remove([old])
      toast.success('Photo saved')
      load()
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setUploading(false)
    }
  }
  async function removePhoto() {
    const old = product!.photo_path
    const { error } = await supabase!.from('products').update({ photo_path: null }).eq('id', id!)
    if (error) return toast.error(errorText(error))
    if (old) await supabase!.storage.from('product-photos').remove([old])
    load()
  }

  const set = (k: 'model_no' | 'name' | 'description' | 'category' | 'photo_url') => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value })
  const totalStock = stock.reduce((s, x) => s + x.qty_pieces, 0)
  const incoming = lots.filter((l) => l.batch_status === 'incoming').reduce((s, l) => s + l.qty_imported_pieces, 0)
  const lotLabel = (lotId: string) => lots.find((l) => l.id === lotId)?.lot_label ?? ''

  return (
    <div className="animate-fade-up">
      <Link to="/products" className="mb-3 inline-flex items-center gap-1.5 text-sm text-zinc-400 hover:text-white">
        <ArrowLeft className="h-4 w-4" /> Products
      </Link>

      <div className="grid gap-5 lg:grid-cols-[18rem_1fr]">
        {/* Photo */}
        <Card className="p-4">
          <ProductPhoto path={product.photo_path} link={product.photo_url} className="mx-auto aspect-square h-auto w-full max-w-56 lg:max-w-none" />
          <div className="mt-3 flex gap-2">
            <Button variant="secondary" className="flex-1" loading={uploading} icon={<Camera className="h-4 w-4" />} onClick={() => fileRef.current?.click()}>
              {product.photo_path ? 'Change photo' : 'Add photo'}
            </Button>
            {product.photo_path && (
              <IconButton label="Remove photo" onClick={removePhoto}><Trash2 className="h-4 w-4" /></IconButton>
            )}
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) upload(f)
              e.target.value = ''
            }}
          />
        </Card>

        {/* Details */}
        <Card className="space-y-4 p-5">
          <div className="flex items-center justify-between gap-3">
            <h1 className="text-2xl font-semibold tracking-tight">{product.model_no}</h1>
            <Button disabled={!dirty} loading={saving} icon={<Save className="h-4 w-4" />} onClick={save}>Save</Button>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Model number"><Input value={form.model_no} onChange={set('model_no')} /></Field>
            <Field label="Name"><Input value={form.name ?? ''} onChange={set('name')} /></Field>
            <Field label="Size / description"><Input value={form.description ?? ''} onChange={set('description')} /></Field>
            <Field label="Category"><Input value={form.category ?? ''} onChange={set('category')} /></Field>
          </div>
          <Field label="Photo web link (optional)"><Input value={form.photo_url ?? ''} onChange={set('photo_url')} placeholder="https://…" /></Field>
          <Toggle checked={form.active} onChange={(v) => setForm({ ...form, active: v })} label="In use" description="Switched-off products are hidden when selling." />
        </Card>
      </div>

      {/* Stock */}
      <Card className="mt-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] px-4 py-3 sm:px-5">
          <div>
            <h2 className="font-semibold">Stock</h2>
            <p className="text-sm text-zinc-400">
              {formatNumber(totalStock)} pcs in stock{incoming ? ` · ${formatNumber(incoming)} on the way` : ''}
            </p>
          </div>
          <div className="flex gap-2">
            <Button size="sm" variant="secondary" icon={<Pencil className="h-4 w-4" />} onClick={() => { setStockPreset(null); setStockOpen(true) }} disabled={!lots.some((l) => l.batch_status === 'received')}>
              Correct count
            </Button>
            <Button size="sm" icon={<Plus className="h-4 w-4" />} onClick={() => setAddOpen(true)}>Add stock</Button>
          </div>
        </div>
        {stock.length === 0 ? (
          <p className="px-5 py-6 text-sm text-zinc-400">No stock anywhere.</p>
        ) : (
          <ul className="divide-y divide-white/[0.05]">
            {stock.map((s) => (
              <li key={s.lot_id + s.location_id} className="flex items-center gap-3 px-4 py-3 sm:px-5">
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{s.location_name}</span>
                  <span className="block truncate text-xs text-zinc-500">{lotLabel(s.lot_id)}</span>
                </span>
                <span className={cx('tabular text-lg font-semibold', s.qty_pieces < 0 && 'text-brand-400')}>{formatNumber(s.qty_pieces)} pcs</span>
                <IconButton label="Correct" onClick={() => { setStockPreset({ lot_id: s.lot_id, location_id: s.location_id, qty: s.qty_pieces }); setStockOpen(true) }}>
                  <Pencil className="h-4 w-4" />
                </IconButton>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {/* Lots */}
      <Card className="mt-5">
        <div className="border-b border-white/[0.06] px-4 py-3 sm:px-5">
          <h2 className="font-semibold">Purchases (lots) and prices</h2>
          <p className="text-sm text-zinc-400">Each import is kept separately with its own prices. Old prices are never overwritten.</p>
        </div>
        {lots.length === 0 ? (
          <p className="px-5 py-6 text-sm text-zinc-400">No purchases yet.</p>
        ) : (
          <ul className="divide-y divide-white/[0.05]">
            {lots.map((l) => (
              <li key={l.id} className="px-4 py-3 sm:px-5">
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <Link to={`/shipments/${l.batch_id}`} className="font-medium hover:text-brand-300">{l.lot_label}</Link>
                    <p className="flex flex-wrap items-center gap-2 text-xs text-zinc-500">
                      {formatDate(l.batch_date)}
                      {l.pcs_per_set > 1 && <span>set of {l.pcs_per_set}</span>}
                      {l.batch_status === 'incoming' && <Badge tone="amber">On the way</Badge>}
                    </p>
                  </div>
                  <IconButton label="Edit prices" onClick={() => setEditLot(l)}><Pencil className="h-4 w-4" /></IconButton>
                </div>
                <dl className="mt-2 grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
                  {[
                    ['Bought', formatNumber(l.qty_imported_pieces), ''],
                    ['Stock', formatNumber(l.stock_pieces), ''],
                    ['Landing', l.landing_cost_per_piece === null ? 'missing' : formatINR(l.landing_cost_per_piece, true), l.landing_cost_per_piece === null ? 'text-amber-300' : ''],
                    ['Wholesale', formatINR(l.wholesale_price_per_piece, true) + (l.wholesale_pct !== null ? ` (+${Number(l.wholesale_pct)}%)` : ''), ''],
                  ].map(([k, v, c]) => (
                    <div key={k} className="min-w-0 rounded-xl bg-white/[0.04] px-2.5 py-2">
                      <dt className="text-[11px] uppercase tracking-wide text-zinc-500">{k}</dt>
                      <dd className={cx('tabular truncate font-medium', c)}>{v}</dd>
                    </div>
                  ))}
                </dl>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <LotModal lot={editLot} onClose={() => setEditLot(null)} onSaved={() => { setEditLot(null); toast.success('Prices saved'); load() }} />
      <StockModal
        open={stockOpen}
        lots={lots}
        locations={locations}
        preset={stockPreset}
        onClose={() => setStockOpen(false)}
        onSaved={() => { setStockOpen(false); toast.success('Stock corrected'); load() }}
      />
      <AddStockModal open={addOpen} product={product} locations={locations} onClose={() => setAddOpen(false)} onSaved={() => { setAddOpen(false); toast.success('Stock added'); load() }} />
    </div>
  )
}
