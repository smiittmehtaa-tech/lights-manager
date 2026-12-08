import { Building2, MapPin, Pencil, Percent, Plus, Scale, Store, Warehouse } from 'lucide-react'
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { useToast } from '../components/Toast'
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  IconButton,
  Input,
  Modal,
  PageHeader,
  Segmented,
  Select,
  Spinner,
  Toggle,
} from '../components/ui'
import { useAuth, type AppSettings } from '../lib/auth'
import { supabase } from '../lib/supabase'

type Kind = 'godown' | 'shop' | 'state' | 'other'
interface Location {
  id: string
  name: string
  kind: Kind
  city: string | null
  state: string | null
  active: boolean
}
const kindLabel: Record<Kind, string> = { godown: 'Godown', shop: 'Shop', state: 'Other state', other: 'Other' }
const kindIcon: Record<Kind, ReactNode> = {
  godown: <Warehouse className="h-4 w-4" />,
  shop: <Store className="h-4 w-4" />,
  state: <MapPin className="h-4 w-4" />,
  other: <MapPin className="h-4 w-4" />,
}

function Section({ icon, title, text, children }: { icon: ReactNode; title: string; text: string; children: ReactNode }) {
  return (
    <Card className="p-5 sm:p-6">
      <div className="mb-5 flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-600">{icon}</span>
        <div>
          <h2 className="font-semibold">{title}</h2>
          <p className="text-sm text-zinc-500">{text}</p>
        </div>
      </div>
      {children}
    </Card>
  )
}

function LocationModal({
  open,
  location,
  onClose,
  onSaved,
}: {
  open: boolean
  location: Location | null
  onClose: () => void
  onSaved: () => void
}) {
  const [name, setName] = useState('')
  const [kind, setKind] = useState<Kind>('shop')
  const [city, setCity] = useState('')
  const [state, setState] = useState('')
  const [active, setActive] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setName(location?.name ?? '')
    setKind(location?.kind ?? 'shop')
    setCity(location?.city ?? 'Mumbai')
    setState(location?.state ?? 'Maharashtra')
    setActive(location?.active ?? true)
    setError(null)
  }, [open, location])

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!name.trim()) return setError('Please enter a name.')
    setBusy(true)
    const row = { name: name.trim(), kind, city: city.trim() || null, state: state.trim() || null, active }
    const { error } = location
      ? await supabase!.from('locations').update(row).eq('id', location.id)
      : await supabase!.from('locations').insert(row)
    setBusy(false)
    if (error) return setError(/duplicate|unique/i.test(error.message) ? 'A location with this name already exists.' : error.message)
    onSaved()
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={location ? 'Edit location' : 'Add a location'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" form="loc-form" loading={busy}>Save</Button>
        </>
      }
    >
      <form id="loc-form" onSubmit={submit} className="space-y-5">
        <Field label="Name">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Lohar Chawl Shop" autoFocus />
        </Field>
        <Field label="Type">
          <Select value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
            {Object.entries(kindLabel).map(([k, l]) => (
              <option key={k} value={k}>{l}</option>
            ))}
          </Select>
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label="City"><Input value={city} onChange={(e) => setCity(e.target.value)} /></Field>
          <Field label="State"><Input value={state} onChange={(e) => setState(e.target.value)} /></Field>
        </div>
        <Toggle checked={active} onChange={setActive} label="In use" description="Switched-off locations are hidden when entering sales." />
        {error && <Alert>{error}</Alert>}
      </form>
    </Modal>
  )
}

