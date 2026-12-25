import { Archive, RotateCcw, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { ProductPhoto } from '../components/ProductPhoto'
import { useToast } from '../components/Toast'
import { Alert, Badge, Button, Card, EmptyState, Modal, PageHeader, Spinner } from '../components/ui'
import { errorText } from '../lib/data'
import { formatDate, formatNumber } from '../lib/format'
import { supabase } from '../lib/supabase'

interface Row {
  kind: 'item' | 'lot'
  id: string
  label: string
  name: string | null
  photo_path: string | null
  photo_url: string | null
  archived_at: string
  reason: string | null
  sold_lines: number
  stock: number
}

export default function ArchivePage() {
  const toast = useToast()
  const [rows, setRows] = useState<Row[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [asking, setAsking] = useState<Row | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    const { data, error } = await supabase!.rpc('archived_list')
    setError(error ? errorText(error) : null)
    setRows((data as Row[]) ?? [])
  }, [])
  useEffect(() => {
    load()
  }, [load])

  async function restore(r: Row) {
    setBusy(r.id)
    const { error } = await supabase!.rpc(r.kind === 'item' ? 'restore_products' : 'restore_lots', { p_ids: [r.id] })
    setBusy(null)
    if (error) return toast.error(errorText(error))
    toast.success(`${r.label} is back`)
    load()
  }
  async function remove(r: Row) {
    setBusy(r.id)
    const { data, error } = await supabase!.rpc(r.kind === 'item' ? 'delete_products' : 'delete_lots', { p_ids: [r.id] })
    setBusy(null)
    setAsking(null)
    if (error) return toast.error(errorText(error))
    const res = (data as { result: string; photo_path?: string | null }[])?.[0]
    if (res?.result === 'deleted') {
      if (res.photo_path) await supabase!.storage.from('product-photos').remove([res.photo_path])
      toast.success('Deleted for ever')
    } else toast.error('It has sales, so it stays archived.')
    load()
  }

  return (
    <div className="animate-fade-up mx-auto max-w-3xl">
      <PageHeader title="Archived items" subtitle="Hidden from search, stock and lists. Old sales and profit still use them." />
      {error && <div className="mb-4"><Alert>{error}</Alert></div>}
      <Card>
        {!rows ? (
          <div className="flex justify-center py-14"><Spinner /></div>
        ) : rows.length === 0 ? (
          <EmptyState icon={<Archive className="h-6 w-6" />} title="Nothing archived">When you delete an item that already has sales, it comes here.</EmptyState>
        ) : (
          <ul className="divide-y divide-white/[0.06]">
            {rows.map((r) => (
              <li key={r.id} className="px-4 py-4 sm:px-5">
                <div className="flex gap-3">
                  {(r.photo_path || r.photo_url) && <ProductPhoto path={r.photo_path} link={r.photo_url} className="h-14 w-14" />}
                  <div className="min-w-0 flex-1">
                    <p className="text-lg font-semibold break-words">{r.label} {r.kind === 'lot' && <Badge>one purchase</Badge>}</p>
                    <p className="text-sm text-zinc-400">
                      {[r.name, `archived ${formatDate(r.archived_at.slice(0, 10))}`, `${formatNumber(r.sold_lines)} sale${Number(r.sold_lines) === 1 ? '' : 's'}`, Number(r.stock) !== 0 && `${formatNumber(r.stock)} in stock when restored`].filter(Boolean).join(' · ')}
                    </p>
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <Button variant="secondary" loading={busy === r.id && !asking} icon={<RotateCcw className="h-4 w-4" />} onClick={() => restore(r)}>Restore</Button>
                  {Number(r.sold_lines) === 0
                    ? <Button variant="ghost" icon={<Trash2 className="h-4 w-4" />} onClick={() => setAsking(r)}>Delete for ever</Button>
                    : <span className="text-sm text-zinc-500">Can’t be deleted for ever: old profit reports need it.</span>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Modal
        open={!!asking}
        onClose={() => setAsking(null)}
        title={`Delete ${asking?.label ?? ''} for ever?`}
        footer={<>
          <Button size="lg" variant="secondary" onClick={() => setAsking(null)}>Cancel</Button>
          <Button size="lg" variant="danger" loading={!!busy} onClick={() => remove(asking!)}>Delete for ever</Button>
        </>}
      >
        <p className="text-zinc-300">Are you sure? This cannot be undone.</p>
      </Modal>
    </div>
  )
}
