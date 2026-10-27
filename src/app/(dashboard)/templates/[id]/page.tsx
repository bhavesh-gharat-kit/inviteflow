import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { can, getSessionUser } from '@/lib/rbac'
import { getTemplate } from '@/lib/templates/service'
import { previewContactOptions } from '@/lib/templates/contact-options'
import { TemplateEditor } from '@/components/templates/TemplateEditor'

export const instant = false

export const metadata: Metadata = { title: 'Template — InviteFlow' }

export default async function EditTemplatePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const me = await getSessionUser()
  const t = await getTemplate(id)
  if (!t) notFound()

  return (
    // Keyed on the version so a save (router.refresh) remounts with the stored values.
    <TemplateEditor
      key={t.version}
      template={{ id: t.id, name: t.name, subject: t.subject, htmlBody: t.htmlBody, textBody: t.textBody, version: t.version }}
      initial={{ name: t.name, subject: t.subject, htmlBody: t.htmlBody, textBody: t.textBody }}
      contacts={await previewContactOptions()}
      canWrite={can(me?.role, 'templates.write')}
    />
  )
}
