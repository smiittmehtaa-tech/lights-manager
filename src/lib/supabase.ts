import { createClient, type SupabaseClient } from '@supabase/supabase-js'

// Only the project URL and the PUBLIC anon key are used in the browser.
// All real protection is done by Row Level Security inside Supabase.
// NEVER put the service_role key in this app.
const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

export const supabaseUrl = url ?? ''
export const isSupabaseConfigured = Boolean(url && anonKey)

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(url!, anonKey!, {
      auth: { persistSession: true, autoRefreshToken: true },
    })
  : null

/** Checks that the Supabase URL and key work (no login needed). */
export async function checkSupabaseConnection(): Promise<'ok' | 'not-configured' | 'error'> {
  if (!isSupabaseConfigured) return 'not-configured'
  try {
    const res = await fetch(`${url}/auth/v1/health`, { headers: { apikey: anonKey! } })
    return res.ok ? 'ok' : 'error'
  } catch {
    return 'error'
  }
}
