'use client'

import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { LayoutDashboard, Users, Send, ChartBar, Settings, Mails, Menu, X, type LucideIcon } from 'lucide-react'
import { NAV_GROUPS, activeChild } from '@/lib/nav'
import { can } from '@/lib/rbac'
import { cn } from '@/lib/utils'

const ICONS: Record<string, LucideIcon> = { LayoutDashboard, Users, Send, ChartBar, Settings }

function Brand() {
  return (
    <div className="flex h-14 shrink-0 items-center gap-2 border-b border-slate-200 px-4">
      <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-600">
        <Mails className="h-4 w-4 text-white" />
      </div>
      <span className="font-semibold text-slate-900">InviteFlow</span>
    </div>
  )
}

function NavLinks({ role, onNavigate }: { role: string; onNavigate?: () => void }) {
  const pathname = usePathname()

  // A group is offered only when the role can use at least one of its children,
  // and each child only when the role holds that child's own permission.
  const groups = NAV_GROUPS.map((group) => ({
    group,
    children: group.children.filter((c) => can(role, c.permission)),
  })).filter((g) => g.children.length > 0)

  return (
    <nav aria-label="Main" className="flex-1 space-y-1 overflow-y-auto p-3">
      {groups.map(({ group, children }) => {
        const Icon = ICONS[group.icon] ?? LayoutDashboard
        const current = activeChild(group, pathname)
        const open = current !== null
        // Where the group's own link goes: its first visible child, so a role
        // that cannot "start a new message" is not sent to a page it cannot use.
        const href = children.some((c) => c.href === group.href) ? group.href : children[0].href

        return (
          <div key={group.key}>
            <Link
              href={href}
              onClick={onNavigate}
              aria-current={open && children.length === 1 ? 'page' : undefined}
              className={cn(
                'flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
                open ? 'bg-indigo-50 text-indigo-700' : 'text-slate-700 hover:bg-slate-50',
              )}
            >
              <Icon className="h-4 w-4" />
              {group.label}
            </Link>

            {/* The sub-links appear only while the section is open, which is what
                keeps the menu at five words for somebody who is just looking. */}
            {open && children.length > 1 && (
              <ul className="mt-0.5 mb-1 ml-5 space-y-0.5 border-l border-slate-200 pl-3">
                {children.map((child) => {
                  const here = current?.href === child.href
                  return (
                    <li key={child.href}>
                      <Link
                        href={child.href}
                        onClick={onNavigate}
                        aria-current={here ? 'page' : undefined}
                        className={cn(
                          'block rounded-md px-2 py-1.5 text-sm transition-colors',
                          here ? 'font-medium text-indigo-700' : 'text-slate-600 hover:text-slate-900',
                        )}
                      >
                        {child.label}
                      </Link>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        )
      })}
    </nav>
  )
}

/**
 * Desktop sidebar (lg and up). Sticky and exactly one screen tall, so it stays
 * in view however long the page is; a long menu scrolls inside its own <nav>.
 */
export function Sidebar({ role }: { role: string }) {
  return (
    <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r border-slate-200 bg-white lg:flex">
      <Brand />
      <NavLinks role={role} />
    </aside>
  )
}

/** Below lg: a menu button in the header that opens the same links as a drawer. */
export function MobileNav({ role }: { role: string }) {
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('keydown', onKey)
    // Keep the page behind the drawer from scrolling.
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = overflow
    }
  }, [open])

  return (
    <div className="lg:hidden">
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Open menu"
        aria-expanded={open}
        aria-controls="mobile-nav"
        className="-ml-2 flex h-9 w-9 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100"
      >
        <Menu className="h-5 w-5" />
      </button>

      {/* Portalled to <body>: the sticky header's backdrop-blur would otherwise become the
          containing block for this fixed overlay and squash it to the header's height. */}
      {open &&
        createPortal(
          <div
            className="fixed inset-0 z-40 lg:hidden"
            role="dialog"
            aria-modal="true"
            aria-label="Menu"
            id="mobile-nav"
          >
            <div className="absolute inset-0 bg-slate-900/40" onClick={() => setOpen(false)} />
            <div className="relative flex h-full w-64 max-w-[85vw] flex-col bg-white shadow-xl">
              <div className="flex items-center justify-between pr-2">
                <Brand />
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label="Close menu"
                  autoFocus
                  className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              {/* Closing on click (not on route change) also closes it for the page you are already on. */}
              <NavLinks role={role} onNavigate={() => setOpen(false)} />
            </div>
          </div>,
          document.body,
        )}
    </div>
  )
}
