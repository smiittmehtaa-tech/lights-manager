import { ArrowRight, Eye, EyeOff, LockKeyhole, ShieldCheck, TrendingUp, Truck } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Logo } from '../components/Logo'
import { Alert, Button, Field, Input } from '../components/ui'
import { useAuth } from '../lib/auth'
import { isSupabaseConfigured } from '../lib/supabase'

const points = [
  { icon: Truck, text: 'Vendor Excel imports, every lot kept' },
  { icon: TrendingUp, text: 'Exact profit, date by date' },
  { icon: ShieldCheck, text: 'Staff never see costs or profit' },
]

export default function LoginPage() {
  const { signIn } = useAuth()
  const [login, setLogin] = useState('')
  const [password, setPassword] = useState('')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (!login.trim() || !password) {
      setError('Please enter your username / email and password.')
      return
    }
    setBusy(true)
    const err = await signIn(login, password)
    setBusy(false)
    if (err) setError(err)
  }

  return (
    <div className="grid min-h-dvh lg:grid-cols-[1.1fr_1fr]">
      {/* Brand panel (PC) */}
      <div className="relative hidden overflow-hidden bg-ink lg:flex lg:flex-col lg:justify-between lg:p-14">
        <div className="pointer-events-none absolute -left-32 -top-32 h-[28rem] w-[28rem] rounded-full bg-brand-500/25 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-40 right-0 h-[26rem] w-[26rem] rounded-full bg-zinc-500/15 blur-3xl" />
        <div className="relative flex items-center gap-4">
          <Logo className="h-14 w-14" />
          <div>
            <p className="text-lg font-semibold text-white">FL Lights</p>
            <p className="text-sm text-zinc-500">Chandeliers &amp; lighting</p>
          </div>
        </div>

        <div className="relative">
          <Logo className="mb-10 h-40 w-40 shadow-2xl shadow-brand-500/20 ring-4 ring-white/10" />
          <h1 className="max-w-md text-4xl font-semibold leading-tight tracking-tight text-white">
            Imports, sales and profit, <span className="text-brand-400">in one place.</span>
          </h1>
          <ul className="mt-8 space-y-3">
            {points.map(({ icon: Icon, text }) => (
              <li key={text} className="flex items-center gap-3 text-zinc-400b">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/5 text-brand-400">
                  <Icon className="h-4 w-4" />
                </span>
                {text}
              </li>
            ))}
          </ul>
        </div>

        <p className="relative text-xs text-zinc-400">© {new Date().getFullYear()} FL Lights</p>
      </div>

      {/* Form */}
      <div className="flex items-center justify-center bg-[#0b0b0d] px-6 py-12 sm:px-10">
        <div className="animate-fade-up w-full max-w-sm">
          <div className="mb-8 flex flex-col items-center text-center lg:hidden">
            <Logo className="mb-4 h-24 w-24 shadow-lg" />
            <p className="text-lg font-semibold">FL Lights</p>
          </div>

          <h2 className="text-2xl font-semibold tracking-tight">Welcome back</h2>
          <p className="mt-1 text-sm text-zinc-400">Log in to your account to continue.</p>

          {!isSupabaseConfigured && (
            <div className="mt-6">
              <Alert tone="amber">The app is not connected to the database yet.</Alert>
            </div>
          )}

          <form onSubmit={submit} className="mt-8 space-y-5">
            <Field label="Username or email">
              <Input
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                placeholder="e.g. ramesh  or  you@email.com"
                value={login}
                onChange={(e) => setLogin(e.target.value)}
              />
            </Field>
            <Field label="Password">
              <div className="relative">
                <Input
                  type={show ? 'text' : 'password'}
                  autoComplete="current-password"
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="pr-11"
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
            </Field>

            {error && <Alert>{error}</Alert>}

            <Button type="submit" size="lg" className="w-full" loading={busy}>
              Log in {!busy && <ArrowRight className="h-4 w-4" />}
            </Button>
          </form>

          <p className="mt-8 flex items-center justify-center gap-2 text-xs text-zinc-500">
            <LockKeyhole className="h-3.5 w-3.5" /> Accounts are created by the owner.
          </p>
        </div>
      </div>
    </div>
  )
}
