import { Building2, Eye, MapPin, Pencil, Percent, Plus, Store, Warehouse } from 'lucide-react'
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
  cx,
} from '../components/ui'
import { useAuth, type AppSettings } from '../lib/auth'
import { supabase } from '../lib/supabase'

import { kindLabel, type Location, type LocationKind as Kind } from '../lib/data'

interface RolePerms {
  role: 'admin' | 'staff'
  see_landing: boolean
  see_wholesale: boolean
  see_rmb: boolean
  see_vendor: boolean
  see_profit: boolean
  see_selling_prices: boolean
  see_stock: boolean
  can_transfer: boolean
  can_choose_basis: boolean
}
const PERM_ROWS: { key: Exclude<keyof RolePerms, 'role'>; label: string; text: string }[] = [
  { key: 'see_stock', label: 'Stock & where goods are', text: 'Stock screen and stock on Check price' },
  { key: 'see_selling_prices', label: 'Quote & final prices', text: 'Shop selling prices on Check price' },
  { key: 'see_wholesale', label: 'Wholesale price', text: '' },
  { key: 'see_landing', label: 'Landing price', text: '' },
  { key: 'see_rmb', label: 'RMB price', text: 'Vendor price in China' },
  { key: 'see_vendor', label: 'Vendor names', text: '' },
  { key: 'see_profit', label: 'Profit & reports', text: '' },
  { key: 'can_transfer', label: 'Move goods', text: 'Between shops and godowns' },
  { key: 'can_choose_basis', label: 'Choose landing or wholesale on a sale', text: 'The choice at the end of the Sell page' },
]

function Slider({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between text-sm">
        <span className="text-zinc-300">{label}</span>
        <span className="flex items-center gap-1">
          +
          <input
            type="number"
            inputMode="decimal"
            min={0}
            value={value}
            onChange={(e) => onChange(Math.max(0, Number(e.target.value) || 0))}
            className="h-8 w-16 rounded-lg border-0 bg-black/30 px-2 text-right tabular text-white ring-1 ring-white/10 outline-none focus:ring-2 focus:ring-brand-500"
          />
          %
        </span>
      </div>
      <input type="range" min={0} max={200} step={1} value={value} onChange={(e) => onChange(Number(e.target.value))} className="w-full accent-[#ed1c24]" />
    </div>
  )
}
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
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-500/15 text-brand-400">{icon}</span>
        <div>
          <h2 className="font-semibold">{title}</h2>
          <p className="text-sm text-zinc-400">{text}</p>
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
  const [basis, setBasis] = useState<'landing' | 'wholesale'>('landing')
  const [quote, setQuote] = useState(60)
  const [final, setFinal] = useState(40)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setName(location?.name ?? '')
    setKind(location?.kind ?? 'shop')
    setCity(location?.city ?? 'Mumbai')
    setState(location?.state ?? 'Maharashtra')
    setActive(location?.active ?? true)
    setBasis(location?.profit_basis ?? 'landing')
    setQuote(Number(location?.quote_markup_pct ?? 60))
    setFinal(Number(location?.final_markup_pct ?? 40))
    setError(null)
  }, [open, location])

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!name.trim()) return setError('Please enter a name.')
    setBusy(true)
    const row = {
      name: name.trim(), kind, city: city.trim() || null, state: state.trim() || null, active,
      profit_basis: basis, quote_markup_pct: quote, final_markup_pct: final,
    }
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
        <div className="space-y-4 rounded-2xl bg-white/[0.03] p-4 ring-1 ring-white/[0.06]">
          <Field label="Profit of this place is worked out on">
            <Segmented
              value={basis}
              onChange={setBasis}
              options={[
                { value: 'landing', label: 'Landing price' },
                { value: 'wholesale', label: 'Wholesale price' },
              ]}
            />
          </Field>
          <Slider label={`Quote price = ${basis}`} value={quote} onChange={setQuote} />
          <Slider label={`Final price = ${basis}`} value={final} onChange={setFinal} />
          <p className="text-sm text-zinc-400">
            Example: {basis} ₹1,000 → quote <b className="text-zinc-200">₹{Math.round(1000 * (1 + quote / 100)).toLocaleString('en-IN')}</b>, final{' '}
            <b className="text-zinc-200">₹{Math.round(1000 * (1 + final / 100)).toLocaleString('en-IN')}</b>
          </p>
          {final > quote && <p className="text-sm text-amber-300">Final price is higher than quote price — is that right?</p>}
        </div>
        <Toggle checked={active} onChange={setActive} label="In use" description="Switched-off locations are hidden when entering sales." />
        {error && <Alert>{error}</Alert>}
      </form>
    </Modal>
  )
}

