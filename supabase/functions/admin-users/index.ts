// =====================================================================
//  Supabase Edge Function: admin-users
//  Lets the OWNER create logins, change roles, set/reset passwords,
//  switch accounts on/off and delete them — from inside the app.
//
//  It runs on Supabase's servers. The powerful service_role key is read
//  from Supabase's own environment (never from the app or GitHub).
//  Every request is checked: the caller must be the active OWNER.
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
function checkRole(r: unknown): 'admin' | 'staff' {
  if (r === 'admin' || r === 'staff') return r
  throw new Error('Role must be Admin or Staff.')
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
    const { data: me } = await admin.from('profiles').select('role, active').eq('id', callerId).maybeSingle()
    if (!me || !me.active || me.role !== 'owner') {
      return json({ error: 'Only the owner can manage users.' }, 403)
    }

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
            default_location_id: p.default_location_id ?? null,
            created_at: u.created_at,
            last_sign_in_at: u.last_sign_in_at ?? null,
          }
        })
        const rank = { owner: 0, admin: 1, staff: 2 } as Record<string, number>
        users.sort((a, b) => rank[a.role] - rank[b.role] || a.full_name.localeCompare(b.full_name))
        return json({ users })
      }

      // ---------------------------------------------------------------
      case 'create': {
        const fullName = String(body.full_name ?? '').trim()
        if (!fullName) throw new Error('Please enter the person\'s name.')
        const email = toEmail(String(body.login ?? ''))
        const password = checkPassword(body.password)
        const role = checkRole(body.role)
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
        })
        if (upErr) throw upErr
        return json({ ok: true, id: data.user.id, login: toDisplay(email) })
      }

      // ---------------------------------------------------------------
      case 'update': {
        const target = await loadTarget(body.id)
        const changes: Record<string, unknown> = {}
        if (body.full_name !== undefined) {
          const n = String(body.full_name).trim()
          if (!n) throw new Error('Name cannot be empty.')
          changes.full_name = n
        }
        if (body.default_location_id !== undefined) changes.default_location_id = body.default_location_id || null
        if (body.role !== undefined && body.role !== target.role) {
          if (target.role === 'owner') throw new Error('The owner\'s role cannot be changed.')
          changes.role = checkRole(body.role)
        }
        if (body.active !== undefined && Boolean(body.active) !== target.active) {
          if (target.role === 'owner' || target.id === callerId) throw new Error('The owner account cannot be switched off.')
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
        const password = checkPassword(body.password)
        const { error } = await admin.auth.admin.updateUserById(target.id, { password })
        if (error) throw error
        return json({ ok: true, login: target.login })
      }

      // ---------------------------------------------------------------
      case 'delete': {
        const target = await loadTarget(body.id)
        if (target.role === 'owner' || target.id === callerId) throw new Error('The owner account cannot be deleted.')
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
