import { LogOut, PowerOff } from 'lucide-react'
import type { ReactNode } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import Layout from './components/Layout'
import { Logo } from './components/Logo'
import { Button, Spinner } from './components/ui'
import { useAuth, type Perms } from './lib/auth'
import AccountPage from './pages/AccountPage'
import BatchPage from './pages/BatchPage'
import ComingSoonPage from './pages/ComingSoonPage'
import DashboardPage from './pages/DashboardPage'
import ImportPage from './pages/ImportPage'
import LoginPage from './pages/LoginPage'
import PricePage from './pages/PricePage'
import ProductPage from './pages/ProductPage'
import ProductsPage from './pages/ProductsPage'
import SettingsPage from './pages/SettingsPage'
import ShipmentsPage from './pages/ShipmentsPage'
import StockPage from './pages/StockPage'
import UsersPage from './pages/UsersPage'
import VendorsPage from './pages/VendorsPage'
import CountPage from './pages/CountPage'

/** Shows a page only when allowed (the database ALSO enforces this). */
function Only({ perm, children }: { perm: keyof Perms; children: ReactNode }) {
  const { perms } = useAuth()
  return perms[perm] ? <>{children}</> : <Navigate to="/" replace />
}

function Splash() {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-[#0b0b0d]">
      <Logo className="h-20 w-20" />
      <Spinner />
    </div>
  )
}

function Blocked() {
  const { signOut, profileError, session } = useAuth()
  return (
    <div className="flex min-h-dvh items-center justify-center bg-white/[0.04] p-6">
      <div className="w-full max-w-sm rounded-3xl bg-zinc-900 p-8 text-center shadow-sm ring-1 ring-white/[0.07]">
        <span className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-500/15 text-brand-400">
          <PowerOff className="h-7 w-7" />
        </span>
        <h1 className="text-lg font-semibold">
          {profileError ? 'Your account could not be opened' : 'This account is switched off'}
        </h1>
        <p className="mt-2 text-sm text-zinc-400">Please ask the owner to switch it on.</p>
        {profileError && (
          <p className="mt-4 rounded-xl bg-white/[0.04] p-3 text-left font-mono text-xs break-all text-zinc-400 ring-1 ring-white/10">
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
        <Route path="price" element={<PricePage />} />
        <Route path="stock" element={<Only perm="stock"><StockPage /></Only>} />
        <Route path="sales" element={<ComingSoonPage title="Sales" text="Quick daily sales entry for every shop and godown — search model, quantity and price." />} />
        <Route path="import" element={<Only perm="manage"><ImportPage /></Only>} />
        <Route path="shipments" element={<Only perm="manage"><ShipmentsPage /></Only>} />
        <Route path="shipments/:id" element={<Only perm="manage"><BatchPage /></Only>} />
        <Route path="products" element={<Only perm="manage"><ProductsPage /></Only>} />
        <Route path="products/:id" element={<Only perm="manage"><ProductPage /></Only>} />
        <Route path="count" element={<Only perm="manage"><CountPage /></Only>} />
        <Route path="vendors" element={<Only perm="manage"><VendorsPage /></Only>} />
        <Route path="reports" element={<Only perm="profit"><ComingSoonPage title="Profit reports" text="Profit by day, shop and product — with Excel and PDF export." /></Only>} />
        <Route path="users" element={<Only perm="manage"><UsersPage /></Only>} />
        <Route path="settings" element={<Only perm="manage"><SettingsPage /></Only>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  )
}
