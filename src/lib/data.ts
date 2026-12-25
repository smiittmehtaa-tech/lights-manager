// Shared data types and small loaders.
import { supabase } from './supabase'

export type LocationKind = 'godown' | 'shop' | 'state' | 'other'
export interface Location {
  id: string
  name: string
  kind: LocationKind
  city: string | null
  state: string | null
  active: boolean
  profit_basis: 'landing' | 'wholesale'
  quote_markup_pct: number
  final_markup_pct: number
  sort_order: number
}

export interface Vendor {
  id: string
  name: string
  contact_person: string | null
  phone: string | null
  email: string | null
  wechat: string | null
  address: string | null
  notes: string | null
  active: boolean
}

export const kindLabel: Record<LocationKind, string> = {
  shop: 'Shop',
  godown: 'Godown',
  state: 'Other state',
  other: 'Other',
}

export async function fetchLocations(activeOnly = false): Promise<Location[]> {
  if (!supabase) return []
  // profit base and markup % come back empty for everyone except owners
  const { data } = await supabase.rpc('places')
  return ((data as Location[]) ?? []).filter((l) => !activeOnly || l.active)
}

export async function fetchVendors(activeOnly = false): Promise<Vendor[]> {
  if (!supabase) return []
  let q = supabase.from('vendors').select('*').order('name')
  if (activeOnly) q = q.eq('active', true)
  const { data } = await q
  return (data as Vendor[]) ?? []
}

/** Fetch every row of a query, 1000 at a time (Supabase returns max 1000). */
export async function fetchAll<T>(make: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await make(from, from + 999)
    if (error) throw new Error(error.message)
    out.push(...(data ?? []))
    if (!data || data.length < 1000) break
  }
  return out
}

/** Photo address for a product (uploaded photo or link from Excel). */
const photoCache = new Map<string, string>()
export async function photoUrl(path: string | null, link: string | null): Promise<string | null> {
  if (path && supabase) {
    if (photoCache.has(path)) return photoCache.get(path)!
    const { data } = await supabase.storage.from('product-photos').createSignedUrl(path, 60 * 60)
    if (data?.signedUrl) {
      photoCache.set(path, data.signedUrl)
      return data.signedUrl
    }
  }
  return link && /^https?:\/\//i.test(link) ? link : null
}

export function errorText(e: unknown): string {
  if (e instanceof Error) return e.message
  if (e && typeof e === 'object' && 'message' in e) return String((e as { message: unknown }).message)
  return String(e)
}

/** The shop to start with: last one used here, else the person's own, else Mahavir. */
const SHOP_KEY = 'fl-shop'
export function pickShop(locations: Location[], own: string | null | undefined): string {
  const has = (id: string | null | undefined) => !!id && locations.some((l) => l.id === id)
  const last = localStorage.getItem(SHOP_KEY)
  if (has(last)) return last!
  if (has(own)) return own!
  return (locations.find((l) => /mahavir/i.test(l.name)) ?? locations[0])?.id ?? ''
}
export const rememberShop = (id: string) => localStorage.setItem(SHOP_KEY, id)

/** A copy of the set with one id switched on/off (tick boxes). */
export function toggled(set: Set<string>, id: string): Set<string> {
  const next = new Set(set)
  if (!next.delete(id)) next.add(id)
  return next
}
