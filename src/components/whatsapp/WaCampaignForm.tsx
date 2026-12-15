'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useForm, useWatch } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import toast from 'react-hot-toast'
import { Loader2 } from 'lucide-react'
import { api } from '@/lib/client-api'
import { useUnsavedChangesGuard } from '@/lib/hooks/useUnsavedChangesGuard'
import { waCampaignInputSchema, type WaCampaignFormValues, type WaCampaignInput } from '@/lib/validation/whatsapp'

export interface WaTemplateOption {
  id: string
  name: string
  language: string
  category: string
  headerFormat: string
  bodyText: string
  paramMap: string[]
  buttons: { type?: string; text?: string; url?: string }[] | null
}

export interface ListOption {
  id: string
  name: string
  memberCount: number
}

export interface EventOption {
  id: string
  name: string
  startsAt: string
}

interface Props {
  templates: WaTemplateOption[]
  lists: ListOption[]
  events: EventOption[]
  campaign?: {
    id: string
    name: string
    templateId: string
    eventId: string | null
    listIds: string[]
    headerMediaUrl: string | null
    buttonParamMap: string[]
    scheduledAt: string | null
    delayMsOverride: number | null
  }
}

/** "2026-12-11T14:30" — what <input type="datetime-local"> expects, in local time. */
function toLocalInput(iso: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function WaCampaignForm({ templates, lists, events, campaign }: Props) {
  const router = useRouter()
  const [buttonParamMap, setButtonParamMap] = useState<string[]>(campaign?.buttonParamMap ?? [])
  const [leaving, setLeaving] = useState(false)

  const {
    register,
    handleSubmit,
    control,
    setError,
    formState: { errors, isSubmitting, isDirty },
  } = useForm<WaCampaignFormValues, unknown, WaCampaignInput>({
    resolver: zodResolver(waCampaignInputSchema),
    defaultValues: {
      name: campaign?.name ?? '',
      templateId: campaign?.templateId ?? '',
      eventId: campaign?.eventId ?? '',
      listIds: campaign?.listIds ?? [],
      headerMediaUrl: campaign?.headerMediaUrl ?? '',
      buttonParamMap: campaign?.buttonParamMap ?? [],
      sendMode: campaign?.scheduledAt ? 'schedule' : 'now',
      scheduledAt: toLocalInput(campaign?.scheduledAt ?? null) as unknown as WaCampaignFormValues['scheduledAt'],
      delayMsOverride: campaign?.delayMsOverride ?? null,
    },
  })

  const sendMode = useWatch({ control, name: 'sendMode' })
  const templateId = useWatch({ control, name: 'templateId' })
  const selectedLists = useWatch({ control, name: 'listIds' }) ?? []

  const template = useMemo(() => templates.find((t) => t.id === templateId) ?? null, [templates, templateId])
  const needsMedia = template !== null && template.headerFormat !== 'NONE' && template.headerFormat !== 'TEXT'
  // Only URL buttons take a parameter; a quick-reply button carries nothing.
  const urlButtons = (template?.buttons ?? []).filter((b) => (b.type ?? '').toUpperCase() === 'URL')
  const dynamicButtons = urlButtons.filter((b) => (b.url ?? '').includes('{{1}}'))

  const audienceCeiling = lists.filter((l) => selectedLists.includes(l.id)).reduce((sum, l) => sum + l.memberCount, 0)

  useUnsavedChangesGuard(isDirty && !leaving)

  async function onSubmit(values: WaCampaignInput) {
    const payload = { ...values, buttonParamMap: buttonParamMap.slice(0, dynamicButtons.length) }
    let created: { campaign: { id: string } }
    try {
      created = await api<{ campaign: { id: string } }>(
        campaign ? `/api/wa/campaigns/${campaign.id}` : '/api/wa/campaigns',
        campaign ? 'PATCH' : 'POST',
        payload,
        { quiet: true }
      )
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not save the campaign'
      if (/name/i.test(message)) setError('name', { message })
      else toast.error(message)
      return
    }
    setLeaving(true)
    toast.success(campaign ? 'Campaign saved' : 'Draft created — review the preview before sending')
    // Straight to the preview: a campaign that has not been previewed cannot be sent.
    router.push(`/whatsapp/${campaign?.id ?? created.campaign.id}/preview`)
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-5" noValidate>
      <div className="card space-y-4 p-5">
        <div>
          <label htmlFor="name" className="field-label">Campaign name</label>
          <input id="name" className="field-input" placeholder="Hackathon 2026 — Pune colleges (WhatsApp)" {...register('name')} />
          {errors.name && <p className="field-error">{errors.name.message}</p>}
          <p className="mt-1 text-xs text-slate-500">Internal only — recipients never see it.</p>
        </div>

        <div>
          <label htmlFor="templateId" className="field-label">Approved template</label>
          <select id="templateId" className="field-input" {...register('templateId')}>
            <option value="">Choose a template…</option>
            {templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} ({t.language}) — {t.bodyText.slice(0, 50)}
              </option>
            ))}
          </select>
          {errors.templateId && <p className="field-error">{errors.templateId.message}</p>}
          {templates.length === 0 && (
            <p className="mt-1 text-xs text-amber-700">
              No approved templates. Meta must approve a template before it can be sent —{' '}
              <Link href="/whatsapp/templates" className="underline">sync or submit one</Link> first.
            </p>
          )}
        </div>

        {template && (
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <p className="text-xs font-medium tracking-wide text-slate-500 uppercase">
              {template.category.toLowerCase()} · {template.language}
            </p>
            <p className="mt-1.5 text-sm whitespace-pre-wrap text-slate-800">{template.bodyText}</p>
            {template.paramMap.length > 0 && (
              <ul className="mt-2 space-y-0.5 text-xs text-slate-600">
                {template.paramMap.map((p, i) => (
                  <li key={i}>
                    <code className="rounded bg-white px-1">{`{{${i + 1}}}`}</code> ← {p || <span className="text-red-600">nothing mapped</span>}
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-2 text-xs text-slate-500">
              The copy lives at Meta. To change it, create a new template — editing is not possible once it is approved.
            </p>
          </div>
        )}

        <div>
          <label htmlFor="eventId" className="field-label">Event (optional)</label>
          <select id="eventId" className="field-input" {...register('eventId')}>
            <option value="">No event — a plain campaign</option>
            {events.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name} — {new Date(e.startsAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
              </option>
            ))}
          </select>
          {errors.eventId && <p className="field-error">{errors.eventId.message}</p>}
          <p className="mt-1 text-xs text-slate-500">
            Attaching an event gives <code className="rounded bg-slate-100 px-1">{'{{event.name}}'}</code> and friends
            their values, and lets a parameter carry a per-recipient{' '}
            <code className="rounded bg-slate-100 px-1">{'{{rsvp_url}}'}</code> link. The same invitation token as the
            email channel, so a contact invited on both does not get two.
          </p>
        </div>

        {needsMedia && (
          <div>
            <label htmlFor="headerMediaUrl" className="field-label">
              Header {template?.headerFormat.toLowerCase()} URL
            </label>
            <input id="headerMediaUrl" className="field-input" placeholder="https://…" {...register('headerMediaUrl')} />
            {errors.headerMediaUrl && <p className="field-error">{errors.headerMediaUrl.message}</p>}
            <p className="mt-1 text-xs text-slate-500">
              Meta fetches this itself, so it must be publicly reachable over https — not behind a login, and not on
              localhost.
            </p>
          </div>
        )}

        {dynamicButtons.length > 0 && (
          <div>
            <span className="field-label">Button links</span>
            <p className="mb-2 text-xs text-slate-500">
              These buttons have a dynamic URL suffix. What goes in each is per campaign, not per template.
            </p>
            {dynamicButtons.map((b, i) => (
              <div key={i} className="mb-2 flex items-center gap-2">
                <span className="w-32 shrink-0 truncate text-xs text-slate-600">{b.text ?? `Button ${i + 1}`}</span>
                <input
                  className="field-input"
                  placeholder="rsvp_url"
                  value={buttonParamMap[i] ?? ''}
                  onChange={(e) => {
                    const next = [...buttonParamMap]
                    while (next.length < dynamicButtons.length) next.push('')
                    next[i] = e.target.value
                    setButtonParamMap(next)
                  }}
                />
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="card space-y-4 p-5">
        <div>
          <span className="field-label">Audience</span>
          <p className="mb-2 text-xs text-slate-500">
            The union of these lists, minus anyone opted out, archived, or without a usable mobile number. The preview
            screen shows the exact figures.
          </p>
          <div className="max-h-56 space-y-1 overflow-y-auto rounded-lg border border-slate-200 p-2">
            {lists.map((l) => (
              <label key={l.id} className="flex items-center gap-2 rounded px-2 py-1 text-sm hover:bg-slate-50">
                <input type="checkbox" value={l.id} className="rounded border-slate-300" {...register('listIds')} />
                <span className="text-slate-800">{l.name}</span>
                <span className="text-xs text-slate-500">{l.memberCount.toLocaleString('en-IN')} contacts</span>
              </label>
            ))}
            {lists.length === 0 && <p className="px-2 py-1 text-sm text-slate-500">No lists yet.</p>}
          </div>
          {errors.listIds && <p className="field-error">{errors.listIds.message}</p>}
          {audienceCeiling > 0 && (
            <p className="mt-1.5 text-xs text-slate-600">
              At most {audienceCeiling.toLocaleString('en-IN')} contacts before opt-outs and unusable numbers are
              removed.
            </p>
          )}
        </div>

        <div>
          <span className="field-label">When</span>
          <div className="flex flex-wrap gap-4">
            <label className="flex items-center gap-2 text-sm">
              <input type="radio" value="now" {...register('sendMode')} /> As soon as it is launched
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="radio" value="schedule" {...register('sendMode')} /> At a set time
            </label>
          </div>
          {sendMode === 'schedule' && (
            <div className="mt-2">
              <input type="datetime-local" className="field-input" {...register('scheduledAt')} />
              {errors.scheduledAt && <p className="field-error">{errors.scheduledAt.message}</p>}
              <p className="mt-1 text-xs text-slate-500">
                Quiet hours still apply, so a time inside them simply waits for the window to close.
              </p>
            </div>
          )}
        </div>

        <details className="text-sm" open={campaign?.delayMsOverride != null}>
          <summary className="cursor-pointer text-slate-700">Throttle for this campaign</summary>
          <div className="mt-3">
            <label htmlFor="delayMsOverride" className="field-label">Delay between messages (ms)</label>
            <input id="delayMsOverride" type="number" min={0} className="field-input" {...register('delayMsOverride')} />
            {errors.delayMsOverride && <p className="field-error">{errors.delayMsOverride.message}</p>}
            <p className="mt-1 text-xs text-slate-500">
              Blank uses the global setting. The hourly and daily caps are deliberately not overridable here — they
              protect the number&rsquo;s quality rating for every campaign, not just this one.
            </p>
          </div>
        </details>
      </div>

      <div className="flex items-center gap-3">
        <button type="submit" disabled={isSubmitting} className="btn-primary">
          {isSubmitting && <Loader2 className="h-4 w-4 animate-spin" />}
          {campaign ? 'Save and review' : 'Create draft and review'}
        </button>
        <Link href={campaign ? `/whatsapp/${campaign.id}` : '/whatsapp'} className="text-sm text-slate-600 hover:text-slate-900">
          Cancel
        </Link>
      </div>
    </form>
  )
}
