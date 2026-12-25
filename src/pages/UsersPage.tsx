import {
  Check,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  MessageCircle,
  Pencil,
  Plus,
  Power,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  UserRoundX,
  UsersRound,
  Wand2,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { Avatar } from '../components/Layout'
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
  cx,
  Toggle } from '../components/ui'
import { adminUsers, type Access, type ManagedUser, type Me } from '../lib/adminUsers'
import { roleLabel, useAuth, type Role } from '../lib/auth'
import { formatDateTime } from '../lib/format'
import { APP_URL, USERNAME_RE, generatePassword } from '../lib/logins'
import { supabase } from '../lib/supabase'

interface Location {
  id: string
  name: string
  active: boolean
}

const roleTone: Record<Role, 'brand' | 'dark' | 'zinc'> = { owner: 'brand', admin: 'dark', staff: 'zinc' }
const roleHelp: Record<Role, string> = {
  owner: 'Sees and can change everything, in every shop: prices, profit, imports, users and settings.',
  admin: 'Sees what you allow in Settings → “Who can see what” (by default wholesale price and stock). Cannot change anything important.',
  staff: 'For one shop or person. Sells in its own shop and sees only its own sales. Never sees landing price.',
}

function validLogin(v: string) {
  const l = v.trim().toLowerCase()
  if (!l) return 'Please enter a username or email.'
  if (l.includes('@')) return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(l) ? null : 'That email does not look right.'
  return USERNAME_RE.test(l) ? null : 'Username: 3–30 small letters or numbers (dot, dash, underscore allowed). No spaces.'
}

// ------------------------------------------------------------------ password input
function PasswordInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [show, setShow] = useState(true)
  return (
    <div className="flex gap-2">
      <div className="relative flex-1">
        <Input
          type={show ? 'text' : 'password'}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoComplete="new-password"
          className="pr-11 font-mono tracking-wide"
          placeholder="At least 6 characters"
        />
        <button
          type="button"
          onClick={() => setShow((s) => !s)}
          className="absolute inset-y-0 right-0 flex w-11 items-center justify-center text-zinc-500 hover:text-white"
          aria-label={show ? 'Hide password' : 'Show password'}
        >
          {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
        </button>
      </div>
      <Button type="button" variant="secondary" icon={<Wand2 className="h-4 w-4" />} onClick={() => onChange(generatePassword())}>
        Make one
      </Button>
    </div>
  )
}

// ------------------------------------------------------------------ login details pop-up
function CopyRow({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl bg-white/[0.04] px-4 py-3 ring-1 ring-inset ring-white/[0.07]">
      <div className="min-w-0">
        <p className="text-xs text-zinc-400">{label}</p>
        <p className={cx('truncate text-[15px] font-semibold text-zinc-50', mono && 'font-mono tracking-wide')}>{value}</p>
      </div>
      <IconButton
        label={`Copy ${label}`}
        onClick={() => {
          navigator.clipboard?.writeText(value)
          setCopied(true)
          setTimeout(() => setCopied(false), 1500)
        }}
      >
        {copied ? <Check className="h-4 w-4 text-emerald-400" /> : <Copy className="h-4 w-4" />}
      </IconButton>
    </div>
  )
}

