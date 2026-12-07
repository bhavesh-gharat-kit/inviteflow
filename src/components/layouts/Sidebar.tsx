'use client'

import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import {
  LayoutDashboard,
  Users,
  ListChecks,
  FileText,
  Send,
  CalendarCheck,
  Repeat,
  ChartBar,
  UserCog,
  Settings,
  ScrollText,
  Upload,
  Ban,
  Mails,
  Menu,
  X,
  type LucideIcon,
} from 'lucide-react'
import { NAV_ITEMS } from '@/lib/nav'
import { can } from '@/lib/rbac'
import { cn } from '@/lib/utils'

const ICONS: Record<string, LucideIcon> = {
  LayoutDashboard,
  Users,
  ListChecks,
  FileText,
  Send,
  CalendarCheck,
  Repeat,
  ChartBar,
  UserCog,
  Settings,
  ScrollText,
  Upload,
  Ban,
}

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
  const items = NAV_ITEMS.filter((item) => can(role, item.permission))

  return (
    <nav aria-label="Main" className="flex-1 space-y-0.5 overflow-y-auto p-3">
      {items.map((item) => {
        const Icon = ICONS[item.icon] ?? LayoutDashboard
        const active = pathname === item.href || pathname.startsWith(`${item.href}/`)

        if (!item.built) {
          return (
            <div
              key={item.href}
              className="flex cursor-not-allowed items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-slate-400"
              title={`Arrives in phase ${item.phase}`}
            >
              <Icon className="h-4 w-4" />
              <span className="flex-1">{item.label}</span>
              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">
                P{item.phase}
              </span>
            </div>
          )
        }

        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={onNavigate}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
              active ? 'bg-indigo-50 text-indigo-700' : 'text-slate-700 hover:bg-slate-50',
            )}
          >
            <Icon className="h-4 w-4" />
            {item.label}
          </Link>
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
