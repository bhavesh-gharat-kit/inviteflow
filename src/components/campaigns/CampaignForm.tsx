'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useForm, useWatch } from 'react-hook-form'
import { useUnsavedChangesGuard } from '@/lib/hooks/useUnsavedChangesGuard'
import { zodResolver } from '@hookform/resolvers/zod'
import toast from 'react-hot-toast'
import { Loader2, Paperclip, Upload, X } from 'lucide-react'
import { api } from '@/lib/client-api'
import { campaignInputSchema, type CampaignFormValues, type CampaignInput } from '@/lib/validation/campaigns'

export interface TemplateOption {
  id: string
  name: string
  subject: string
}

export interface ListOption {
  id: string
  name: string
  memberCount: number
}

export interface AttachmentOption {
  id: string
  name: string
  size: number
}

export interface EventOption {
  id: string
  name: string
  type: string
  startsAt: string
}

interface Props {
  templates: TemplateOption[]
  lists: ListOption[]
  events: EventOption[]
  /** The SMTP defaults, shown as the placeholder so the fallback is visible. */
  smtpDefaults: { fromName: string; fromEmail: string; replyTo: string }
  campaign?: {
    id: string
    name: string
    templateId: string
    eventId: string | null
    listIds: string[]
    attachments: AttachmentOption[]
    fromName: string | null
    fromEmail: string | null
    replyTo: string | null
    scheduledAt: string | null
    delayMsOverride: number | null
    batchSizeOverride: number | null
  }
}

