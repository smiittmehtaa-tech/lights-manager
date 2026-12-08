import {
  ChartNoAxesColumnIncreasing,
  Factory,
  FileSpreadsheet,
  LayoutDashboard,
  Package,
  ReceiptIndianRupee,
  Settings,
  UsersRound,
  type LucideIcon,
} from 'lucide-react'
import type { Role } from './auth'

export interface NavItem {
  to: string
  label: string
  icon: LucideIcon
  roles: Role[]
  /** Not built yet — shows a "Soon" badge */
  soon?: boolean
  /** Shown in the phone's bottom bar */
  mobile?: boolean
}

const ALL: Role[] = ['owner', 'admin', 'staff']
const MANAGERS: Role[] = ['owner', 'admin']

export const NAV: NavItem[] = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, roles: ALL, mobile: true },
  { to: '/sales', label: 'Sales', icon: ReceiptIndianRupee, roles: ALL, soon: true, mobile: true },
  { to: '/products', label: 'Products', icon: Package, roles: MANAGERS, soon: true },
  { to: '/import', label: 'Excel import', icon: FileSpreadsheet, roles: MANAGERS, soon: true },
  { to: '/vendors', label: 'Vendors', icon: Factory, roles: MANAGERS, soon: true },
  { to: '/reports', label: 'Reports', icon: ChartNoAxesColumnIncreasing, roles: MANAGERS, soon: true, mobile: true },
  { to: '/users', label: 'Users & logins', icon: UsersRound, roles: ['owner'] },
  { to: '/settings', label: 'Settings', icon: Settings, roles: ['owner'] },
]

export const navFor = (role: Role) => NAV.filter((n) => n.roles.includes(role))
