import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { can, getSessionUser } from '@/lib/rbac'
import { previewContactOptions } from '@/lib/templates/contact-options'
import { STARTER } from '@/lib/templates/starter'
import { TemplateEditor } from '@/components/templates/TemplateEditor'

export const instant = false

export const metadata: Metadata = { title: 'New template — InviteFlow' }

export default async function NewTemplatePage() {
  const me = await getSessionUser()
  if (!me || !can(me.role, 'templates.write')) redirect('/forbidden')
  return <TemplateEditor initial={STARTER} contacts={await previewContactOptions()} canWrite />
}
