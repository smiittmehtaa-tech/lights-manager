import { KeyRound, LogOut } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Avatar } from '../components/Layout'
import { useToast } from '../components/Toast'
import { Alert, Badge, Button, Card, Field, Input, PageHeader } from '../components/ui'
import { roleLabel, useAuth } from '../lib/auth'
import { supabase } from '../lib/supabase'

export default function AccountPage() {
  const { profile, signOut } = useAuth()
  const toast = useToast()
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (!profile) return null

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (pw.length < 6) return setError('Password must be at least 6 characters.')
    if (pw !== pw2) return setError('The two passwords do not match.')
    setBusy(true)
    const { error } = await supabase!.auth.updateUser({ password: pw })
    setBusy(false)
    if (error) return setError(error.message)
    setPw('')
    setPw2('')
    toast.success('Your password has been changed')
  }

  return (
    <div className="animate-fade-up max-w-2xl">
      <PageHeader title="My account" />
      <Card className="mb-6 flex items-center gap-4 p-5">
        <Avatar name={profile.full_name || profile.login || '?'} className="h-14 w-14 text-lg" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-lg font-semibold">{profile.full_name}</p>
          <p className="truncate font-mono text-sm text-zinc-400">{profile.login}</p>
        </div>
        <Badge tone={profile.role === 'owner' ? 'brand' : profile.role === 'admin' ? 'dark' : 'zinc'}>{roleLabel[profile.role]}</Badge>
      </Card>

      <Card className="p-5 sm:p-6">
        <h2 className="flex items-center gap-2 font-semibold">
          <KeyRound className="h-4 w-4 text-brand-400" /> Change my password
        </h2>
        <form onSubmit={submit} className="mt-5 space-y-4">
          <Field label="New password">
            <Input type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} />
          </Field>
          <Field label="Type it again">
            <Input type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} />
          </Field>
          {error && <Alert>{error}</Alert>}
          <Button type="submit" loading={busy}>Change password</Button>
        </form>
      </Card>

      <Button variant="secondary" className="mt-6 w-full sm:w-auto" icon={<LogOut className="h-4 w-4" />} onClick={signOut}>
        Log out
      </Button>
    </div>
  )
}