export default function SettingsPage() {
  const { settings, reloadSettings, profile } = useAuth()
  const toast = useToast()
  const [form, setForm] = useState<AppSettings | null>(null)
  const [saving, setSaving] = useState(false)
  const [locations, setLocations] = useState<Location[] | null>(null)
  const [locOpen, setLocOpen] = useState(false)
  const [editingLoc, setEditingLoc] = useState<Location | null>(null)

  useEffect(() => {
    if (settings) setForm({ ...settings })
  }, [settings])

  const loadLocations = useCallback(async () => {
    const { data } = await supabase!.from('locations').select('*').order('kind').order('name')
    setLocations((data as Location[]) ?? [])
  }, [])
  useEffect(() => {
    loadLocations()
  }, [loadLocations])

  if (profile?.role !== 'owner') return null

  const dirty =
    !!form &&
    !!settings &&
    (form.business_name !== settings.business_name ||
      form.gst_enabled !== settings.gst_enabled ||
      Number(form.gst_rate) !== Number(settings.gst_rate) ||
      form.default_profit_basis !== settings.default_profit_basis)

  async function save() {
    if (!form) return
    const rate = Number(form.gst_rate)
    if (!form.business_name.trim()) return toast.error('Business name cannot be empty.')
    if (!(rate >= 0 && rate <= 100)) return toast.error('GST rate must be between 0 and 100.')
    setSaving(true)
    const { error } = await supabase!
      .from('app_settings')
      .update({
        business_name: form.business_name.trim(),
        gst_enabled: form.gst_enabled,
        gst_rate: rate,
        default_profit_basis: form.default_profit_basis,
      })
      .eq('id', 1)
    setSaving(false)
    if (error) return toast.error(error.message)
    await reloadSettings()
    toast.success('Settings saved')
  }

  return (
    <div className="animate-fade-up">
      <PageHeader
        title="Settings"
        subtitle="Only you (the owner) can see and change these."
        actions={
          <Button onClick={save} loading={saving} disabled={!dirty}>
            Save changes
          </Button>
        }
      />

      {!form ? (
        <div className="flex justify-center py-16"><Spinner /></div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          <Section icon={<Building2 className="h-5 w-5" />} title="Business" text="Shown in the menu and on exports.">
            <Field label="Business name">
              <Input value={form.business_name} onChange={(e) => setForm({ ...form, business_name: e.target.value })} />
            </Field>
          </Section>

          <Section icon={<Scale className="h-5 w-5" />} title="Profit is worked out on" text="Reports open with this. You can switch on any report.">
            <Segmented
              value={form.default_profit_basis}
              onChange={(v) => setForm({ ...form, default_profit_basis: v })}
              options={[
                { value: 'wholesale', label: 'Wholesale price' },
                { value: 'landing', label: 'Landing cost' },
              ]}
            />
          </Section>

          <Section icon={<Percent className="h-5 w-5" />} title="GST" text="Off by default. Turn on if selling prices include GST.">
            <div className="space-y-5">
              <Toggle
                checked={form.gst_enabled}
                onChange={(v) => setForm({ ...form, gst_enabled: v })}
                label="Allow “price includes GST” on sales"
                description="When on, GST is removed from the selling price before profit is worked out."
              />
              {form.gst_enabled && (
                <Field label="GST rate (%)">
                  <Input
                    type="number"
                    inputMode="decimal"
                    min={0}
                    max={100}
                    step="0.01"
                    value={form.gst_rate}
                    onChange={(e) => setForm({ ...form, gst_rate: e.target.value as unknown as number })}
                    className="max-w-32"
                  />
                </Field>
              )}
            </div>
          </Section>

          <Card className="lg:col-span-2">
            <div className="flex items-center justify-between gap-3 border-b border-zinc-100 p-5 sm:px-6">
              <div className="flex items-start gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-600">
                  <Store className="h-5 w-5" />
                </span>
                <div>
                  <h2 className="font-semibold">Shops &amp; locations</h2>
                  <p className="text-sm text-zinc-500">Godown, Mumbai shops and other states.</p>
                </div>
              </div>
              <Button size="sm" icon={<Plus className="h-4 w-4" />} onClick={() => { setEditingLoc(null); setLocOpen(true) }}>
                Add
              </Button>
            </div>
            {locations === null ? (
              <div className="flex justify-center py-10"><Spinner /></div>
            ) : locations.length === 0 ? (
              <EmptyState icon={<Store className="h-6 w-6" />} title="No locations yet" />
            ) : (
              <ul className="divide-y divide-zinc-100">
                {locations.map((l) => (
                  <li key={l.id} className="flex items-center gap-3 px-5 py-3 sm:px-6">
                    <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-zinc-100 text-zinc-600">{kindIcon[l.kind]}</span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{l.name}</p>
                      <p className="text-xs text-zinc-500">
                        {kindLabel[l.kind]}
                        {l.city ? ` · ${l.city}` : ''}
                        {l.state ? `, ${l.state}` : ''}
                      </p>
                    </div>
                    {!l.active && <Badge>Off</Badge>}
                    <IconButton label="Edit" onClick={() => { setEditingLoc(l); setLocOpen(true) }}>
                      <Pencil className="h-4 w-4" />
                    </IconButton>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}

      <LocationModal
        open={locOpen}
        location={editingLoc}
        onClose={() => setLocOpen(false)}
        onSaved={() => {
          setLocOpen(false)
          toast.success('Location saved')
          loadLocations()
        }}
      />
    </div>
  )
}
