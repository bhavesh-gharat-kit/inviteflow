import type { Metadata } from 'next'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { AlertTriangle } from 'lucide-react'
import { can, getSessionUser } from '@/lib/rbac'
import { listLists } from '@/lib/contacts/lists'
import { getSetupStatus } from '@/lib/setup'
import { SendWizard } from '@/components/send/SendWizard'

export const instant = false

export const metadata: Metadata = { title: 'Send a message — InviteFlow' }

export default async function SendPage() {
  const me = await getSessionUser()
  if (!can(me?.role, 'campaigns.write')) redirect('/forbidden')

  const [lists, status] = await Promise.all([listLists(), getSetupStatus()])

  return (
    <div className="space-y-5">
      {!status.emailConnected && (
        <div className="mx-auto flex max-w-5xl gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
          <p>
            <strong>Email is not connected yet,</strong> so nothing can be sent.{' '}
            {can(me?.role, 'settings.manage') ? (
              <Link href="/setup" className="font-medium underline">Connect email now</Link>
            ) : (
              'Ask an admin to connect it.'
            )}{' '}
            You can still write your message in the meantime.
          </p>
        </div>
      )}
      <SendWizard
        initialLists={lists.map((l) => ({ id: l.id, name: l.name, memberCount: l.memberCount }))}
        canUpload={can(me?.role, 'contacts.write')}
      />
    </div>
  )
}
