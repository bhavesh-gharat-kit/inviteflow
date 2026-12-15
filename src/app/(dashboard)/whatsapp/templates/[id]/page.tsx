import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { format } from 'date-fns'
import { ArrowLeft } from 'lucide-react'
import { can, getSessionUser } from '@/lib/rbac'
import { getWaTemplate } from '@/lib/whatsapp/templates'
import { WaTemplateEditor } from '@/components/whatsapp/WaTemplateEditor'
import { WaTemplateStatusBadge } from '@/components/whatsapp/WaTemplateStatusBadge'

export const instant = false

export const metadata: Metadata = { title: 'WhatsApp template — InviteFlow' }

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.map((v) => (typeof v === 'string' ? v : '')) : []
}

export default async function WaTemplatePage({ params }: { params: Promise<{ id: string }> }) {
  const me = await getSessionUser()
  const { id } = await params

  const template = await getWaTemplate(id)
  if (!template) notFound()

  const readOnly = !can(me?.role, 'whatsapp.write')

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <Link href="/whatsapp/templates" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
          <ArrowLeft className="h-4 w-4" />
          WhatsApp templates
        </Link>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <h1 className="text-xl font-semibold text-slate-900">{template.name}</h1>
          <span className="text-sm text-slate-500">({template.language})</span>
          <WaTemplateStatusBadge status={template.status} />
          {template.qualityScore && (
            <span className={`text-xs ${template.qualityScore.toUpperCase() === 'RED' ? 'text-red-600' : 'text-slate-500'}`}>
              quality {template.qualityScore.toLowerCase()}
            </span>
          )}
        </div>
        <p className="mt-1 text-sm text-slate-600">
          {template.metaId ? `Meta id ${template.metaId}` : 'Not submitted to Meta yet'}
          {template.syncedAt && ` · last synced ${format(template.syncedAt, 'd MMM yyyy, HH:mm')}`}
          {template.updatedBy && ` · last edited by ${template.updatedBy.name}`}
        </p>
      </div>

      {readOnly ? (
        <div className="card space-y-3 p-5">
          <p className="rounded-lg bg-slate-50 p-3 text-sm whitespace-pre-wrap text-slate-800">{template.bodyText}</p>
          <div>
            <h2 className="text-xs font-medium tracking-wide text-slate-500 uppercase">Parameter mapping</h2>
            <ul className="mt-1 space-y-0.5 text-sm text-slate-700">
              {asStringArray(template.paramMap).map((p, i) => (
                <li key={i}>
                  <code className="rounded bg-slate-100 px-1 text-xs">{`{{${i + 1}}}`}</code> ← {p || '(nothing)'}
                </li>
              ))}
              {asStringArray(template.paramMap).length === 0 && <li className="text-slate-500">No parameters.</li>}
            </ul>
          </div>
          <p className="text-xs text-slate-500">You have read-only access to WhatsApp.</p>
        </div>
      ) : (
        <WaTemplateEditor
          canSubmit={can(me?.role, 'whatsapp.send')}
          template={{
            id: template.id,
            name: template.name,
            language: template.language,
            category: template.category,
            status: template.status,
            headerFormat: template.headerFormat,
            headerText: template.headerText,
            bodyText: template.bodyText,
            footerText: template.footerText,
            paramMap: asStringArray(template.paramMap),
            headerParamMap: asStringArray(template.headerParamMap),
            rejectedReason: template.rejectedReason,
            campaignCount: template._count.campaigns,
          }}
        />
      )}
    </div>
  )
}