function CredentialsModal({
  creds,
  onClose,
}: {
  creds: { name: string; login: string; password: string; isNew: boolean } | null
  onClose: () => void
}) {
  if (!creds) return null
  const message =
    `*FL Lights app login*\n` +
    `Hello ${creds.name},\n\n` +
    `Open: ${APP_URL}\n` +
    `Username: ${creds.login}\n` +
    `Password: ${creds.password}\n\n` +
    `Tip: open the link on your phone and choose "Add to Home screen" / "Install app".`
  return (
    <Modal
      open
      onClose={onClose}
      title={creds.isNew ? 'Login created ✅' : 'Password changed ✅'}
      footer={
        <>
          <Button variant="secondary" onClick={() => navigator.clipboard?.writeText(message)} icon={<Copy className="h-4 w-4" />}>
            Copy all
          </Button>
          <a
            href={`https://wa.me/?text=${encodeURIComponent(message)}`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-[#25D366] px-4 text-sm font-medium text-white hover:bg-[#1fb857]"
          >
            <MessageCircle className="h-4 w-4" /> Share on WhatsApp
          </a>
          <Button variant="dark" onClick={onClose}>
            Done
          </Button>
        </>
      }
    >
      <p className="mb-4 text-sm text-zinc-300">
        Give these details to <b>{creds.name}</b>.
      </p>
      <div className="space-y-2.5">
        <CopyRow label="App link" value={APP_URL} />
        <CopyRow label="Username" value={creds.login} mono />
        <CopyRow label="Password" value={creds.password} mono />
      </div>
      <div className="mt-4">
        <Alert tone="amber">
          Note this password now. For safety it is stored scrambled and can’t be shown again — but you can always set a new one.
        </Alert>
      </div>
    </Modal>
  )
}

// ------------------------------------------------------------------ add / edit user
const NEW_ACCESS: Access = { profit_basis: 'landing', can_sell: true, see_own_profit: false, can_edit_today: true }

function UserFormModal({
  open,
  user,
  locations,
  onClose,
  onSaved,
  me,
}: {
  open: boolean
  user: ManagedUser | null // null = new
  locations: Location[]
  onClose: () => void
  onSaved: (created?: { name: string; login: string; password: string }) => void
  me: Me | null
}) {
  const toast = useToast()
  // The main owner's role can never change; only the main owner can give or take Owner.
  const roleLocked = !!user?.is_main_owner || (user?.role === 'owner' && !me?.is_main_owner) || user?.id === me?.id
  const isOwner = roleLocked
  const [name, setName] = useState('')
  const [login, setLogin] = useState('')
  const [role, setRole] = useState<Role>('staff')
  const [shop, setShop] = useState('')
  const [access, setAccess] = useState<Access>(NEW_ACCESS)
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setAccess(user ? { profit_basis: user.profit_basis ?? 'landing', can_sell: user.can_sell, see_own_profit: user.see_own_profit, can_edit_today: user.can_edit_today } : NEW_ACCESS)
    setName(user?.full_name ?? '')
    setLogin(user?.login ?? '')
    setRole(user?.role ?? 'staff')
    setShop(user?.default_location_id ?? '')
    setPassword(user ? '' : generatePassword())
    setError(null)
  }, [open, user])

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (!name.trim()) return setError('Please enter the person’s name.')
    const loginErr = validLogin(login)
    if (loginErr) return setError(loginErr)
    if (!user && password.length < 6) return setError('Password must be at least 6 characters.')
    if (!isOwner && role === 'staff' && !shop) return setError('Please choose the shop of this login.')
    // on landing basis profit is never shown: price minus profit would tell the landing price
    const rights: Access = { ...access, see_own_profit: access.see_own_profit && access.profit_basis === 'wholesale' }
    setBusy(true)
    try {
      if (!user) {
        const r = await adminUsers.create({
          full_name: name.trim(),
          login: login.trim().toLowerCase(),
          password,
          role,
          default_location_id: shop || null,
          ...(role === 'owner' ? NEW_ACCESS : rights),
        })
        onSaved({ name: name.trim(), login: r.login, password })
      } else {
        await adminUsers.update({
          id: user.id,
          full_name: name.trim(),
          ...(login.trim().toLowerCase() !== user.login ? { login: login.trim().toLowerCase() } : {}),
          ...(isOwner ? {} : { role, default_location_id: shop || null, ...(role === 'owner' ? {} : rights) }),
        })
        toast.success('Changes saved')
        onSaved()
      }
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={user ? `Edit ${user.full_name || user.login}` : 'Add a new login'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="user-form" loading={busy}>
            {user ? 'Save changes' : 'Create login'}
          </Button>
        </>
      }
    >
      <form id="user-form" onSubmit={submit} className="space-y-5">
        <Field label="Full name">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Ramesh Patil" autoFocus />
        </Field>
        <Field
          label="Username or email"
          hint="A simple username like “ramesh” is easiest for staff. Small letters, no spaces."
        >
          <Input
            value={login}
            onChange={(e) => setLogin(e.target.value)}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            placeholder="ramesh"
            className="font-mono"
          />
        </Field>

        {!isOwner && (
          <>
            <div>
              <span className="mb-1.5 block text-sm font-medium text-zinc-200">Role</span>
              <Segmented
                value={role}
                onChange={setRole}
                options={[
                  { value: 'staff' as Role, label: 'Shop' },
                  { value: 'admin' as Role, label: 'Admin' },
                  ...(me?.is_main_owner ? [{ value: 'owner' as Role, label: 'Owner' }] : []),
                ]}
              />
              <p className="mt-2 flex gap-2 text-xs text-zinc-400">
                <ShieldCheck className="h-4 w-4 shrink-0 text-zinc-500" />
                {roleHelp[role]}
              </p>
            </div>
            <Field label={role === 'staff' ? 'Shop' : 'Usual shop'} hint={role === 'staff' ? 'This login can sell only here, and sees only its own sales.' : 'Already chosen when this person enters a sale.'}>
              <Select value={shop} onChange={(e) => setShop(e.target.value)}>
                <option value="">{role === 'staff' ? 'Choose the shop…' : 'No fixed shop'}</option>
                {locations
                  .filter((l) => l.active || l.id === shop)
                  .map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
              </Select>
            </Field>
            {role !== 'owner' && (
              <div className="space-y-4 rounded-2xl bg-white/[0.03] p-4 ring-1 ring-white/[0.07]">
                <div>
                  <span className="mb-1.5 block text-sm font-medium text-zinc-200">Profit counted on</span>
                  <Segmented
                    value={access.profit_basis ?? 'landing'}
                    onChange={(b) => setAccess({ ...access, profit_basis: b })}
                    options={[{ value: 'landing' as const, label: 'Landing price' }, { value: 'wholesale' as const, label: 'Wholesale price' }]}
                  />
                  {role === 'staff' && (
                    <p className="mt-2 text-sm text-zinc-400">
                      {access.profit_basis === 'wholesale' ? 'This login sees the wholesale price. It never sees landing.' : 'This login sees no cost price at all.'}
                    </p>
                  )}
                </div>
                <Toggle checked={access.can_sell} onChange={(v) => setAccess({ ...access, can_sell: v })} label="Can add sales" />
                {role === 'staff' && (access.profit_basis === 'wholesale'
                  ? <Toggle checked={access.see_own_profit} onChange={(v) => setAccess({ ...access, see_own_profit: v })} label="Can see own profit" />
                  : <p className="text-sm text-zinc-500">Own profit can’t be shown on landing basis: price minus profit would tell your landing price.</p>)}
                <Toggle checked={access.can_edit_today} onChange={(v) => setAccess({ ...access, can_edit_today: v })} label="Can change or delete own sales of today" />
              </div>
            )}
          </>
        )}

        {!user && (
          <Field label="Password" hint="We made one for you. You can type your own instead.">
            <PasswordInput value={password} onChange={setPassword} />
          </Field>
        )}

        {error && <Alert>{error}</Alert>}
      </form>
    </Modal>
  )
}

// ------------------------------------------------------------------ set password
function PasswordModal({
  user,
  onClose,
  onDone,
}: {
  user: ManagedUser | null
  onClose: () => void
  onDone: (password: string) => void
}) {
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (user) {
      setPassword(generatePassword())
      setError(null)
    }
  }, [user])
  if (!user) return null

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (password.length < 6) return setError('Password must be at least 6 characters.')
    setBusy(true)
    setError(null)
    try {
      await adminUsers.setPassword(user!.id, password)
      onDone(password)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Set a new password"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="pw-form" loading={busy} icon={<KeyRound className="h-4 w-4" />}>
            Set password
          </Button>
        </>
      }
    >
      <form id="pw-form" onSubmit={submit} className="space-y-4">
        <div className="flex items-center gap-3 rounded-xl bg-white/[0.04] p-3">
          <Avatar name={user.full_name || user.login} />
          <div>
            <p className="text-sm font-medium">{user.full_name}</p>
            <p className="font-mono text-xs text-zinc-400">{user.login}</p>
          </div>
        </div>
        <Field label="New password" hint="The old password stops working immediately.">
          <PasswordInput value={password} onChange={setPassword} />
        </Field>
        {error && <Alert>{error}</Alert>}
      </form>
    </Modal>
  )
}

