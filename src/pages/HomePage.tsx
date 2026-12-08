import { useEffect, useState } from 'react'
import { checkSupabaseConnection } from '../lib/supabase'
import { formatDate, formatINR, todayISO } from '../lib/format'

type Status = 'checking' | 'ok' | 'not-configured' | 'error'

const statusText: Record<Status, { text: string; className: string }> = {
  checking: { text: 'Checking…', className: 'text-stone-500' },
  ok: { text: '✅ Connected', className: 'text-green-700' },
  'not-configured': {
    text: '⚠️ Not set up yet (add the Supabase secrets in GitHub)',
    className: 'text-amber-700',
  },
  error: { text: '❌ Cannot reach the database', className: 'text-red-700' },
}

export default function HomePage() {
  const [status, setStatus] = useState<Status>('checking')

  useEffect(() => {
    checkSupabaseConnection().then(setStatus)
  }, [])

  return (
    <div className="space-y-4">
      <div className="rounded-2xl bg-white p-6 shadow-sm">
        <h1 className="text-2xl font-bold">The app is online 🎉</h1>
        <p className="mt-2 text-stone-600">
          This is the starting version. Login, vendors, Excel import, sales and
          profit reports will be added one by one.
        </p>
      </div>

      <div className="rounded-2xl bg-white p-6 shadow-sm">
        <h2 className="font-semibold mb-3">System check</h2>
        <dl className="grid grid-cols-1 sm:grid-cols-[max-content_1fr] gap-x-6 gap-y-2">
          <dt className="text-stone-500">Database</dt>
          <dd className={statusText[status].className}>{statusText[status].text}</dd>
          <dt className="text-stone-500">Today (India)</dt>
          <dd>{formatDate(todayISO())}</dd>
          <dt className="text-stone-500">Money format</dt>
          <dd>{formatINR(123456.5)}</dd>
        </dl>
      </div>
    </div>
  )
}
