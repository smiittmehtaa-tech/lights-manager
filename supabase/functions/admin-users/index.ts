// =====================================================================
//  Supabase Edge Function: admin-users
//  Lets OWNERS create logins, change roles, set/reset passwords,
//  switch accounts on/off and delete them — from inside the app.
//  Rules: any owner manages admins and staff. Only the MAIN owner can
//  add, change or remove other owners. Nobody can change the main owner
//  except the main owner (name, username, password only).
//
//  It runs on Supabase's servers. The powerful service_role key is read
//  from Supabase's own environment (never from the app or GitHub).
//  Every request is checked: the caller must be an active OWNER.
// =====================================================================
import { createClient } from 'npm:@supabase/supabase-js@2'

const ALLOWED_ORIGINS = [
  'https://smiittmehtaa-tech.github.io',
  'http://localhost:5173',
  'http://localhost:4173',
]
// Staff who have no email log in with a username. Internally it becomes
// username@fl-lights.local (never emailed).
const LOGIN_DOMAIN = 'fl-lights.local'
const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{2,29}$/
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function toEmail(login: string): string {
  const l = login.trim().toLowerCase()
  if (l.includes('@')) {
    if (!EMAIL_RE.test(l)) throw new Error('That email address does not look right.')
    return l
  }
  if (!USERNAME_RE.test(l)) {
    throw new Error('Username must be 3–30 characters: small letters, numbers, dot, dash or underscore.')
  }
  return `${l}@${LOGIN_DOMAIN}`
}
function toDisplay(email: string | undefined | null): string {
  if (!email) return ''
  return email.endsWith('@' + LOGIN_DOMAIN) ? email.slice(0, -(LOGIN_DOMAIN.length + 1)) : email
}
function checkPassword(p: unknown): string {
  if (typeof p !== 'string' || p.length < 6) throw new Error('Password must be at least 6 characters.')
  if (p.length > 72) throw new Error('Password is too long (max 72 characters).')
  return p
}
function checkRole(r: unknown, callerIsMain: boolean): 'owner' | 'admin' | 'staff' {
  if (r === 'admin' || r === 'staff') return r
  if (r === 'owner') {
    if (!callerIsMain) throw new Error('Only the main owner can make someone an owner.')
    return r
  }
  throw new Error('Role must be Owner, Admin or Staff.')
}

// Profit basis and switches of one login; only what was sent is changed.
function checkAccess(body: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  if (body.profit_basis !== undefined) {
    if (body.profit_basis !== null && body.profit_basis !== 'landing' && body.profit_basis !== 'wholesale') {
      throw new Error('Profit basis must be Landing or Wholesale.')
    }
    out.profit_basis = body.profit_basis
  }
  for (const k of ['can_sell', 'see_own_profit', 'can_edit_today']) {
    if (body[k] !== undefined) out[k] = body[k] === true
  }
  return out
}

