import { ArrowLeft, Calculator, PackageCheck, Save, Trash2, Wand2 } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useToast } from '../components/Toast'
import { Alert, Badge, Button, Card, Field, Input, Modal, Spinner, cx } from '../components/ui'
import { errorText } from '../lib/data'
import { formatDate, formatINR, formatNumber } from '../lib/format'
import { supabase } from '../lib/supabase'
import { ReceiveModal, batchTitle, type Batch } from './ShipmentsPage'

interface Lot {
  id: string
  product_id: string
  rmb_price: number | null
  rmb_cost_per_piece: number | null
  price_basis: 'piece' | 'set'
  pcs_per_set: number
  qty_imported_pieces: number
  landing_cost_per_piece: number | null
  wholesale_price_per_piece: number | null
  wholesale_pct: number | null
  source_row: number | null
  products: { model_no: string; name: string | null }
}
interface Row {
  landing: string
  wholesale: string
  pct: string
}

const str = (n: number | null | undefined) => (n === null || n === undefined ? '' : String(Math.round(Number(n) * 100) / 100))
const num = (s: string) => (s.trim() === '' ? null : Number(s))
const r2 = (n: number) => String(Math.round(n * 100) / 100)

export default function BatchPage() {
  const { id } = useParams()
  const toast = useToast()
  const navigate = useNavigate()
  const [batch, setBatch] = useState<Batch | null>(null)
  const [lots, setLots] = useState<Lot[] | null>(null)
  const [rows, setRows] = useState<Record<string, Row>>({})
  const [rate, setRate] = useState('')
  const [pct, setPct] = useState('')
  const [saving, setSaving] = useState(false)
  const [receiving, setReceiving] = useState<Batch | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const cells = useRef(new Map<string, HTMLInputElement>())

  const load = useCallback(async () => {
    const [b, l] = await Promise.all([
      supabase!.from('import_batches').select('*, vendors(name), locations(name), purchase_lots(count)').eq('id', id!).single(),
      supabase!
        .from('purchase_lots')
        .select('id, product_id, rmb_price, rmb_cost_per_piece, price_basis, pcs_per_set, qty_imported_pieces, landing_cost_per_piece, wholesale_price_per_piece, wholesale_pct, source_row, products(model_no, name)')
        .eq('batch_id', id!).is('archived_at', null)
        .order('source_row', { ascending: true, nullsFirst: false })
        .limit(5000),
    ])
    if (b.error) return setError(errorText(b.error))
    const bt = b.data as Batch
    const ls = (l.data as unknown as Lot[]) ?? []
    setBatch(bt)
    setLots(ls)
    setRate(str(bt.landed_rate))
    setPct(str(bt.wholesale_pct))
    setRows(Object.fromEntries(ls.map((x) => [x.id, { landing: str(x.landing_cost_per_piece), wholesale: str(x.wholesale_price_per_piece), pct: str(x.wholesale_pct) }])))
  }, [id])
  useEffect(() => {
    load()
  }, [load])

  const changed = useMemo(() => {
    if (!lots) return []
    return lots.filter((l) => {
      const r = rows[l.id]
      return r && (num(r.landing) !== (l.landing_cost_per_piece === null ? null : Number(str(l.landing_cost_per_piece))) ||
        num(r.wholesale) !== (l.wholesale_price_per_piece === null ? null : Number(str(l.wholesale_price_per_piece))) ||
        num(r.pct) !== (l.wholesale_pct === null ? null : Number(l.wholesale_pct)))
    })
  }, [lots, rows])
  const batchChanged = !!batch && (num(rate) !== (batch.landed_rate === null ? null : Number(batch.landed_rate)) || num(pct) !== (batch.wholesale_pct === null ? null : Number(batch.wholesale_pct)))
  const missing = lots ? lots.filter((l) => !rows[l.id]?.landing).length : 0

  function setRow(lotId: string, patch: Partial<Row>, recalcWholesale = false) {
    setRows((rs) => {
      const cur = { ...rs[lotId], ...patch }
      if (recalcWholesale) {
        const p = num(cur.pct) ?? num(pct)
        const land = num(cur.landing)
        if (p !== null && land !== null && !Number.isNaN(p) && !Number.isNaN(land)) cur.wholesale = r2(land * (1 + p / 100))
      }
      return { ...rs, [lotId]: cur }
    })
  }

  function recalc(onlyEmpty: boolean) {
    const rt = num(rate)
    const p = num(pct)
    if (!rt && p === null) return toast.error('Type the landed rate and/or wholesale % first.')
    setRows((rs) => {
      const out = { ...rs }
      for (const l of lots ?? []) {
        const cur = { ...out[l.id] }
        if (rt && l.rmb_cost_per_piece !== null && (!onlyEmpty || !cur.landing)) cur.landing = r2(Number(l.rmb_cost_per_piece) * rt)
        const rp = num(cur.pct) ?? p
        const land = num(cur.landing)
        if (rp !== null && land !== null && (!onlyEmpty || !cur.wholesale)) cur.wholesale = r2(land * (1 + rp / 100))
        out[l.id] = cur
      }
      return out
    })
  }

  async function save() {
    const bad = changed.find((l) => {
      const r = rows[l.id]
      return [r.landing, r.wholesale, r.pct].some((v) => v.trim() !== '' && !(Number(v) >= 0))
    })
    if (bad) return toast.error(`Check the numbers for ${bad.products.model_no}.`)
    setSaving(true)
    setError(null)
    try {
      if (batchChanged) {
        const { error } = await supabase!.from('import_batches').update({ landed_rate: num(rate) || null, wholesale_pct: num(pct) }).eq('id', id!)
        if (error) throw error
      }
      for (let i = 0; i < changed.length; i += 25) {
        const part = changed.slice(i, i + 25)
        const res = await Promise.all(
          part.map((l) => {
            const r = rows[l.id]
            return supabase!
              .from('purchase_lots')
              .update({ landing_cost_per_piece: num(r.landing), wholesale_price_per_piece: num(r.wholesale), wholesale_pct: num(r.pct) })
              .eq('id', l.id)
          }),
        )
        const e = res.find((x) => x.error)
        if (e?.error) throw e.error
      }
      toast.success(`Saved ${changed.length} item${changed.length === 1 ? '' : 's'}`)
      await load()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setSaving(false)
    }
  }

  async function remove() {
    setDeleting(true)
    const { data, error } = await supabase!.rpc('delete_batch', { p_id: id! })
    setDeleting(false)
    if (error) {
      setConfirmDelete(false)
      return toast.error(errorText(error))
    }
    const photos = (data as { photos: string[] }).photos
    if (photos.length) await supabase!.storage.from('product-photos').remove(photos)
    toast.success('Upload deleted')
    navigate('/shipments')
  }

  // Enter → same box in the next row
  function onKey(e: React.KeyboardEvent<HTMLInputElement>, idx: number, col: string) {
    if (e.key !== 'Enter') return
    e.preventDefault()
    const next = lots?.[idx + (e.shiftKey ? -1 : 1)]
    if (next) cells.current.get(`${next.id}:${col}`)?.select()
  }
  const reg = (lotId: string, col: string) => (el: HTMLInputElement | null) => {
    if (el) cells.current.set(`${lotId}:${col}`, el)
    else cells.current.delete(`${lotId}:${col}`)
  }

  if (error && !batch) return <Alert>{error}</Alert>
  if (!batch || !lots) return <div className="flex justify-center py-20"><Spinner /></div>

  const totalPcs = lots.reduce((s, l) => s + l.qty_imported_pieces, 0)
  const cellCls = 'h-11 w-full min-w-[5.5rem] rounded-lg border-0 bg-black/30 px-2.5 text-right tabular text-base text-white ring-1 ring-white/10 outline-none focus:ring-2 focus:ring-brand-500'

  return (
    <div className="animate-fade-up pb-24">
      <Link to="/shipments" className="mb-3 inline-flex items-center gap-1.5 text-sm text-zinc-400 hover:text-white">
        <ArrowLeft className="h-4 w-4" /> Uploads & prices
      </Link>
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex flex-wrap items-center gap-2 text-2xl font-semibold tracking-tight">
            {batchTitle(batch)}
            {batch.status === 'incoming' ? <Badge tone="amber">On the way</Badge> : batch.kind === 'opening' ? <Badge>Stock list</Badge> : <Badge tone="green">Arrived</Badge>}
          </h1>
          <p className="mt-1 text-sm text-zinc-400">
            {formatDate(batch.batch_date)} · {formatNumber(lots.length)} items · {formatNumber(totalPcs)} pcs
            {batch.locations?.name ? ` · ${batch.locations.name}` : ''}
            {batch.file_name ? ` · ${batch.file_name}` : ''}
          </p>
          {batch.notes && <p className="mt-1 text-sm text-zinc-500">{batch.notes}</p>}
        </div>
        <div className="flex gap-2">
          {batch.status === 'incoming' && (
            <Button icon={<PackageCheck className="h-4 w-4" />} onClick={() => setReceiving(batch)}>Mark arrived</Button>
          )}
          <Button variant="ghost" icon={<Trash2 className="h-4 w-4" />} onClick={() => setConfirmDelete(true)}>Delete</Button>
        </div>
      </div>

      <Card className="mb-5 p-4 sm:p-5">
        <div className="flex items-center gap-2 font-medium">
          <Calculator className="h-5 w-5 text-brand-400" /> Price calculator
        </div>
        <p className="mt-1 text-sm text-zinc-400">Landing = RMB per piece × landed rate. Wholesale = landing + %.</p>
        <div className="mt-4 grid grid-cols-2 gap-3 sm:flex sm:items-end">
          <Field label="Landed rate (₹ per RMB)">
            <Input type="number" inputMode="decimal" step="0.01" value={rate} onChange={(e) => setRate(e.target.value)} placeholder="e.g. 14" className="sm:w-40" />
          </Field>
          <Field label="Wholesale %">
            <Input type="number" inputMode="decimal" step="0.1" value={pct} onChange={(e) => setPct(e.target.value)} placeholder="e.g. 30" className="sm:w-32" />
          </Field>
          <Button variant="secondary" icon={<Wand2 className="h-4 w-4" />} onClick={() => recalc(true)}>Fill empty boxes</Button>
          <Button variant="secondary" onClick={() => recalc(false)}>Recalculate all</Button>
        </div>
      </Card>

      {missing > 0 && (
        <div className="mb-4">
          <Alert tone="amber">{missing} item{missing === 1 ? ' has' : 's have'} no landing price yet.</Alert>
        </div>
      )}

      <Card>
        <div className="border-b border-white/[0.06] px-4 py-3 text-sm text-zinc-400 sm:px-5">
          Same order as the Excel. Press Enter to go to the next row.
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead className="text-left text-xs uppercase tracking-wide text-zinc-500">
              <tr>
                <th className="px-4 py-2 font-medium">Model</th>
                <th className="px-2 py-2 text-right font-medium">Qty</th>
                <th className="px-2 py-2 text-right font-medium">RMB/pc</th>
                <th className="px-2 py-2 text-right font-medium">Landing ₹</th>
                <th className="px-2 py-2 text-right font-medium">%</th>
                <th className="px-2 py-2 pr-4 text-right font-medium">Wholesale ₹</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {lots.map((l, i) => {
                const r = rows[l.id] ?? { landing: '', wholesale: '', pct: '' }
                const dirty = changed.includes(l)
                return (
                  <tr key={l.id} className={cx(dirty && 'bg-brand-500/[0.06]')}>
                    <td className="px-4 py-2">
                      <Link to={`/products/${l.product_id}`} className="font-medium hover:text-brand-300">{l.products.model_no}</Link>
                      <p className="max-w-48 truncate text-xs text-zinc-500">
                        {l.products.name ?? ''}
                        {l.pcs_per_set > 1 ? ` · set of ${l.pcs_per_set}` : ''}
                      </p>
                    </td>
                    <td className="tabular px-2 py-2 text-right text-zinc-300">{formatNumber(l.qty_imported_pieces)}</td>
                    <td className="tabular px-2 py-2 text-right text-zinc-400">{l.rmb_cost_per_piece === null ? '—' : r2(Number(l.rmb_cost_per_piece))}</td>
                    <td className="px-2 py-1.5">
                      <input ref={reg(l.id, 'landing')} type="number" inputMode="decimal" step="0.01" className={cx(cellCls, !r.landing && 'ring-amber-500/40')} value={r.landing} onKeyDown={(e) => onKey(e, i, 'landing')} onChange={(e) => setRow(l.id, { landing: e.target.value }, true)} />
                    </td>
                    <td className="px-2 py-1.5">
                      <input ref={reg(l.id, 'pct')} type="number" inputMode="decimal" step="0.1" placeholder={pct || '—'} className={cx(cellCls, 'min-w-[4.5rem]')} value={r.pct} onKeyDown={(e) => onKey(e, i, 'pct')} onChange={(e) => setRow(l.id, { pct: e.target.value }, true)} />
                    </td>
                    <td className="px-2 py-1.5 pr-4">
                      <input ref={reg(l.id, 'wholesale')} type="number" inputMode="decimal" step="0.01" className={cellCls} value={r.wholesale} onKeyDown={(e) => onKey(e, i, 'wholesale')} onChange={(e) => setRow(l.id, { wholesale: e.target.value })} />
                      {l.pcs_per_set > 1 && num(r.wholesale) !== null && (
                        <p className="mt-0.5 text-right text-[11px] text-zinc-500">set {formatINR(num(r.wholesale)! * l.pcs_per_set, true)}</p>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </Card>
      {error && <div className="mt-4"><Alert>{error}</Alert></div>}

      {(changed.length > 0 || batchChanged) && (
        <div className="fixed inset-x-0 bottom-20 z-30 flex justify-center px-4 lg:bottom-6 lg:pl-64">
          <div className="flex items-center gap-3 rounded-2xl bg-zinc-800 px-4 py-3 shadow-2xl ring-1 ring-white/10">
            <span className="text-sm text-zinc-300">{changed.length} changed</span>
            <Button variant="secondary" size="sm" onClick={load}>Undo</Button>
            <Button size="sm" loading={saving} icon={<Save className="h-4 w-4" />} onClick={save}>Save</Button>
          </div>
        </div>
      )}

      <ReceiveModal
        batch={receiving}
        onClose={() => setReceiving(null)}
        onDone={() => {
          setReceiving(null)
          toast.success('Added to stock')
          load()
        }}
      />
      <Modal
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title="Delete this whole upload?"
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmDelete(false)}>Cancel</Button>
            <Button variant="danger" loading={deleting} onClick={remove}>Delete</Button>
          </>
        }
      >
        <p className="text-zinc-300">
          <b className="text-white">Are you sure? This cannot be undone.</b> All {formatNumber(lots.length)} rows of this upload, their stock and prices are deleted.
          Items that came only from this upload go too. It is only possible while nothing from it is sold.
        </p>
      </Modal>
    </div>
  )
}
