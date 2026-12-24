import { Package, Plus, Search } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ProductPhoto } from '../components/ProductPhoto'
import { Alert, Badge, Button, Card, EmptyState, Field, Input, Modal, PageHeader, Spinner } from '../components/ui'
import { errorText } from '../lib/data'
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

  useEffect(() => {
    let alive = true
    const t = setTimeout(async () => {
      let query = supabase!.from('products').select('*', { count: 'exact' }).order('model_key').limit(limit)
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
  }, [q, limit])

  return (
    <div className="animate-fade-up">
      <PageHeader
        title="All items"
        subtitle={items ? `${formatNumber(count)} items` : 'Change name, photo, prices or stock of any item'}
        actions={<Button icon={<Plus className="h-4 w-4" />} onClick={() => setAdding(true)}>Add item</Button>}
      />
      <div className="relative mb-4">
        <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-zinc-500" />
        <Input
          value={q}
          onChange={(e) => {
            setQ(e.target.value)
            setLimit(PAGE)
          }}
          placeholder="Search model, name or category"
          className="h-13 pl-12 text-lg"
          autoCapitalize="characters"
        />
      </div>
      <Card>
        {items === null ? (
          <div className="flex justify-center py-14"><Spinner /></div>
        ) : items.length === 0 ? (
          <EmptyState icon={<Package className="h-6 w-6" />} title={q ? 'No match' : 'No products yet'}>
            {q ? 'Try another search.' : 'Import an Excel or add a product.'}
          </EmptyState>
        ) : (
          <ul className="divide-y divide-white/[0.06]">
            {items.map((p) => (
              <li key={p.id}>
                <Link to={`/products/${p.id}`} className="flex items-center gap-4 px-4 py-3 hover:bg-white/[0.03] sm:px-5">
                  <ProductPhoto path={p.photo_path} link={p.photo_url} className="h-14 w-14" />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2 text-lg font-semibold">
                      {p.model_no} {!p.active && <Badge>Off</Badge>}
                    </span>
                    <span className="block truncate text-sm text-zinc-400">
                      {[p.name, p.description, p.category].filter(Boolean).join(' · ') || '—'}
                    </span>
                  </span>
                </Link>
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
      <NewProductModal open={adding} onClose={() => setAdding(false)} />
    </div>
  )
}
