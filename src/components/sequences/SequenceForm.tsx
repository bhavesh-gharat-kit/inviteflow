'use client'

import { useState } from 'react'
import { useUnsavedChangesGuard } from '@/lib/hooks/useUnsavedChangesGuard'
import { useRouter } from 'next/navigation'
import toast from 'react-hot-toast'
import { Loader2, Plus, Trash2 } from 'lucide-react'
import { api } from '@/lib/client-api'
import {
  CONDITIONS,
  CONDITION_LABELS,
  MAX_FOLLOWUPS_CEILING,
  MAX_STEPS,
  sequenceInputSchema,
  type ConditionValue,
} from '@/lib/validation/sequences'

export interface SequenceFormValue {
  id: string
  name: string
  description: string
  campaignId: string | null
  eventId: string | null
  maxFollowUps: number
  steps: { offsetDays: number; condition: ConditionValue; templateId: string }[]
}

export interface SequenceFormOptions {
  templates: { id: string; name: string }[]
  campaigns: { id: string; name: string; eventId: string | null }[]
  events: { id: string; name: string }[]
}

interface StepDraft {
  offsetDays: string
  condition: ConditionValue
  templateId: string
}

/** Plain state rather than react-hook-form, for the same reason as EventForm: a nested array. The zod schema is shared with the API. */
export function SequenceForm({ sequence, options }: { sequence?: SequenceFormValue; options: SequenceFormOptions }) {
  const router = useRouter()
  const [name, setName] = useState(sequence?.name ?? '')
  const [description, setDescription] = useState(sequence?.description ?? '')
  const [campaignId, setCampaignId] = useState(sequence?.campaignId ?? '')
  const [eventId, setEventId] = useState(sequence?.eventId ?? '')
  const [maxFollowUps, setMaxFollowUps] = useState(String(sequence?.maxFollowUps ?? 3))
  const [steps, setSteps] = useState<StepDraft[]>(
    sequence?.steps.map((s) => ({ ...s, offsetDays: String(s.offsetDays) })) ?? [{ offsetDays: '3', condition: 'ALWAYS', templateId: '' }]
  )
  const [busy, setBusy] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})

  // Compared against the values the form opened with; cleared once a save succeeds.
  const snapshot = JSON.stringify([name, description, campaignId, eventId, maxFollowUps, steps])
  const [initialSnapshot] = useState(snapshot)
  const [leaving, setLeaving] = useState(false)
  useUnsavedChangesGuard(!leaving && snapshot !== initialSnapshot)

  const campaignEvent = options.campaigns.find((c) => c.id === campaignId)?.eventId ?? null
  const hasEvent = Boolean(eventId || campaignEvent)

  function patch(i: number, p: Partial<StepDraft>) {
    setSteps((s) => s.map((x, j) => (j === i ? { ...x, ...p } : x)))
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    const parsed = sequenceInputSchema.safeParse({
      name,
      description: description || null,
      campaignId: campaignId || null,
      eventId: eventId || null,
      maxFollowUps,
      steps: steps.map((s) => ({ ...s, offsetDays: s.offsetDays === '' ? NaN : s.offsetDays })),
    })
    if (!parsed.success) {
      const next: Record<string, string> = {}
      for (const issue of parsed.error.issues) next[issue.path.join('.')] ??= issue.message
      setErrors(next)
      return
    }
    if (!hasEvent && parsed.data.steps.some((s) => s.condition === 'NO_RSVP')) {
      setErrors({ steps: 'A "hasn\'t responded" step needs an event — pick one, or a campaign that carries one.' })
      return
    }
    setErrors({})
    setBusy(true)
    try {
      if (sequence) {
        await api(`/api/sequences/${sequence.id}`, 'PATCH', parsed.data)
        setLeaving(true)
        toast.success('Sequence saved')
        router.push(`/sequences/${sequence.id}`)
      } else {
        const res = await api<{ sequence: { id: string } }>('/api/sequences', 'POST', parsed.data)
        setLeaving(true)
        toast.success('Sequence created — it is off until you switch it on')
        router.push(`/sequences/${res.sequence.id}`)
      }
      router.refresh()
    } catch {
      // api() already toasted the server's message
    } finally {
      setBusy(false)
    }
  }

  const err = (k: string) => errors[k] && <p className="field-error">{errors[k]}</p>

  return (
    <form onSubmit={onSubmit} className="space-y-5" noValidate>
      <div className="card space-y-4 p-5">
        <div>
          <label htmlFor="name" className="field-label">Name</label>
          <input id="name" className="field-input" placeholder="Hackathon — remind non-responders" value={name} onChange={(e) => setName(e.target.value)} />
          {err('name')}
        </div>
        <div>
          <label htmlFor="description" className="field-label">Note (optional)</label>
          <input id="description" className="field-input" value={description} onChange={(e) => setDescription(e.target.value)} />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="campaign" className="field-label">Follow up on campaign</label>
            <select id="campaign" className="field-input" value={campaignId} onChange={(e) => setCampaignId(e.target.value)}>
              <option value="">None — I will enrol a list by hand</option>
              {options.campaigns.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
            <p className="mt-1 text-xs text-slate-500">
              Everyone this campaign actually sends to, from the moment you create the sequence, is enrolled automatically.
            </p>
          </div>
          <div>
            <label htmlFor="event" className="field-label">Event to check responses against</label>
            <select id="event" className="field-input" value={eventId} onChange={(e) => setEventId(e.target.value)}>
              <option value="">{campaignEvent ? "The campaign's event" : 'None'}</option>
              {options.events.map((ev) => (
                <option key={ev.id} value={ev.id}>{ev.name}</option>
              ))}
            </select>
            <p className="mt-1 text-xs text-slate-500">Anyone who answers it (accept, decline or waitlist) is dropped from the sequence.</p>
          </div>
        </div>
      </div>

      <div className="card space-y-4 p-5">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">Steps</h2>
          <p className="text-xs text-slate-500">Each step goes out N days after the previous mail was sent (after the campaign, for step 1).</p>
        </div>
        {err('steps')}
        <ol className="space-y-3">
          {steps.map((s, i) => (
            <li key={i} className="rounded-lg border border-slate-200 p-3">
              <div className="grid items-end gap-3 sm:grid-cols-[auto_5rem_1fr_1fr_auto]">
                <span className="flex h-9 w-7 items-center text-sm font-semibold text-slate-500">{i + 1}.</span>
                <div>
                  <label className="field-label" htmlFor={`off-${i}`}>After (days)</label>
                  <input id={`off-${i}`} type="number" min={0} max={90} className="field-input" value={s.offsetDays} onChange={(e) => patch(i, { offsetDays: e.target.value })} />
                </div>
                <div>
                  <label className="field-label" htmlFor={`cond-${i}`}>Only if the contact…</label>
                  <select id={`cond-${i}`} className="field-input" value={s.condition} onChange={(e) => patch(i, { condition: e.target.value as ConditionValue })}>
                    {CONDITIONS.map((c) => (
                      <option key={c} value={c} disabled={c === 'NO_RSVP' && !hasEvent}>{CONDITION_LABELS[c]}{c === 'NO_RSVP' && !hasEvent ? ' (needs an event)' : ''}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="field-label" htmlFor={`tpl-${i}`}>Template</label>
                  <select id={`tpl-${i}`} className="field-input" value={s.templateId} onChange={(e) => patch(i, { templateId: e.target.value })}>
                    <option value="">Choose…</option>
                    {options.templates.map((t) => (
                      <option key={t.id} value={t.id}>{t.name}</option>
                    ))}
                  </select>
                  {err(`steps.${i}.templateId`)}
                </div>
                <button type="button" className="rounded-md p-2 text-slate-500 hover:bg-slate-100 hover:text-red-600 disabled:opacity-30" disabled={steps.length === 1} onClick={() => setSteps((x) => x.filter((_, j) => j !== i))} aria-label={`Remove step ${i + 1}`}>
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
              {err(`steps.${i}.offsetDays`)}
            </li>
          ))}
        </ol>
        <button type="button" className="btn-secondary" disabled={steps.length >= MAX_STEPS} onClick={() => setSteps((x) => [...x, { offsetDays: '3', condition: 'ALWAYS', templateId: '' }])}>
          <Plus className="h-4 w-4" />
          Add step
        </button>
        <div className="max-w-xs">
          <label htmlFor="max" className="field-label">Maximum follow-ups per contact</label>
          <input id="max" type="number" min={1} max={MAX_FOLLOWUPS_CEILING} className="field-input" value={maxFollowUps} onChange={(e) => setMaxFollowUps(e.target.value)} />
          {err('maxFollowUps')}
          <p className="mt-1 text-xs text-slate-500">A hard stop, whatever the steps say. At most {MAX_FOLLOWUPS_CEILING}.</p>
        </div>
      </div>

      <div className="flex justify-end gap-2">
        <button type="button" className="btn-secondary" onClick={() => router.back()}>Cancel</button>
        <button type="submit" className="btn-primary" disabled={busy}>
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}
          {sequence ? 'Save changes' : 'Create sequence'}
        </button>
      </div>
    </form>
  )
}
