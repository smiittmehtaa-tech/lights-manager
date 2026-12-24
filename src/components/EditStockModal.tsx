import { Minus, Plus } from 'lucide-react'
import { useEffect, useState } from 'react'
import { errorText, fetchLocations, type Location } from '../lib/data'
import { supabase } from '../lib/supabase'
import { useToast } from './Toast'
import { Alert, Button, Modal, Spinner, cx } from './ui'

/** Every place with − number +. Type what is really there and save. */
export function EditStockModal({
  item,
  onClose,
  onSaved,
}: {
  item: { product_id: string; model_no: string } | null
  onClose: () => void
  onSaved: () => void
}) {
  const toast = useToast()
  const [places, setPlaces] = useState<Location[] | null>(null)
  const [now, setNow] = useState<Record<string, number>>({})
  const [val, setVal] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const id = item?.product_id

  useEffect(() => {
    if (!id) return
    let alive = true
    setPlaces(null)
    setError(null)
    Promise.all([fetchLocations(true), supabase!.from('stock_v').select('location_id, qty_pieces').eq('product_id', id)]).then(([ls, st]) => {
      if (!alive) return
      if (st.error) setError(errorText(st.error))
      const sums: Record<string, number> = Object.fromEntries(ls.map((l) => [l.id, 0]))
      for (const r of (st.data as { location_id: string; qty_pieces: number }[] | null) ?? []) {
        if (r.location_id in sums) sums[r.location_id] += r.qty_pieces
      }
      setNow(sums)
      setVal(Object.fromEntries(Object.entries(sums).map(([k, v]) => [k, String(v)])))
      setPlaces(st.error ? [] : ls)
    })
    return () => {
      alive = false
    }
  }, [id])

  const changed = Object.keys(now).filter((k) => (val[k] ?? '').trim() !== String(now[k]))
  const total = Object.values(val).reduce((s, v) => s + (Number(v) || 0), 0)

  async function save() {
    for (const k of changed) {
      const n = Number(val[k])
      if (val[k].trim() === '' || !Number.isInteger(n) || n < 0) return setError('Type a full number, 0 or more.')
    }
    setBusy(true)
    setError(null)
    for (const k of changed) {
      const { error } = await supabase!.rpc('set_product_stock', { p_product_id: id, p_location_id: k, p_qty: Number(val[k]) })
      if (error) {
        setBusy(false)
        return setError(errorText(error))
      }
      setNow((x) => ({ ...x, [k]: Number(val[k]) }))
    }
    setBusy(false)
    toast.success('Stock saved')
    onSaved()
  }

  const step = (k: string, by: number) => setVal((v) => ({ ...v, [k]: String(Math.max(0, (Number(v[k]) || 0) + by)) }))
  const btn = 'flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-white/[0.08] text-white hover:bg-white/15 active:scale-95'

  return (
    <Modal
      open={!!item}
      onClose={onClose}
      title={`Edit stock · ${item?.model_no ?? ''}`}
      footer={
        <>
          <Button variant="secondary" size="lg" onClick={onClose}>Cancel</Button>
          <Button size="lg" loading={busy} disabled={!changed.length} onClick={save}>Save stock</Button>
        </>
      }
    >
      {!places ? (
        <div className="flex justify-center py-10"><Spinner /></div>
      ) : (
        <div className="space-y-2">
          <p className="mb-3 text-sm text-zinc-400">Make each number match what is really there.</p>
          {places.map((l) => (
            <div key={l.id} className={cx('flex items-center gap-2 rounded-2xl p-2 pl-4 ring-1', changed.includes(l.id) ? 'bg-brand-500/10 ring-brand-500/40' : 'bg-white/[0.03] ring-white/[0.07]')}>
              <span className="min-w-0 flex-1 text-lg font-medium leading-tight">{l.name}</span>
              <button type="button" aria-label={`${l.name}: one less`} className={btn} onClick={() => step(l.id, -1)}><Minus className="h-5 w-5" /></button>
              <input
                aria-label={`${l.name} quantity`}
                type="number"
                inputMode="numeric"
                min={0}
                value={val[l.id] ?? ''}
                onFocus={(e) => e.target.select()}
                onChange={(e) => setVal((v) => ({ ...v, [l.id]: e.target.value }))}
                className="tabular h-12 w-16 rounded-xl border-0 bg-black/40 text-center text-2xl font-bold text-white outline-none ring-1 ring-white/10 focus:ring-2 focus:ring-brand-500"
              />
              <button type="button" aria-label={`${l.name}: one more`} className={btn} onClick={() => step(l.id, 1)}><Plus className="h-5 w-5" /></button>
            </div>
          ))}
          <p className="pt-2 text-right text-zinc-400">Total <b className="tabular text-xl text-white">{total}</b></p>
          {error && <Alert>{error}</Alert>}
        </div>
      )}
    </Modal>
  )
}
