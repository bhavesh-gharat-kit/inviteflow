// lib/nav.ts — the dashboard navigation, declared once.
//
// Five top-level entries, on purpose. The app has twenty-odd screens, but
// somebody who has never seen it should meet five words — Home, Send, People,
// Results, Settings — and find the rest only when they go looking: the sub-links
// of a section appear once that section is open.
//
// `permission` decides whether a role sees an entry at all. A group is shown
// when at least one of its children is, and a child only when its own
// permission is held, so a VIEWER sees "Send" with no way to start a send.

import type { Permission } from '@/lib/rbac'

export interface NavChild {
  href: string
  label: string
  permission: Permission
}

export interface NavGroup {
  /** Stable key, also the lucide icon name resolved in the Sidebar. */
  key: string
  label: string
  icon: string
  /** Where clicking the group goes. A group with no children is a plain link. */
  href: string
  children: NavChild[]
}

export const NAV_GROUPS: NavGroup[] = [
  {
    key: 'home',
    label: 'Home',
    icon: 'LayoutDashboard',
    href: '/dashboard',
    children: [{ href: '/dashboard', label: 'Home', permission: 'campaigns.read' }],
  },
  {
    key: 'send',
    label: 'Send',
    icon: 'Send',
    href: '/send',
    children: [
      { href: '/send', label: 'New message', permission: 'campaigns.write' },
      { href: '/campaigns', label: 'Sent messages', permission: 'campaigns.read' },
      { href: '/templates', label: 'Designs', permission: 'templates.read' },
      { href: '/events', label: 'Invitations & RSVP', permission: 'events.read' },
      { href: '/sequences', label: 'Follow-ups', permission: 'campaigns.read' },
      { href: '/whatsapp', label: 'WhatsApp', permission: 'whatsapp.read' },
      { href: '/whatsapp/templates', label: 'WhatsApp templates', permission: 'whatsapp.read' },
      { href: '/whatsapp/opt-outs', label: 'WhatsApp opt-outs', permission: 'whatsapp.read' },
    ],
  },
  {
    key: 'people',
    label: 'People',
    icon: 'Users',
    href: '/contacts',
    children: [
      { href: '/contacts', label: 'Everyone', permission: 'contacts.read' },
      { href: '/lists', label: 'Lists', permission: 'contacts.read' },
      { href: '/import', label: 'Add from a file', permission: 'contacts.write' },
      { href: '/suppression', label: 'Do not email', permission: 'contacts.read' },
    ],
  },
  {
    key: 'results',
    label: 'Results',
    icon: 'ChartBar',
    href: '/reports',
    children: [{ href: '/reports', label: 'Results', permission: 'campaigns.read' }],
  },
  {
    key: 'settings',
    label: 'Settings',
    icon: 'Settings',
    href: '/settings',
    children: [
      { href: '/settings', label: 'Settings', permission: 'settings.manage' },
      { href: '/users', label: 'Team', permission: 'users.manage' },
      { href: '/audit-logs', label: 'Activity log', permission: 'audit.read' },
    ],
  },
]

/** Does `pathname` belong to `href` — the page itself or anything beneath it? */
export function pathMatches(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`)
}

/**
 * The child that owns this path: the LONGEST matching href, because
 * /whatsapp/templates must not light up "WhatsApp" as well.
 */
export function activeChild(group: NavGroup, pathname: string): NavChild | null {
  let best: NavChild | null = null
  for (const child of group.children) {
    if (!pathMatches(pathname, child.href)) continue
    if (!best || child.href.length > best.href.length) best = child
  }
  return best
}
