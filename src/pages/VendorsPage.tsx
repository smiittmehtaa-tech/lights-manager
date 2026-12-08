import { Factory, Pencil, Phone, Plus, Search } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { useToast } from '../components/Toast'
import { Alert, Badge, Button, Card, EmptyState, Field, IconButton, Input, Modal, PageHeader, Spinner, Toggle } from '../components/ui'
import { fetchVendors, type Vendor } from '../lib/data'
import { supabase } from '../lib/supabase'

const empty = { name: '', contact_person: '', phone: '', wechat: '', email: '', address: '', notes: '', active: true }

export function VendorModal({
  open,
  vendor,
  onClose,
  onSaved,
}: {
  open: boolean
  vendor: Vendor | null
  onClose: () => void
  onSaved: (v: Vendor) => void
}) {
  const [f, setF] = useState(empty)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (!open) return
    setError(null)
    setF(
      vendor
        ? {
            name: vendor.name,
            contact_person: vendor.contact_person ?? '',
            phone: vendor.phone ?? '',
            wechat: vendor.wechat ?? '',
            email: vendor.email ?? '',
            address: vendor.address ?? '',
            notes: vendor.notes ?? '',
            active: vendor.active,
          }
        : empty,
    )
  }, [open, vendor])

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!f.name.trim()) return setError('Please enter the vendor name.')
    setBusy(true)
    const row = Object.fromEntries(
      Object.entries(f).map(([k, v]) => [k, typeof v === 'string' ? v.trim() || null : v]),
    ) as Record<string, unknown>
    row.name = f.name.trim()
    const res = vendor
      ? await supabase!.from('vendors').update(row).eq('id', vendor.id).select().single()
      : await supabase!.from('vendors').insert(row).select().single()
    setBusy(false)
    if (res.error) {
      return setError(/duplicate|unique/i.test(res.error.message) ? 'A vendor with this name already exists.' : res.error.message)
    }
    onSaved(res.data as Vendor)
  }

  const set = (k: keyof typeof empty) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={vendor ? 'Edit vendor' : 'Add vendor'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" form="vendor-form" loading={busy}>Save</Button>
        </>
      }
    >
      <form id="vendor-form" onSubmit={submit} className="space-y-4">
        <Field label="Vendor name">
          <Input value={f.name} onChange={set('name')} placeholder="e.g. Foshan Crystal Lighting" autoFocus />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Contact person"><Input value={f.contact_person} onChange={set('contact_person')} /></Field>
          <Field label="Phone / WhatsApp"><Input value={f.phone} onChange={set('phone')} inputMode="tel" /></Field>
          <Field label="WeChat"><Input value={f.wechat} onChange={set('wechat')} /></Field>
          <Field label="Email"><Input value={f.email} onChange={set('email')} inputMode="email" /></Field>
        </div>
        <Field label="Address"><Input value={f.address} onChange={set('address')} /></Field>
        <Field label="Notes"><Input value={f.notes} onChange={set('notes')} /></Field>
        {vendor && <Toggle checked={f.active} onChange={(v) => setF({ ...f, active: v })} label="Active" description="Switched-off vendors are hidden when importing." />}
        {error && <Alert>{error}</Alert>}
      </form>
    </Modal>
  )
}

export default function VendorsPage() {
  const toast = useToast()
  const [vendors, setVendors] = useState<Vendor[] | null>(null)
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState<Vendor | null>(null)

  const load = useCallback(() => fetchVendors().then(setVendors), [])
  useEffect(() => {
    load()
  }, [load])

  const list = useMemo(() => {
    const t = q.trim().toLowerCase()
    return (vendors ?? []).filter((v) => !t || `${v.name} ${v.contact_person ?? ''} ${v.phone ?? ''}`.toLowerCase().includes(t))
  }, [vendors, q])

  return (
    <div className="animate-fade-up">
      <PageHeader
        title="Vendors"
        subtitle="Your suppliers in China."
        actions={<Button icon={<Plus className="h-4 w-4" />} onClick={() => { setEditing(null); setOpen(true) }}>Add vendor</Button>}
      />
      <Card>
        <div className="border-b border-white/[0.06] p-4">
          <div className="relative max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
            <Input placeholder="Search vendor" value={q} onChange={(e) => setQ(e.target.value)} className="pl-9" />
          </div>
        </div>
        {vendors === null ? (
          <div className="flex justify-center py-14"><Spinner /></div>
        ) : list.length === 0 ? (
          <EmptyState icon={<Factory className="h-6 w-6" />} title={vendors.length ? 'No match' : 'No vendors yet'}>
            {vendors.length ? 'Try another search.' : 'Add your first vendor, or add one while importing an Excel.'}
          </EmptyState>
        ) : (
          <ul className="divide-y divide-white/[0.06]">
            {list.map((v) => (
              <li key={v.id} className="flex items-center gap-4 px-4 py-3.5 sm:px-5">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/[0.06] text-zinc-300">
                  <Factory className="h-5 w-5" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-2 font-medium">
                    {v.name} {!v.active && <Badge>Off</Badge>}
                  </p>
                  <p className="truncate text-sm text-zinc-400">
                    {[v.contact_person, v.wechat && `WeChat ${v.wechat}`].filter(Boolean).join(' · ') || '—'}
                  </p>
                </div>
                {v.phone && (
                  <a href={`tel:${v.phone}`} className="hidden items-center gap-1.5 text-sm text-zinc-400 hover:text-white sm:flex">
                    <Phone className="h-4 w-4" /> {v.phone}
                  </a>
                )}
                <IconButton label="Edit" onClick={() => { setEditing(v); setOpen(true) }}>
                  <Pencil className="h-4 w-4" />
                </IconButton>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <VendorModal
        open={open}
        vendor={editing}
        onClose={() => setOpen(false)}
        onSaved={() => {
          setOpen(false)
          toast.success('Vendor saved')
          load()
        }}
      />
    </div>
  )
}