export default function SettingsPage() {
  const { settings, reloadSettings, perms } = useAuth()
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
    const { data } = await supabase!.from('locations').select('*').order('sort_order').order('name')
    setLocations((data as Location[]) ?? [])
  }, [])
  useEffect(() => {
    loadLocations()
  }, [loadLocations])

  if (!perms.manage) return null

  const dirty =
    !!form &&
    !!settings &&
    (form.business_name !== settings.business_name ||
      form.gst_enabled !== settings.gst_enabled ||
      Number(form.gst_rate) !== Number(settings.gst_rate))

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
        subtitle="Only owners can see and change these."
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
            <div className="flex items-center justify-between gap-3 border-b border-white/[0.06] p-5 sm:px-6">
              <div className="flex items-start gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-500/15 text-brand-400">
                  <Store className="h-5 w-5" />
                </span>
                <div>
                  <h2 className="font-semibold">Shops &amp; locations</h2>
                  <p className="text-sm text-zinc-400">Profit base and selling prices for each shop and godown.</p>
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
              <ul className="divide-y divide-white/[0.06]">
                {locations.map((l) => (
                  <li key={l.id} className="flex items-center gap-3 px-5 py-3 sm:px-6">
                    <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/[0.07] text-zinc-300">{kindIcon[l.kind]}</span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{l.name}</p>
                      <p className="text-xs text-zinc-400">
                        {kindLabel[l.kind]}
                        {l.city ? ` · ${l.city}` : ''}
                      </p>
                    </div>
                    <div className="hidden text-right text-xs sm:block">
                      <p className="text-zinc-300">Profit on {l.profit_basis}</p>
                      <p className="text-zinc-500">quote +{Number(l.quote_markup_pct)}% · final +{Number(l.final_markup_pct)}%</p>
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
          <PermsCard />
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

// Shop logins never get these from here: see the profit basis on the Users page.
const COST_KEYS = ['see_landing', 'see_wholesale', 'see_rmb', 'see_vendor', 'see_profit', 'can_choose_basis']

function PermsCard() {
  const toast = useToast()
  const [rows, setRows] = useState<RolePerms[] | null>(null)
  useEffect(() => {
    supabase!
      .from('role_permissions')
      .select('*')
      .then(({ data }) => setRows(((data as RolePerms[]) ?? []).sort((a) => (a.role === 'admin' ? -1 : 1))))
  }, [])
  async function flip(role: 'admin' | 'staff', key: Exclude<keyof RolePerms, 'role'>, v: boolean) {
    setRows((rs) => rs!.map((r) => (r.role === role ? { ...r, [key]: v } : r)))
    const { error } = await supabase!.from('role_permissions').update({ [key]: v }).eq('role', role)
    if (error) {
      toast.error(error.message)
      setRows((rs) => rs!.map((r) => (r.role === role ? { ...r, [key]: !v } : r)))
    }
  }
  return (
    <Card className="lg:col-span-2">
      <div className="flex items-start gap-3 border-b border-white/[0.06] p-5 sm:px-6">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-500/15 text-brand-400">
          <Eye className="h-5 w-5" />
        </span>
        <div>
          <h2 className="font-semibold">Who can see what</h2>
          <p className="text-sm text-zinc-400">Owners always see everything. Shop logins never see landing price. Their wholesale and profit are set per person in Users & logins.</p>
        </div>
      </div>
      {!rows ? (
        <div className="flex justify-center py-10"><Spinner /></div>
      ) : (
        <div className="overflow-x-auto">
          <table className="min-w-full text-[15px]">
            <thead>
              <tr className="text-left text-xs uppercase tracking-wide text-zinc-500">
                <th className="px-5 py-3 font-medium sm:px-6" />
                {rows.map((r) => (
                  <th key={r.role} className="w-24 px-3 py-3 text-center font-medium">{r.role === 'admin' ? 'Admin' : 'Shop login'}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {PERM_ROWS.map((p) => (
                <tr key={p.key}>
                  <td className="px-5 py-3 sm:px-6">
                    <p className="font-medium">{p.label}</p>
                    {p.text && <p className="text-xs text-zinc-500">{p.text}</p>}
                  </td>
                  {rows.map((r) => r.role === 'staff' && COST_KEYS.includes(p.key) ? (
                    <td key={r.role} className="px-3 py-3 text-center text-sm text-zinc-500">{p.key === 'see_wholesale' || p.key === 'see_profit' ? 'per login' : 'never'}</td>
                  ) : (
                    <td key={r.role} className="px-3 py-3 text-center">
                      <button
                        role="switch"
                        aria-checked={r[p.key]}
                        aria-label={`${r.role} ${p.label}`}
                        onClick={() => flip(r.role, p.key, !r[p.key])}
                        className={cx('relative inline-flex h-7 w-12 items-center rounded-full transition-colors', r[p.key] ? 'bg-brand-500' : 'bg-white/15')}
                      >
                        <span className={cx('inline-block h-5 w-5 rounded-full bg-white shadow transition-transform', r[p.key] ? 'translate-x-6' : 'translate-x-1')} />
                      </button>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  )
}
