import { redirect } from 'next/navigation'
import { getSessionUser } from '@/lib/rbac'

// Everything on this route is derived from the signed-in session, so there is
// nothing to prerender. `instant = false` opts it out of Next 16's
// cacheComponents prerender pass rather than wrapping the whole page in a
// Suspense boundary that would only ever show a skeleton.
export const instant = false

export default async function RootPage() {
  const user = await getSessionUser()
  redirect(user ? '/dashboard' : '/login')
}
