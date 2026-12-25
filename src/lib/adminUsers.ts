// Calls the secure "admin-users" function on Supabase (owner only).
import { supabase } from './supabase'
import type { Role } from './auth'

export interface ManagedUser {
  id: string
  login: string
  full_name: string
  role: Role
  active: boolean
  default_location_id: string | null
  created_at: string
  profit_basis: 'landing' | 'wholesale' | null
  can_sell: boolean
  see_own_profit: boolean
  can_edit_today: boolean
  last_sign_in_at: string | null
  is_main_owner: boolean
}
/** What one login may do (rules are enforced in the database). */
export type Access = Pick<ManagedUser, 'profit_basis' | 'can_sell' | 'see_own_profit' | 'can_edit_today'>
export interface Me {
  id: string
  is_main_owner: boolean
}

async function call<T>(body: Record<string, unknown>): Promise<T> {
  if (!supabase) throw new Error('Not connected to the database.')
  const { data, error } = await supabase.functions.invoke('admin-users', { body })
  if (error) {
    // Try to show the friendly message the function sent back.
    const ctx = (error as { context?: Response }).context
    if (ctx && typeof ctx.json === 'function') {
      const j = await ctx.json().catch(() => null)
      if (j?.error) throw new Error(j.error)
    }
    if (/Failed to send|FunctionsFetchError|not found/i.test(error.message)) {
      throw new Error('The "admin-users" function is not set up in Supabase yet.')
    }
    throw new Error(error.message)
  }
  if (data?.error) throw new Error(data.error)
  return data as T
}

export const adminUsers = {
  list: () => call<{ users: ManagedUser[]; me: Me }>({ action: 'list' }),
  create: (u: { full_name: string; login: string; password: string; role: Role; default_location_id: string | null } & Access) =>
    call<{ ok: true; login: string }>({ action: 'create', ...u }),
  update: (u: { id: string; full_name?: string; login?: string; role?: Role; active?: boolean; default_location_id?: string | null } & Partial<Access>) =>
    call<{ ok: true }>({ action: 'update', ...u }),
  setPassword: (id: string, password: string) => call<{ ok: true }>({ action: 'set_password', id, password }),
  remove: (id: string) => call<{ ok: true }>({ action: 'delete', id }),
}
