import { Link, Outlet } from 'react-router-dom'

export default function Layout() {
  return (
    <div className="min-h-dvh flex flex-col">
      <header className="bg-amber-700 text-amber-50 shadow">
        <div className="mx-auto max-w-6xl px-4 py-3 flex items-center gap-3">
          <Link to="/" className="flex items-center gap-2 font-semibold text-lg">
            <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" className="h-8 w-8 rounded-lg" />
            Lights Manager
          </Link>
        </div>
      </header>
      <main className="flex-1 mx-auto w-full max-w-6xl px-4 py-6">
        <Outlet />
      </main>
    </div>
  )
}