Deno.serve(async (req) => {
  const origin = req.headers.get('origin') ?? ''
  const cors = {
    'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  }
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  try {
    const url = Deno.env.get('SUPABASE_URL')
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
    if (!url || !serviceKey) return json({ error: 'Server is missing its Supabase settings.' }, 500)
    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })

    // 1. Who is calling? Must be the active owner.
    const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
    const { data: auth, error: authErr } = await admin.auth.getUser(token)
    if (authErr || !auth?.user) return json({ error: 'Please log in again.' }, 401)
    const callerId = auth.user.id
    const { data: me } = await admin
      .from('profiles')
      .select('role, active, is_main_owner')
      .eq('id', callerId)
      .maybeSingle()
    if (!me || !me.active || me.role !== 'owner') {
      return json({ error: 'Only an owner can manage users.' }, 403)
    }
    const callerIsMain = Boolean(me.is_main_owner)

    const body = await req.json().catch(() => ({}))
    const action = String(body.action ?? '')

    // Helper: load a target user's profile and refuse dangerous changes to the owner.
    const loadTarget = async (id: unknown) => {
      if (typeof id !== 'string' || !id) throw new Error('User not chosen.')
      const { data, error } = await admin.from('profiles').select('*').eq('id', id).maybeSingle()
      if (error) throw error
      if (!data) throw new Error('User not found.')
      return data
    }
    // Owners (and the main owner) may only be changed by the main owner;
    // the main owner can only change their own name, username and password.
    const guardOwner = (target: { id: string; role: string; is_main_owner: boolean }) => {
      if (target.is_main_owner && target.id !== callerId) throw new Error('Only the main owner can change the main owner.')
      if (target.role === 'owner' && !callerIsMain && target.id !== callerId) {
        throw new Error('Only the main owner can change another owner.')
      }
    }

    switch (action) {
      // ---------------------------------------------------------------
      case 'list': {
        const { data: list, error } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 })
        if (error) throw error
        const { data: profiles, error: pErr } = await admin.from('profiles').select('*')
        if (pErr) throw pErr
        const byId = new Map(profiles.map((p) => [p.id, p]))
        const users = list.users.map((u) => {
          const p = byId.get(u.id) ?? {}
          return {
            id: u.id,
            login: toDisplay(u.email),
            full_name: p.full_name ?? '',
            role: p.role ?? 'staff',
            active: p.active ?? false,
            is_main_owner: p.is_main_owner ?? false,
            default_location_id: p.default_location_id ?? null,
            profit_basis: p.profit_basis ?? null,
            can_sell: p.can_sell ?? true,
            see_own_profit: p.see_own_profit ?? false,
            can_edit_today: p.can_edit_today ?? true,
            created_at: u.created_at,
            last_sign_in_at: u.last_sign_in_at ?? null,
          }
        })
        const rank = { owner: 0, admin: 1, staff: 2 } as Record<string, number>
        users.sort(
          (a, b) =>
            Number(b.is_main_owner) - Number(a.is_main_owner) ||
            rank[a.role] - rank[b.role] ||
            a.full_name.localeCompare(b.full_name),
        )
        return json({ users, me: { id: callerId, is_main_owner: callerIsMain } })
      }

      // ---------------------------------------------------------------
      case 'create': {
        const fullName = String(body.full_name ?? '').trim()
        if (!fullName) throw new Error('Please enter the person\'s name.')
        const email = toEmail(String(body.login ?? ''))
        const password = checkPassword(body.password)
        const role = checkRole(body.role, callerIsMain)
        const access = checkAccess(body)
        if (role === 'staff' && !body.default_location_id) throw new Error('Choose the shop for this login.')
        const { data, error } = await admin.auth.admin.createUser({
          email,
          password,
          email_confirm: true,
          user_metadata: { full_name: fullName },
        })
        if (error) {
          if (/already|registered|exists/i.test(error.message)) throw new Error('This username / email is already used.')
          throw error
        }
        const { error: upErr } = await admin.from('profiles').upsert({
          id: data.user.id,
          full_name: fullName,
          login: toDisplay(email),
          role,
          active: true,
          default_location_id: body.default_location_id || null,
          ...access,
        })
        if (upErr) throw upErr
        return json({ ok: true, id: data.user.id, login: toDisplay(email) })
      }

      // ---------------------------------------------------------------
      case 'update': {
        const target = await loadTarget(body.id)
        guardOwner(target)
        const changes: Record<string, unknown> = checkAccess(body)
        if (body.full_name !== undefined) {
          const n = String(body.full_name).trim()
          if (!n) throw new Error('Name cannot be empty.')
          changes.full_name = n
        }
        if (body.default_location_id !== undefined) changes.default_location_id = body.default_location_id || null
        if (body.role !== undefined && body.role !== target.role) {
          if (target.is_main_owner) throw new Error('The main owner\'s role cannot be changed.')
          if (target.role === 'owner' && !callerIsMain) throw new Error('Only the main owner can remove an owner.')
          changes.role = checkRole(body.role, callerIsMain)
        }
        if (body.active !== undefined && Boolean(body.active) !== target.active) {
          if (target.is_main_owner || target.id === callerId) throw new Error('This account cannot be switched off.')
          changes.active = Boolean(body.active)
          const { error } = await admin.auth.admin.updateUserById(target.id, {
            ban_duration: changes.active ? 'none' : '876000h', // switched off = cannot log in
          })
          if (error) throw error
        }
        if (body.login !== undefined) {
          const email = toEmail(String(body.login))
          const { error } = await admin.auth.admin.updateUserById(target.id, { email, email_confirm: true })
          if (error) {
            if (/already|registered|exists/i.test(error.message)) throw new Error('This username / email is already used.')
            throw error
          }
          changes.login = toDisplay(email)
        }
        if (Object.keys(changes).length) {
          const { error } = await admin.from('profiles').update(changes).eq('id', target.id)
          if (error) throw error
        }
        return json({ ok: true })
      }

      // ---------------------------------------------------------------
      case 'set_password': {
        const target = await loadTarget(body.id)
        guardOwner(target)
        const password = checkPassword(body.password)
        const { error } = await admin.auth.admin.updateUserById(target.id, { password })
        if (error) throw error
        return json({ ok: true, login: target.login })
      }

      // ---------------------------------------------------------------
      case 'delete': {
        const target = await loadTarget(body.id)
        guardOwner(target)
        if (target.is_main_owner || target.id === callerId) throw new Error('This account cannot be deleted.')
        const { count, error: cErr } = await admin.from('sales').select('id', { count: 'exact', head: true }).eq('created_by', target.id)
        if (cErr) throw cErr
        if (count) throw new Error('This person has sales saved, so the login cannot be deleted. Switch it off instead.')
        const { error } = await admin.auth.admin.deleteUser(target.id)
        if (error) throw error
        return json({ ok: true })
      }

      default:
        return json({ error: 'Unknown action.' }, 400)
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    return json({ error: message }, 400)
  }
})
