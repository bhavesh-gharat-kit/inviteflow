// lib/nav.ts — the dashboard navigation, declared once.
//
// `permission` decides whether a role sees the item at all; `built` marks the
// phases not yet implemented so the shell shows the real shape of the app
// without offering links that 404.

import type { Permission } from '@/lib/rbac'

export interface NavItem {
  href: string
  label: string
  icon: string // lucide icon name, resolved in Sidebar
  permission: Permission
  built: boolean
  phase?: number
}

export const NAV_ITEMS: NavItem[] = [
  { href: '/dashboard', label: 'Dashboard', icon: 'LayoutDashboard', permission: 'campaigns.read', built: true },
  { href: '/contacts', label: 'Contacts', icon: 'Users', permission: 'contacts.read', built: false, phase: 2 },
  { href: '/lists', label: 'Lists', icon: 'ListChecks', permission: 'contacts.read', built: false, phase: 2 },
  { href: '/templates', label: 'Templates', icon: 'FileText', permission: 'templates.read', built: false, phase: 3 },
  { href: '/campaigns', label: 'Campaigns', icon: 'Send', permission: 'campaigns.read', built: false, phase: 4 },
  { href: '/events', label: 'Events & RSVP', icon: 'CalendarCheck', permission: 'events.read', built: false, phase: 6 },
  { href: '/sequences', label: 'Follow-ups', icon: 'Repeat', permission: 'campaigns.read', built: false, phase: 7 },
  { href: '/reports', label: 'Reports', icon: 'ChartBar', permission: 'campaigns.read', built: false, phase: 8 },
  { href: '/users', label: 'Users', icon: 'UserCog', permission: 'users.manage', built: false, phase: 1 },
  { href: '/settings', label: 'Settings', icon: 'Settings', permission: 'settings.manage', built: false, phase: 1 },
  { href: '/audit-logs', label: 'Audit log', icon: 'ScrollText', permission: 'audit.read', built: false, phase: 1 },
]