// ------------------------------------------------------------------ confirm
function ConfirmModal({
  open,
  title,
  children,
  confirmLabel,
  danger,
  onCancel,
  onConfirm,
}: {
  open: boolean
  title: string
  children: React.ReactNode
  confirmLabel: string
  danger?: boolean
  onCancel: () => void
  onConfirm: () => Promise<void>
}) {
  const [busy, setBusy] = useState(false)
  return (
    <Modal
      open={open}
      onClose={onCancel}
      title={title}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            variant={danger ? 'primary' : 'dark'}
            loading={busy}
            onClick={async () => {
              setBusy(true)
              await onConfirm()
              setBusy(false)
            }}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="text-sm text-zinc-300">{children}</div>
    </Modal>
  )
}

// ------------------------------------------------------------------ page
export default function UsersPage() {
  const { profile, perms } = useAuth()
  const toast = useToast()
  const [users, setUsers] = useState<ManagedUser[] | null>(null)
  const [me, setMe] = useState<Me | null>(null)
  const [locations, setLocations] = useState<Location[]>([])
  const [loadError, setLoadError] = useState<string | null>(null)
  const [query, setQuery] = useState('')

  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<ManagedUser | null>(null)
  const [pwUser, setPwUser] = useState<ManagedUser | null>(null)
  const [creds, setCreds] = useState<{ name: string; login: string; password: string; isNew: boolean } | null>(null)
  const [confirm, setConfirm] = useState<{ kind: 'toggle' | 'delete'; user: ManagedUser } | null>(null)

  const load = useCallback(async () => {
    setLoadError(null)
    try {
      const [list, locs] = await Promise.all([
        adminUsers.list(),
        supabase!.from('locations').select('id, name, active').order('name'),
      ])
      setUsers(list.users)
      setMe(list.me)
      setLocations((locs.data as Location[]) ?? [])
    } catch (e) {
      setLoadError((e as Error).message)
      setUsers([])
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const locName = useMemo(() => new Map(locations.map((l) => [l.id, l.name])), [locations])
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!users) return []
    return q ? users.filter((u) => `${u.full_name} ${u.login} ${u.role}`.toLowerCase().includes(q)) : users
  }, [users, query])

  const stats = useMemo(() => {
    const u = users ?? []
    return [
      { label: 'Total', value: u.length },
      { label: 'Owners', value: u.filter((x) => x.role === 'owner').length },
      { label: 'Admins', value: u.filter((x) => x.role === 'admin').length },
      { label: 'Shops', value: u.filter((x) => x.role === 'staff').length },
      { label: 'Switched off', value: u.filter((x) => !x.active).length },
    ]
  }, [users])

  async function doConfirm() {
    if (!confirm) return
    const { kind, user } = confirm
    try {
      if (kind === 'delete') {
        await adminUsers.remove(user.id)
        toast.success(`${user.full_name || user.login} deleted`)
      } else {
        await adminUsers.update({ id: user.id, active: !user.active })
        toast.success(user.active ? `${user.full_name} switched off` : `${user.full_name} switched on`)
      }
      setConfirm(null)
      load()
    } catch (e) {
      toast.error((e as Error).message)
    }
  }

  function actions(u: ManagedUser) {
    const self = u.id === me?.id
    // only the main owner manages other owners; nobody manages the main owner except themself
    const canManage = self || (!u.is_main_owner && (u.role !== 'owner' || !!me?.is_main_owner))
    const isOwnerRow = self || u.is_main_owner
    if (!canManage) return <p className="text-right text-xs text-zinc-500">Main owner only</p>
    return (
      <div className="flex items-center justify-end gap-0.5">
        <IconButton label="Edit" onClick={() => { setEditing(u); setFormOpen(true) }}>
          <Pencil className="h-4 w-4" />
        </IconButton>
        <IconButton label="Set new password" onClick={() => setPwUser(u)}>
          <KeyRound className="h-4 w-4" />
        </IconButton>
        {!isOwnerRow && (
          <>
            <IconButton
              label={u.active ? 'Switch off' : 'Switch on'}
              onClick={() => setConfirm({ kind: 'toggle', user: u })}
              className={u.active ? '' : 'text-emerald-400'}
            >
              <Power className="h-4 w-4" />
            </IconButton>
            <IconButton label="Delete" onClick={() => setConfirm({ kind: 'delete', user: u })} className="hover:text-brand-400">
              <Trash2 className="h-4 w-4" />
            </IconButton>
          </>
        )}
      </div>
    )
  }

  if (!perms.manage || !profile) return null

  return (
    <div className="animate-fade-up">
      <PageHeader
        title="Users & logins"
        subtitle="Create logins, set passwords, and switch accounts on or off."
        actions={
          <>
            <Button variant="secondary" icon={<RefreshCw className="h-4 w-4" />} onClick={load}>
              Refresh
            </Button>
            <Button icon={<Plus className="h-4 w-4" />} onClick={() => { setEditing(null); setFormOpen(true) }}>
              Add user
            </Button>
          </>
        }
      />

      {loadError && (
        <div className="mb-6">
          <Alert tone="amber">
            <b>Could not load users:</b> {loadError}
          </Alert>
        </div>
      )}

      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {stats.map((s) => (
          <Card key={s.label} className="px-4 py-3">
            <p className="text-xs text-zinc-400">{s.label}</p>
            <p className="tabular mt-0.5 text-2xl font-semibold">{users ? s.value : '—'}</p>
          </Card>
        ))}
      </div>

      <Card>
        <div className="border-b border-white/[0.06] p-4">
          <div className="relative max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
            <Input placeholder="Search name or username" value={query} onChange={(e) => setQuery(e.target.value)} className="pl-9" />
          </div>
        </div>

        {users === null ? (
          <div className="flex justify-center py-16">
            <Spinner />
          </div>
        ) : filtered.length === 0 ? (
          <EmptyState icon={users.length ? <UserRoundX className="h-6 w-6" /> : <UsersRound className="h-6 w-6" />} title={users.length ? 'No match' : 'No users yet'}>
            {users.length ? 'Try a different search.' : 'Click “Add user” to create the first login.'}
          </EmptyState>
        ) : (
          <>
            {/* PC: table */}
            <table className="hidden w-full text-sm md:table">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wide text-zinc-400">
                  <th className="px-5 py-3 font-medium">Person</th>
                  <th className="px-3 py-3 font-medium">Role</th>
                  <th className="px-3 py-3 font-medium">Shop</th>
                  <th className="px-3 py-3 font-medium">Status</th>
                  <th className="px-3 py-3 font-medium">Last login</th>
                  <th className="px-5 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {filtered.map((u) => (
                  <tr key={u.id} className={cx('hover:bg-white/[0.03]', !u.active && 'opacity-60')}>
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-3">
                        <Avatar name={u.full_name || u.login} />
                        <div className="min-w-0">
                          <p className="truncate font-medium text-zinc-50">
                            {u.full_name || '—'} {u.id === profile.id && <span className="text-zinc-500">(you)</span>}
                          </p>
                          <p className="truncate font-mono text-xs text-zinc-400">{u.login}</p>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <Badge tone={roleTone[u.role]}>{u.is_main_owner ? 'Main owner' : roleLabel[u.role]}</Badge>
                    </td>
                    <td className="px-3 py-3 text-zinc-300">{u.default_location_id ? locName.get(u.default_location_id) ?? '—' : '—'}</td>
                    <td className="px-3 py-3">
                      {u.active ? <Badge tone="green">Active</Badge> : <Badge>Switched off</Badge>}
                    </td>
                    <td className="tabular px-3 py-3 text-zinc-400">{u.last_sign_in_at ? formatDateTime(u.last_sign_in_at) : 'Never'}</td>
                    <td className="px-5 py-3">{actions(u)}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            {/* Phone: cards */}
            <ul className="divide-y divide-white/[0.06] md:hidden">
              {filtered.map((u) => (
                <li key={u.id} className={cx('p-4', !u.active && 'opacity-60')}>
                  <div className="flex items-start gap-3">
                    <Avatar name={u.full_name || u.login} className="h-10 w-10 text-sm" />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-medium">{u.full_name || '—'}</p>
                        <Badge tone={roleTone[u.role]}>{u.is_main_owner ? 'Main owner' : roleLabel[u.role]}</Badge>
                        {!u.active && <Badge>Off</Badge>}
                      </div>
                      <p className="font-mono text-xs text-zinc-400">{u.login}</p>
                      <p className="mt-1 text-xs text-zinc-500">
                        {u.default_location_id ? `${locName.get(u.default_location_id) ?? ''} · ` : ''}
                        Last login: {u.last_sign_in_at ? formatDateTime(u.last_sign_in_at) : 'never'}
                      </p>
                    </div>
                  </div>
                  <div className="mt-2 -mr-2">{actions(u)}</div>
                </li>
              ))}
            </ul>
          </>
        )}
      </Card>

      <UserFormModal
        open={formOpen}
        user={editing}
        locations={locations}
        me={me}
        onClose={() => setFormOpen(false)}
        onSaved={(created) => {
          setFormOpen(false)
          if (created) setCreds({ ...created, isNew: true })
          load()
        }}
      />
      <PasswordModal
        user={pwUser}
        onClose={() => setPwUser(null)}
        onDone={(password) => {
          setCreds({ name: pwUser!.full_name || pwUser!.login, login: pwUser!.login, password, isNew: false })
          setPwUser(null)
        }}
      />
      <CredentialsModal creds={creds} onClose={() => setCreds(null)} />
      <ConfirmModal
        open={!!confirm}
        title={
          confirm?.kind === 'delete'
            ? 'Delete this login?'
            : confirm?.user.active
              ? 'Switch off this login?'
              : 'Switch on this login?'
        }
        confirmLabel={confirm?.kind === 'delete' ? 'Delete' : confirm?.user.active ? 'Switch off' : 'Switch on'}
        danger={confirm?.kind === 'delete' || confirm?.user.active}
        onCancel={() => setConfirm(null)}
        onConfirm={doConfirm}
      >
        {confirm?.kind === 'delete' ? (
          <>
            <b>{confirm.user.full_name}</b> will be removed for ever. This works only if the person has no sales saved.
            <br />
            <br />
            Tip: <b>Switch off</b> is usually better. It can be undone.
          </>
        ) : confirm?.user.active ? (
          <>
            <b>{confirm?.user.full_name}</b> will not be able to log in until you switch them on again.
          </>
        ) : (
          <>
            <b>{confirm?.user.full_name}</b> will be able to log in again.
          </>
        )}
      </ConfirmModal>
    </div>
  )
}
