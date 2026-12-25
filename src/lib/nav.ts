import {
  Archive,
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

export type NavGroup = 'Every day' | 'New goods' | 'Setup'
export interface NavItem {
  to: string
  label: string
  /** Short name for the phone's bottom bar (only items that have it are shown there) */
  short?: string
  icon: LucideIcon
  group: NavGroup
  show: (p: Perms) => boolean
}

const everyone = () => true
const owner = (p: Perms) => p.manage

export const NAV: NavItem[] = [
  { to: '/', label: 'Home', short: 'Home', icon: House, group: 'Every day', show: everyone },
  { to: '/price', label: 'Check price', short: 'Price', icon: Search, group: 'Every day', show: everyone },
  { to: '/sales', label: 'Sell', short: 'Sell', icon: ReceiptIndianRupee, group: 'Every day', show: (p) => p.sell },
  { to: '/stock', label: 'Stock', short: 'Stock', icon: Warehouse, group: 'Every day', show: (p) => p.stock },
  { to: '/reports', label: 'Profit', icon: ChartNoAxesColumnIncreasing, group: 'Every day', show: (p) => p.profit },
  { to: '/import', label: 'Upload Excel', icon: FileSpreadsheet, group: 'New goods', show: owner },
  { to: '/shipments', label: 'Uploads & prices', icon: Ship, group: 'New goods', show: owner },
  { to: '/count', label: 'Count stock', icon: ClipboardList, group: 'New goods', show: owner },
  { to: '/products', label: 'All items', icon: Package, group: 'New goods', show: owner },
  { to: '/archive', label: 'Archived items', icon: Archive, group: 'Setup', show: owner },
  { to: '/users', label: 'Users & logins', icon: UsersRound, group: 'Setup', show: owner },
  { to: '/settings', label: 'Settings', icon: Settings, group: 'Setup', show: owner },
]

export const navFor = (p: Perms) => NAV.filter((n) => n.show(p))
