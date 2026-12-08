import {
  ChartNoAxesColumnIncreasing,
  ClipboardList,
  FileSpreadsheet,
  House,
  Package,
  ReceiptIndianRupee,
  Search,
  Settings,
  Ship,
  UsersRound,
  Warehouse,
  type LucideIcon,
} from 'lucide-react'
import type { Perms } from './auth'

export interface NavItem {
  to: string
  label: string
  icon: LucideIcon
  show: (p: Perms) => boolean
  /** Not built yet — shows a "Soon" badge */
  soon?: boolean
  /** Shown in the phone's bottom bar */
  mobile?: boolean
}

const everyone = () => true

export const NAV: NavItem[] = [
  { to: '/', label: 'Home', icon: House, show: everyone, mobile: true },
  { to: '/price', label: 'Check price', icon: Search, show: everyone, mobile: true },
  { to: '/stock', label: 'Stock', icon: Warehouse, show: (p) => p.stock, mobile: true },
  { to: '/sales', label: 'Sales', icon: ReceiptIndianRupee, show: everyone, soon: true },
  { to: '/count', label: 'Count stock', icon: ClipboardList, show: (p) => p.manage },
  { to: '/import', label: 'Import Excel', icon: FileSpreadsheet, show: (p) => p.manage },
  { to: '/shipments', label: 'Shipments', icon: Ship, show: (p) => p.manage },
  { to: '/products', label: 'Products', icon: Package, show: (p) => p.manage },
  { to: '/reports', label: 'Profit reports', icon: ChartNoAxesColumnIncreasing, show: (p) => p.profit, soon: true },
  { to: '/users', label: 'Users & logins', icon: UsersRound, show: (p) => p.manage },
  { to: '/settings', label: 'Settings', icon: Settings, show: (p) => p.manage },
]

export const navFor = (p: Perms) => NAV.filter((n) => n.show(p))