const formatSize = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`)

/** "2026-10-27T14:30" — what <input type="datetime-local"> expects, in local time. */
function toLocalInput(iso: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function CampaignForm({ templates, lists, events, smtpDefaults, campaign }: Props) {
  const router = useRouter()
  const [attachments, setAttachments] = useState<AttachmentOption[]>(campaign?.attachments ?? [])
  const [uploading, setUploading] = useState(false)
  const [showAdvanced, setShowAdvanced] = useState(
    campaign?.delayMsOverride != null || campaign?.batchSizeOverride != null
  )

  const {
    register,
    handleSubmit,
    control,
    setError,
    formState: { errors, isSubmitting, isDirty },
  } = useForm<CampaignFormValues, unknown, CampaignInput>({
    resolver: zodResolver(campaignInputSchema),
    defaultValues: {
      name: campaign?.name ?? '',
      templateId: campaign?.templateId ?? '',
      eventId: campaign?.eventId ?? '',
      listIds: campaign?.listIds ?? [],
      fromName: campaign?.fromName ?? '',
      fromEmail: campaign?.fromEmail ?? '',
      replyTo: campaign?.replyTo ?? '',
      sendMode: campaign?.scheduledAt ? 'schedule' : 'now',
      scheduledAt: toLocalInput(campaign?.scheduledAt ?? null) as unknown as CampaignFormValues['scheduledAt'],
      delayMsOverride: campaign?.delayMsOverride ?? null,
      batchSizeOverride: campaign?.batchSizeOverride ?? null,
      attachmentIds: (campaign?.attachments ?? []).map((a) => a.id),
    },
  })

  // useWatch rather than watch(): the latter cannot be memoised safely and the
  // lint rule rejects it.
  const sendMode = useWatch({ control, name: 'sendMode' })
  const eventId = useWatch({ control, name: 'eventId' })
  const selectedLists = useWatch({ control, name: 'listIds' }) ?? []
  const audienceCeiling = lists
    .filter((l) => selectedLists.includes(l.id))
    .reduce((sum, l) => sum + l.memberCount, 0)

  async function onUpload(file: File) {
    setUploading(true)
    try {
      const form = new FormData()
      form.append('file', file)
      const res = await fetch('/api/campaigns/attachments', { method: 'POST', body: form })
      const data = (await res.json().catch(() => ({}))) as { attachment?: AttachmentOption; error?: string }
      if (!res.ok || !data.attachment) throw new Error(data.error ?? 'Upload failed')
      setAttachments((prev) => [...prev, data.attachment!])
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Upload failed')
    } finally {
      setUploading(false)
    }
  }

  async function onRemoveAttachment(id: string) {
    setAttachments((prev) => prev.filter((a) => a.id !== id))
    await api(`/api/campaigns/attachments/${id}`, 'DELETE', undefined, { quiet: true }).catch(() => {})
  }

  // Set just before leaving for the preview, so a failed save keeps the guard.
  const [leaving, setLeaving] = useState(false)
  useUnsavedChangesGuard(isDirty && !leaving)

  async function onSubmit(values: CampaignInput) {
    const payload = { ...values, attachmentIds: attachments.map((a) => a.id) }
    let created: { campaign: { id: string } }
    try {
      created = await api<{ campaign: { id: string } }>(
        campaign ? `/api/campaigns/${campaign.id}` : '/api/campaigns',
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
    router.push(`/campaigns/${campaign?.id ?? created.campaign.id}/preview`)
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-5" noValidate>
      <div className="card space-y-4 p-5">
        <div>
          <label htmlFor="name" className="field-label">Campaign name</label>
          <input id="name" className="field-input" placeholder="Hackathon 2026 — Pune colleges" {...register('name')} />
          {errors.name && <p className="field-error">{errors.name.message}</p>}
          <p className="mt-1 text-xs text-slate-500">Internal only — recipients never see it.</p>
        </div>

        <div>
          <label htmlFor="templateId" className="field-label">Template</label>
          <select id="templateId" className="field-input" {...register('templateId')}>
            <option value="">Choose a template…</option>
            {templates.map((t) => (
              <option key={t.id} value={t.id}>{t.name} — {t.subject.slice(0, 60)}</option>
            ))}
          </select>
          {errors.templateId && <p className="field-error">{errors.templateId.message}</p>}
          {templates.length === 0 && (
            <p className="mt-1 text-xs text-amber-700">No templates yet — create one under Templates first.</p>
          )}
        </div>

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
            Attaching an event is what makes <code className="rounded bg-slate-100 px-1">{'{{rsvp_url}}'}</code>{' '}
            resolve — each recipient gets their own <code className="rounded bg-slate-100 px-1">/rsvp/&lt;token&gt;</code>{' '}
            link, and <code className="rounded bg-slate-100 px-1">{'{{event.name}}'}</code> and friends get their
            values. The preview screen refuses to launch a template that uses those tags without one.
          </p>
          {eventId && (
            <p className="mt-1 text-xs text-slate-600">
              Responses land under{' '}
              <Link href={`/events/${eventId}`} className="text-indigo-700 hover:underline">this event</Link>.
            </p>
          )}
        </div>
      </div>

      <div className="card space-y-3 p-5">
        <div>
          <span className="field-label">Audience</span>
          <p className="-mt-1 mb-2 text-xs text-slate-500">
            The union of the lists you pick. Suppressed, archived and email-less contacts are dropped — the preview
            screen shows exactly how many.
          </p>
        </div>
        <div className="max-h-64 space-y-1 overflow-y-auto rounded-lg border border-slate-200 p-2">
          {lists.map((l) => (
            <label key={l.id} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-slate-50">
              <input type="checkbox" value={l.id} className="rounded border-slate-300" {...register('listIds')} />
              <span className="flex-1 text-slate-800">{l.name}</span>
              <span className="text-xs text-slate-500">{l.memberCount.toLocaleString('en-IN')}</span>
            </label>
          ))}
          {lists.length === 0 && <p className="px-2 py-3 text-sm text-slate-500">No lists yet — create one under Lists.</p>}
        </div>
        {errors.listIds && <p className="field-error">{errors.listIds.message}</p>}
        {selectedLists.length > 0 && (
          <p className="text-xs text-slate-600">
            Up to {audienceCeiling.toLocaleString('en-IN')} contacts before de-duplication and filtering.
          </p>
        )}
      </div>

      <div className="card space-y-4 p-5">
        <div>
          <span className="field-label">Attachments</span>
          <p className="-mt-1 text-xs text-slate-500">
            Sent with every email in this campaign — the proposal-PDF case. Up to 5 files, 15 MB in total.
          </p>
        </div>
        {attachments.length > 0 && (
          <ul className="space-y-1">
            {attachments.map((a) => (
              <li key={a.id} className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm">
                <Paperclip className="h-4 w-4 shrink-0 text-slate-400" />
                <span className="min-w-0 flex-1 truncate text-slate-800">{a.name}</span>
                <span className="text-xs text-slate-500">{formatSize(a.size)}</span>
                <button type="button" onClick={() => onRemoveAttachment(a.id)} aria-label={`Remove ${a.name}`} className="text-slate-400 hover:text-red-600">
                  <X className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
        )}
        <label className="btn-secondary w-fit cursor-pointer">
          {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
          Add a file
          <input
            type="file"
            className="hidden"
            disabled={uploading || attachments.length >= 5}
            onChange={(e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (file) void onUpload(file)
            }}
          />
        </label>
      </div>

      <div className="card space-y-4 p-5">
        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <label htmlFor="fromName" className="field-label">From name</label>
            <input id="fromName" className="field-input" placeholder={smtpDefaults.fromName || 'From Settings'} {...register('fromName')} />
            {errors.fromName && <p className="field-error">{errors.fromName.message}</p>}
          </div>
          <div>
            <label htmlFor="fromEmail" className="field-label">From email</label>
            <input id="fromEmail" className="field-input" placeholder={smtpDefaults.fromEmail || 'From Settings'} {...register('fromEmail')} />
            {errors.fromEmail && <p className="field-error">{errors.fromEmail.message}</p>}
          </div>
          <div>
            <label htmlFor="replyTo" className="field-label">Reply-To</label>
            <input id="replyTo" className="field-input" placeholder={smtpDefaults.replyTo || 'From Settings'} {...register('replyTo')} />
            {errors.replyTo && <p className="field-error">{errors.replyTo.message}</p>}
          </div>
        </div>
        <p className="text-xs text-slate-500">
          Blank uses the SMTP settings. A From address on a domain the mail host is not authorised to send for will be
          rejected or land in spam regardless of SPF/DKIM.
        </p>
      </div>

      <div className="card space-y-4 p-5">
        <span className="field-label">When</span>
        <div className="space-y-2">
          <label className="flex cursor-pointer items-start gap-2 text-sm">
            <input type="radio" value="now" className="mt-1" {...register('sendMode')} />
            <span>
              <span className="font-medium text-slate-800">Send now</span>
              <span className="block text-xs text-slate-500">
                Queued immediately after you confirm. The throttle, quiet hours and the hourly cap still apply.
              </span>
            </span>
          </label>
          <label className="flex cursor-pointer items-start gap-2 text-sm">
            <input type="radio" value="schedule" className="mt-1" {...register('sendMode')} />
            <span>
              <span className="font-medium text-slate-800">Schedule</span>
              <span className="block text-xs text-slate-500">
                Rows are queued now and held until this time; a runner picks them up then.
              </span>
            </span>
          </label>
        </div>
        {sendMode === 'schedule' && (
          <div>
            <label htmlFor="scheduledAt" className="field-label">Date and time</label>
            <input id="scheduledAt" type="datetime-local" className="field-input sm:w-64" {...register('scheduledAt')} />
            {errors.scheduledAt && <p className="field-error">{errors.scheduledAt.message}</p>}
          </div>
        )}
      </div>

      <div className="card p-5">
        <button type="button" onClick={() => setShowAdvanced((v) => !v)} className="text-sm font-medium text-indigo-700 hover:text-indigo-800">
          {showAdvanced ? 'Hide' : 'Show'} throttle overrides for this campaign
        </button>
        {showAdvanced && (
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="delayMsOverride" className="field-label">Delay between emails (ms)</label>
              <input id="delayMsOverride" type="number" min={0} className="field-input" placeholder="Use the global setting" {...register('delayMsOverride')} />
              {errors.delayMsOverride && <p className="field-error">{errors.delayMsOverride.message}</p>}
            </div>
            <div>
              <label htmlFor="batchSizeOverride" className="field-label">Emails per SMTP connection</label>
              <input id="batchSizeOverride" type="number" min={1} className="field-input" placeholder="Use the global setting" {...register('batchSizeOverride')} />
              {errors.batchSizeOverride && <p className="field-error">{errors.batchSizeOverride.message}</p>}
            </div>
            <p className="text-xs text-slate-500 sm:col-span-2">
              The hourly and daily caps are deliberately not overridable here — they protect the mail account as a
              whole, not one campaign.
            </p>
          </div>
        )}
      </div>

      <div className="flex justify-end gap-2">
        <button type="button" onClick={() => router.back()} className="btn-secondary">Cancel</button>
        <button type="submit" disabled={isSubmitting} className="btn-primary">
          {isSubmitting && <Loader2 className="h-4 w-4 animate-spin" />}
          {campaign ? 'Save and review' : 'Create and review'}
        </button>
      </div>
    </form>
  )
}
