// Staff without an email log in with a simple username (e.g. "ramesh").
// Behind the scenes Supabase needs an email, so "ramesh" becomes
// "ramesh@fl-lights.local". This address is never emailed.
export const LOGIN_DOMAIN = 'fl-lights.local'
export const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{2,29}$/

export function toLoginEmail(input: string): string {
  const v = input.trim().toLowerCase()
  return v.includes('@') ? v : `${v}@${LOGIN_DOMAIN}`
}

export function displayLogin(email: string | null | undefined): string {
  if (!email) return ''
  const suffix = '@' + LOGIN_DOMAIN
  return email.endsWith(suffix) ? email.slice(0, -suffix.length) : email
}

/** Easy-to-read random password, e.g. "Kmt7-Hxp4". No 0/O or 1/l mix-ups. */
export function generatePassword(): string {
  const letters = 'abcdefghjkmnpqrstuvwxyz'
  const upper = 'ABCDEFGHJKMNPQRSTUVWXYZ'
  const digits = '23456789'
  const r = (s: string) => s[crypto.getRandomValues(new Uint32Array(1))[0] % s.length]
  const part = () => r(upper) + r(letters) + r(letters) + r(digits)
  return `${part()}-${part()}`
}

export const APP_URL = 'https://smiittmehtaa-tech.github.io/lights-manager/'
