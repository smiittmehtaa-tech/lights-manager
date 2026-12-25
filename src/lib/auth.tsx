import type { Session } from '@supabase/supabase-js'
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { supabase } from './supabase'
import { toLoginEmail } from './logins'

export type Role = 'owner' | 'admin' | 'staff'

export interface Profile {
  id: string
  full_name: string
  login: string | null
  role: Role
  default_location_id: string | null
  active: boolean
  is_main_owner: boolean
  profit_basis: 'landing' | 'wholesale' | null
}

/** What the logged-in person may see/do. Owners: everything. */
export interface Perms {
  landing: boolean
  wholesale: boolean
  rmb: boolean
  vendor: boolean
  /** owner reports */
  profit: boolean
  /** profit on the person's own sales */
  own_profit: boolean
  sell: boolean
  /** may pick landing / wholesale at the end of a sale */
  choose_basis: boolean
  selling_prices: boolean
  stock: boolean
  transfer: boolean
  manage: boolean // owner: import, products, vendors, users, settings
}
const ALL_PERMS: Perms = {
  landing: true, wholesale: true, rmb: true, vendor: true, profit: true, own_profit: true, sell: true, choose_basis: true,
  selling_prices: true, stock: true, transfer: true, manage: true,
}
const NO_PERMS: Perms = {
  landing: false, wholesale: false, rmb: false, vendor: false, profit: false, own_profit: false, sell: false, choose_basis: false,
  selling_prices: false, stock: false, transfer: false, manage: false,
}

export interface AppSettings {
  business_name: string
  gst_enabled: boolean
  gst_rate: number
  default_profit_basis: 'landing' | 'wholesale'
}

interface AuthState {
  loading: boolean
  session: Session | null
  profile: Profile | null
  settings: AppSettings | null
  perms: Perms
  /** true when logged in but the account is switched off / has no profile */
  blocked: boolean
  /** technical reason when the profile could not be read */
  profileError: string | null
  signIn: (login: string, password: string) => Promise<string | null>
  signOut: () => Promise<void>
  reloadProfile: () => Promise<void>
  reloadSettings: () => Promise<void>
}

const AuthContext = createContext<AuthState | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true)
  const [session, setSession] = useState<Session | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [blocked, setBlocked] = useState(false)
  const [profileError, setProfileError] = useState<string | null>(null)
  const [perms, setPerms] = useState<Perms>(NO_PERMS)

  const loadFor = useCallback(async (s: Session | null) => {
    if (!supabase || !s) {
      setProfile(null)
      setSettings(null)
      setBlocked(false)
      setProfileError(null)
      setPerms(NO_PERMS)
      return
    }
    const [{ data: p, error: pErr }, { data: st }] = await Promise.all([
      supabase.from('profiles').select('*').eq('id', s.user.id).maybeSingle(),
      supabase.from('app_settings').select('*').eq('id', 1).maybeSingle(),
    ])
    setProfile((p as Profile) ?? null)
    const role = (p as Profile | null)?.role
    if (role === 'owner') setPerms(ALL_PERMS)
    else if (role) {
      const { data: mine } = await supabase.rpc('my_perms')
      setPerms({ ...NO_PERMS, ...(mine as Partial<Perms> | null), manage: false })
    } else setPerms(NO_PERMS)
    setSettings((st as AppSettings) ?? null)
    setBlocked(!p || !(p as Profile).active)
    setProfileError(pErr ? pErr.message : !p ? 'No profile found for this login.' : null)
  }, [])

  useEffect(() => {
    if (!supabase) {
      setLoading(false)
      return
    }
    let alive = true
    supabase.auth.getSession().then(async ({ data }) => {
      if (!alive) return
      setSession(data.session)
      await loadFor(data.session)
      if (alive) setLoading(false)
    })
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      setSession(s)
      // Load the profile outside the auth callback (Supabase recommendation).
      if (event === 'SIGNED_IN' || event === 'SIGNED_OUT' || event === 'USER_UPDATED') {
        setTimeout(() => loadFor(s), 0)
      }
    })
    return () => {
      alive = false
      sub.subscription.unsubscribe()
    }
  }, [loadFor])

  const signIn = useCallback(
    async (login: string, password: string) => {
      if (!supabase) return 'The app is not connected to the database yet.'
      const { data, error } = await supabase.auth.signInWithPassword({
        email: toLoginEmail(login),
        password,
      })
      if (error) {
        if (/invalid login/i.test(error.message)) return 'Wrong username / email or password.'
        if (/banned/i.test(error.message)) return 'This account is switched off. Please contact the owner.'
        return error.message
      }
      setSession(data.session)
      await loadFor(data.session)
      return null
    },
    [loadFor],
  )

  const signOut = useCallback(async () => {
    await supabase?.auth.signOut()
    setSession(null)
    await loadFor(null)
  }, [loadFor])

  const reloadProfile = useCallback(() => loadFor(session), [loadFor, session])
  const reloadSettings = useCallback(async () => {
    if (!supabase) return
    const { data } = await supabase.from('app_settings').select('*').eq('id', 1).maybeSingle()
    setSettings((data as AppSettings) ?? null)
  }, [])

  return (
    <AuthContext.Provider
      value={{ loading, session, profile, settings, perms, blocked, profileError, signIn, signOut, reloadProfile, reloadSettings }}
    >
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider')
  return ctx
}

export const roleLabel: Record<Role, string> = { owner: 'Owner', admin: 'Admin', staff: 'Shop' }
