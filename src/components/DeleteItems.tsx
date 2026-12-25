import { PackageMinus, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { errorText } from '../lib/data'
import { formatNumber } from '../lib/format'
import { supabase } from '../lib/supabase'
import { useToast } from './Toast'
import { Alert, Button, Modal } from './ui'

export interface Picked {
  product_id: string
  model_no: string
}
const names = (xs: { model_no: string }[]) => xs.slice(0, 6).map((x) => x.model_no).join(', ') + (xs.length > 6 ? ` and ${xs.length - 6} more` : '')
const few = (n: number) => `${formatNumber(n)} item${n === 1 ? '' : 's'}`

/** "Are you sure?" for one or many items. On the Stock page it also offers to only empty the stock. */
export function DeleteItemsModal({ items, place, stock, onClose, onDone }: {
  items: Picked[]
  /** show "Remove from stock only"; id null = every place */
  stock?: boolean
  place?: { id: string; name: string } | null
  onClose: () => void
  onDone: () => void
}) {
  const toast = useToast()
  const [busy, setBusy] = useState<'stock' | 'delete' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [archived, setArchived] = useState<{ model_no: string }[] | null>(null)
  const [deleted, setDeleted] = useState(0)
  const open = items.length > 0
  useEffect(() => {
    if (open) {
      setError(null)
      setArchived(null)
    }
  }, [open])
  const ids = items.map((i) => i.product_id)

  async function clear() {
    setBusy('stock')
    const { error } = await supabase!.rpc('clear_stock', { p_product_ids: ids, p_location_id: place?.id ?? null })
    setBusy(null)
    if (error) return setError(errorText(error))
    toast.success(`${few(items.length)} removed from stock`)
    onDone()
  }
  async function remove() {
    setBusy('delete')
    const { data, error } = await supabase!.rpc('delete_products', { p_ids: ids })
    setBusy(null)
    if (error) return setError(errorText(error))
    const rows = (data as { model_no: string; result: string; photo_path: string | null }[]) ?? []
    const photos = rows.filter((r) => r.result === 'deleted' && r.photo_path).map((r) => r.photo_path!)
    if (photos.length) await supabase!.storage.from('product-photos').remove(photos)
    const kept = rows.filter((r) => r.result === 'archived')
    if (!kept.length) {
      toast.success(`${few(rows.length)} deleted`)
      return onDone()
    }
    setDeleted(rows.length - kept.length)
    setArchived(kept)
  }

  if (archived) {
    return (
      <Modal open={open} onClose={onDone} title="Archived, not deleted" footer={<Button size="lg" onClick={onDone}>OK</Button>}>
        <div className="space-y-3 text-zinc-300">
          {deleted > 0 && <p>{few(deleted)} deleted.</p>}
          <p><b className="text-white">{names(archived)}</b> already {archived.length === 1 ? 'has' : 'have'} sales. Deleting would break your old profit reports, so {archived.length === 1 ? 'it was' : 'they were'} archived instead.</p>
          <p>Archived items don’t show in search, stock or lists. You can bring them back from <b className="text-white">Archived items</b> in the menu.</p>
        </div>
      </Modal>
    )
  }
  return (
    <Modal open={open} onClose={onClose} title={items.length === 1 ? `Delete ${items[0]?.model_no}?` : `Delete ${few(items.length)}?`} footer={<Button size="lg" variant="secondary" onClick={onClose}>Cancel</Button>}>
      <div className="space-y-4">
        {items.length > 1 && <p className="break-words text-zinc-300">{names(items)}</p>}
        {stock && (
          <div className="rounded-2xl bg-white/[0.04] p-4 ring-1 ring-white/[0.08]">
            <p className="mb-3 text-zinc-300">Stock becomes 0 {place ? `at ${place.name}` : 'in every place'}. The item, its prices and photo stay.</p>
            <Button size="lg" variant="secondary" className="w-full" loading={busy === 'stock'} disabled={!!busy} icon={<PackageMinus className="h-5 w-5" />} onClick={clear}>
              Remove from stock only
            </Button>
          </div>
        )}
        <div className="rounded-2xl bg-brand-500/[0.07] p-4 ring-1 ring-brand-500/25">
          <p className="mb-3 text-zinc-300"><b className="text-white">Are you sure? This cannot be undone.</b> The item, its stock in every place, prices and photo are deleted. Items that have sales are archived instead.</p>
          <Button size="lg" variant="danger" className="w-full" loading={busy === 'delete'} disabled={!!busy} icon={<Trash2 className="h-5 w-5" />} onClick={remove}>
            {stock ? 'Delete the item completely' : 'Delete'}
          </Button>
        </div>
        {error && <Alert>{error}</Alert>}
      </div>
    </Modal>
  )
}

/** Bar at the bottom while ticking several items. */
export function SelectBar({ count, total, onAll, onCancel, onDelete }: { count: number; total: number; onAll: () => void; onCancel: () => void; onDelete: () => void }) {
  return (
    <div className="fixed inset-x-0 bottom-20 z-30 flex justify-center px-3 lg:bottom-6 lg:pl-64">
      <div className="flex w-full max-w-xl items-center gap-2 rounded-2xl bg-zinc-800 p-2.5 shadow-2xl shadow-black/70 ring-1 ring-white/15">
        <Button variant="ghost" onClick={onCancel}>Cancel</Button>
        <Button variant="ghost" onClick={onAll}>{count === total ? 'Untick all' : `Tick all ${formatNumber(total)}`}</Button>
        <Button variant="danger" className="ml-auto" disabled={!count} icon={<Trash2 className="h-4 w-4" />} onClick={onDelete}>Delete {count || ''}</Button>
      </div>
    </div>
  )
}
