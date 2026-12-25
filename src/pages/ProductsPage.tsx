import { ListChecks, Package, Plus, Trash2 } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { DeleteItemsModal, SelectBar, type Picked } from '../components/DeleteItems'
import { ItemSearch } from '../components/ItemSearch'
import { ProductPhoto } from '../components/ProductPhoto'
import { Alert, Button, Card, EmptyState, Field, IconButton, Input, Modal, PageHeader, Spinner } from '../components/ui'
import { errorText, toggled } from '../lib/data'
import { formatNumber } from '../lib/format'
import { supabase } from '../lib/supabase'

export interface Product {
  id: string
  model_no: string
  model_key: string
  name: string | null
  description: string | null
  category: string | null
  photo_path: string | null
  photo_url: string | null
  active: boolean
  archived_at: string | null
}

const PAGE = 60

function NewProductModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const navigate = useNavigate()
  const [f, setF] = useState({ model_no: '', name: '', description: '', category: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (open) {
      setF({ model_no: '', name: '', description: '', category: '' })
      setError(null)
    }
  }, [open])
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!f.model_no.trim()) return setError('Please enter the model number.')
    setBusy(true)
    const { data, error } = await supabase!
      .from('products')
      .insert({
        model_no: f.model_no.trim(),
        name: f.name.trim() || null,
        description: f.description.trim() || null,
        category: f.category.trim() || null,
      })
      .select('id')
      .single()
    setBusy(false)
    if (error) return setError(/duplicate|unique/i.test(error.message) ? 'This model number already exists. Search for it instead.' : errorText(error))
    navigate(`/products/${data.id}`)
  }
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add an item"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" form="new-product" loading={busy}>Add</Button>
        </>
      }
    >
      <form id="new-product" onSubmit={submit} className="space-y-4">
        <Field label="Model number"><Input value={f.model_no} onChange={set('model_no')} autoFocus autoCapitalize="characters" /></Field>
        <Field label="Name (optional)"><Input value={f.name} onChange={set('name')} placeholder="e.g. Crystal chandelier 8 arm" /></Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Size / description"><Input value={f.description} onChange={set('description')} /></Field>
          <Field label="Category"><Input value={f.category} onChange={set('category')} placeholder="e.g. Chandelier" /></Field>
        </div>
        <p className="text-sm text-zinc-400">After adding, you can add its stock and prices.</p>
        {error && <Alert>{error}</Alert>}
      </form>
    </Modal>
  )
}

export default function ProductsPage() {
  const [q, setQ] = useState('')
  const [items, setItems] = useState<Product[] | null>(null)
  const [count, setCount] = useState(0)
  const [limit, setLimit] = useState(PAGE)
  const [adding, setAdding] = useState(false)
  const [ticked, setTicked] = useState<Set<string> | null>(null)
  const [deleting, setDeleting] = useState<Picked[]>([])
  const [version, setVersion] = useState(0)
  const navigate = useNavigate()

  useEffect(() => {
    let alive = true
    const t = setTimeout(async () => {
      let query = supabase!.from('products').select('*', { count: 'exact' }).is('archived_at', null).order('model_key').limit(limit)
      const s = q.trim()
      if (s) {
        const key = s.replace(/[\s\-_./\\]+/g, '').toUpperCase().replace(/[%_,()]/g, '')
        const safe = s.replace(/[%_,()]/g, '')
        query = query.or(`model_key.ilike.%${key}%,name.ilike.%${safe}%,category.ilike.%${safe}%`)
      }
      const { data, count } = await query
      if (!alive) return
      setItems((data as Product[]) ?? [])
      setCount(count ?? 0)
    }, 250)
    return () => {
      alive = false
      clearTimeout(t)
    }
  }, [q, limit, version])
  useEffect(() => setTicked((t) => (t ? new Set() : t)), [q])

  return (
    <div className="animate-fade-up">
      <PageHeader
        title="All items"
        subtitle={items ? `${formatNumber(count)} items` : 'Change name, photo, prices or stock of any item'}
        actions={
          <>
            {!!items?.length && !ticked && <Button variant="secondary" icon={<ListChecks className="h-4 w-4" />} onClick={() => setTicked(new Set())}>Select</Button>}
            <Button icon={<Plus className="h-4 w-4" />} onClick={() => setAdding(true)}>Add item</Button>
          </>
        }
      />
      <div className="mb-4">
        <ItemSearch big={false} value={q} onChange={(v) => { setQ(v); setLimit(PAGE) }} onPick={(x) => navigate(`/products/${x.product_id}`)} onEnter={() => {}} placeholder="Search model, name or category" />
      </div>
      <Card>
        {items === null ? (
          <div className="flex justify-center py-14"><Spinner /></div>
        ) : items.length === 0 ? (
          <EmptyState icon={<Package className="h-6 w-6" />} title={q ? 'No match' : 'No items yet'}>
            {q ? 'Try another search.' : 'Upload an Excel or add an item.'}
          </EmptyState>
        ) : (
          <ul className="divide-y divide-white/[0.06]">
            {items.map((p) => (
              <li key={p.id} className="flex items-center">
                {ticked && (
                  <input type="checkbox" aria-label={`Select ${p.model_no}`} checked={ticked.has(p.id)} onChange={() => setTicked(toggled(ticked, p.id))} className="ml-4 h-6 w-6 shrink-0 accent-[#ed1c24] sm:ml-5" />
                )}
                <Link
                  to={`/products/${p.id}`}
                  onClick={(e) => {
                    if (!ticked) return
                    e.preventDefault()
                    setTicked(toggled(ticked, p.id))
                  }}
                  className="flex min-w-0 flex-1 items-center gap-4 px-4 py-3 hover:bg-white/[0.03] sm:px-5"
                >
                  <ProductPhoto path={p.photo_path} link={p.photo_url} className="h-14 w-14" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-lg font-semibold break-words">{p.model_no}</span>
                    <span className="block truncate text-sm text-zinc-400">{[p.name, p.description, p.category].filter(Boolean).join(' · ') || '—'}</span>
                  </span>
                </Link>
                {!ticked && <IconButton label={`Delete ${p.model_no}`} className="mr-2 h-11 w-11 sm:mr-4" onClick={() => setDeleting([{ product_id: p.id, model_no: p.model_no }])}><Trash2 className="h-4 w-4" /></IconButton>}
              </li>
            ))}
          </ul>
        )}
        {items && items.length < count && (
          <div className="border-t border-white/[0.06] p-3 text-center">
            <Button variant="ghost" onClick={() => setLimit((l) => l + PAGE)}>Show more</Button>
          </div>
        )}
      </Card>
      {ticked && items && (
        <SelectBar
          count={ticked.size}
          total={items.length}
          onCancel={() => setTicked(null)}
          onAll={() => setTicked(new Set(ticked.size === items.length ? [] : items.map((p) => p.id)))}
          onDelete={() => setDeleting(items.filter((p) => ticked.has(p.id)).map((p) => ({ product_id: p.id, model_no: p.model_no })))}
        />
      )}
      <DeleteItemsModal items={deleting} onClose={() => setDeleting([])} onDone={() => { setDeleting([]); setTicked(null); setVersion((v) => v + 1) }} />
      <p className="mt-4 text-center text-sm"><Link to="/archive" className="text-zinc-400 hover:text-white">Archived items →</Link></p>
      <NewProductModal open={adding} onClose={() => setAdding(false)} />
    </div>
  )
}
