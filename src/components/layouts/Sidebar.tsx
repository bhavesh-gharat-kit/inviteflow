'use client'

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

export function Sidebar({ role }: { role: string }) {
  const pathname = usePathname()
  const items = NAV_ITEMS.filter((item) => can(role, item.permission))

  return (
    <aside className="flex w-60 shrink-0 flex-col border-r border-slate-200 bg-white">
      <div className="flex h-14 items-center gap-2 border-b border-slate-200 px-4">
        <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-600">
          <Mails className="h-4 w-4 text-white" />
        </div>
        <span className="font-semibold text-slate-900">InviteFlow</span>
      </div>

      <nav className="flex-1 space-y-0.5 overflow-y-auto p-3">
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
              className={cn(
                'flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
                active ? 'bg-indigo-50 text-indigo-700' : 'text-slate-700 hover:bg-slate-50'
              )}
            >
              <Icon className="h-4 w-4" />
              {item.label}
            </Link>
          )
        })}
      </nav>
    </aside>
  )
}
