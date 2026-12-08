import { LogOut, PowerOff } from 'lucide-react'
import type { ReactNode } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import Layout from './components/Layout'
import { Logo } from './components/Logo'
import { Button, Spinner } from './components/ui'
import { useAuth, type Role } from './lib/auth'
import AccountPage from './pages/AccountPage'
import ComingSoonPage from './pages/ComingSoonPage'
import DashboardPage from './pages/DashboardPage'
import LoginPage from './pages/LoginPage'
import SettingsPage from './pages/SettingsPage'
import UsersPage from './pages/UsersPage'

/** Shows a page only to the given roles (the database ALSO enforces this). */
function Only({ roles, children }: { roles: Role[]; children: ReactNode }) {
  const { profile } = useAuth()
  return profile && roles.includes(profile.role) ? <>{children}</> : <Navigate to="/" replace />
}

function Splash() {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-white">
      <Logo className="h-20 w-20" />
      <Spinner />
    </div>
  )
}

function Blocked() {
  const { signOut, profileError, session } = useAuth()
  return (
    <div className="flex min-h-dvh items-center justify-center bg-zinc-50 p-6">
      <div className="w-full max-w-sm rounded-3xl bg-white p-8 text-center shadow-sm ring-1 ring-zinc-200/70">
        <span className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-50 text-brand-600">
          <PowerOff className="h-7 w-7" />
        </span>
        <h1 className="text-lg font-semibold">
          {profileError ? 'Your account could not be opened' : 'This account is switched off'}
        </h1>
        <p className="mt-2 text-sm text-zinc-500">Please ask the owner to switch it on.</p>
        {profileError && (
          <p className="mt-4 rounded-xl bg-zinc-50 p-3 text-left font-mono text-xs break-all text-zinc-500 ring-1 ring-zinc-200">
            {session?.user.email}
            <br />
            {profileError}
          </p>
        )}
        <Button variant="secondary" className="mt-6 w-full" icon={<LogOut className="h-4 w-4" />} onClick={signOut}>
          Log out
        </Button>
      </div>
    </div>
  )
}

const MANAGERS: Role[] = ['owner', 'admin']

export default function App() {
  const { loading, session, blocked } = useAuth()
  if (loading) return <Splash />
  if (!session) return <LoginPage />
  if (blocked) return <Blocked />

  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<DashboardPage />} />
        <Route path="account" element={<AccountPage />} />
        <Route path="sales" element={<ComingSoonPage title="Sales" text="Quick daily sales entry — search model, pick lot, set or piece, quantity and price." />} />
        <Route path="products" element={<Only roles={MANAGERS}><ComingSoonPage title="Products" text="All items with their lots, prices and photos, with quick bulk editing." /></Only>} />
        <Route path="import" element={<Only roles={MANAGERS}><ComingSoonPage title="Excel import" text="Upload a vendor Excel, map the columns once, and import thousands of rows safely." /></Only>} />
        <Route path="vendors" element={<Only roles={MANAGERS}><ComingSoonPage title="Vendors" text="Add and edit your suppliers in China. This is the next feature." /></Only>} />
        <Route path="reports" element={<Only roles={MANAGERS}><ComingSoonPage title="Reports" text="Profit by date, product, vendor and shop — with Excel export." /></Only>} />
        <Route path="users" element={<Only roles={['owner']}><UsersPage /></Only>} />
        <Route path="settings" element={<Only roles={['owner']}><SettingsPage /></Only>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  )
}
