import { redirect } from 'next/navigation'
import { UserRole } from '@prisma/client'
import { getSessionUser, ROLE_LABELS } from '@/lib/rbac'
import { MobileNav, Sidebar } from '@/components/layouts/Sidebar'
import { UserMenu } from '@/components/layouts/UserMenu'

// Everything on this route is derived from the signed-in session, so there is
// nothing to prerender. `instant = false` opts it out of Next 16's
// cacheComponents prerender pass rather than wrapping the whole page in a
// Suspense boundary that would only ever show a skeleton.
export const instant = false

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const user = await getSessionUser()

  // The middleware already guards these paths; this is the server-side backstop
  // so a page can never render without a user object.
  // `expired` stops the proxy bouncing a still-signed-in (but deactivated) token
  // straight back to /dashboard, which would loop.
  if (!user) redirect('/login?expired=1')
  if (user.forcePasswordChange) redirect('/change-password')

  return (
    <div className="flex min-h-screen">
      <Sidebar role={user.role} />
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Sticky, so the user menu (and the mobile menu button) stay reachable while scrolling. */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-slate-200 bg-white/95 px-4 backdrop-blur">
          <MobileNav role={user.role} />
          <span className="hidden lg:block" />
          <UserMenu
            name={user.name}
            email={user.email}
            roleLabel={ROLE_LABELS[user.role as UserRole] ?? user.role}
          />
        </header>
        <main className="min-w-0 flex-1 p-4 sm:p-6">{children}</main>
      </div>
    </div>
  )
}
