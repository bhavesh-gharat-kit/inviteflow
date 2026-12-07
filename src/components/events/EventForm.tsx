'use client'

import { useState } from 'react'
import { useUnsavedChangesGuard } from '@/lib/hooks/useUnsavedChangesGuard'
import { useRouter } from 'next/navigation'
import toast from 'react-hot-toast'
import { ImageIcon, Loader2, Upload, X } from 'lucide-react'
import { api } from '@/lib/client-api'
import { FormBuilder } from '@/components/events/FormBuilder'
import { starterForm, type RsvpFormSchema } from '@/lib/events/form-schema'
import { EVENT_TYPES, EVENT_TYPE_LABELS, eventInputSchema, type EventTypeValue } from '@/lib/validation/events'

export interface EventFormValue {
  id: string
  name: string
  type: EventTypeValue
  description: string
  startsAt: string | null
  endsAt: string | null
  venue: string
  city: string
  capacity: number | null
  registrationDeadline: string | null
  bannerUrl: string | null
  bannerPath: string | null
  formSchema: RsvpFormSchema
}

/** "2026-11-15T09:30" — what <input type="datetime-local"> expects, in local time. */
function toLocalInput(iso: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/**
 * Not react-hook-form, unlike the other forms in this app: the builder's value
 * is a nested array of objects that RHF would have to track field by field, and
 * `useFieldArray` for a polymorphic field type ends up more code than this.
 * The same zod schema still validates, here and on the server.
 */
export function EventForm({ event }: { event?: EventFormValue }) {
  const router = useRouter()
  const [name, setName] = useState(event?.name ?? '')
  const [type, setType] = useState<EventTypeValue>(event?.type ?? 'HACKATHON')
  const [description, setDescription] = useState(event?.description ?? '')
  const [startsAt, setStartsAt] = useState(toLocalInput(event?.startsAt ?? null))
  const [endsAt, setEndsAt] = useState(toLocalInput(event?.endsAt ?? null))
  const [venue, setVenue] = useState(event?.venue ?? '')
  const [city, setCity] = useState(event?.city ?? '')
  const [capacity, setCapacity] = useState(event?.capacity === null || event === undefined ? '' : String(event.capacity))
  const [deadline, setDeadline] = useState(toLocalInput(event?.registrationDeadline ?? null))
  const [banner, setBanner] = useState<{ url: string; path: string } | null>(
    event?.bannerUrl ? { url: event.bannerUrl, path: event.bannerPath ?? '' } : null
  )
  const [schema, setSchema] = useState<RsvpFormSchema>(event?.formSchema ?? starterForm('HACKATHON'))
  // Set once the person has touched the builder, so switching type stops
  // replacing their work with a starter form.
  const [schemaTouched, setSchemaTouched] = useState(Boolean(event))

  const [uploading, setUploading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})

  // Compared against the values the form opened with; cleared once a save succeeds.
  const snapshot = JSON.stringify([name, type, description, startsAt, endsAt, venue, city, capacity, deadline, banner, schema])
  const [initialSnapshot] = useState(snapshot)
  const [leaving, setLeaving] = useState(false)
  useUnsavedChangesGuard(!leaving && snapshot !== initialSnapshot)

  async function onUploadBanner(file: File) {
    setUploading(true)
    try {
      const form = new FormData()
      form.append('file', file)
      const res = await fetch('/api/events/banner', { method: 'POST', body: form })
      const data = (await res.json().catch(() => ({}))) as { url?: string; path?: string; error?: string }
      if (!res.ok || !data.url) throw new Error(data.error ?? 'Upload failed')
      setBanner({ url: data.url, path: data.path ?? '' })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Upload failed')
    } finally {
      setUploading(false)
    }
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    setErrors({})

    // Local datetimes are sent as ISO so the server reads the same instant the
    // person picked, whatever zone it runs in.
    const payload = {
      name,
      type,
      description: description.trim() || null,
      startsAt: startsAt ? new Date(startsAt).toISOString() : '',
      endsAt: endsAt ? new Date(endsAt).toISOString() : null,
      venue: venue.trim() || null,
      city: city.trim() || null,
      capacity: capacity.trim() === '' ? null : Number(capacity),
      registrationDeadline: deadline ? new Date(deadline).toISOString() : null,
      bannerUrl: banner?.url ?? null,
      bannerPath: banner?.path ?? null,
      formSchema: schema,
    }

    const parsed = eventInputSchema.safeParse(payload)
    if (!parsed.success) {
      const flat: Record<string, string> = {}
      for (const issue of parsed.error.issues) {
        const key = issue.path.join('.') || 'form'
        if (!flat[key]) flat[key] = issue.message
      }
      setErrors(flat)
      toast.error(Object.values(flat)[0] ?? 'Please check the form')
      return
    }

    setBusy(true)
    try {
      const saved = await api<{ event: { id: string } }>(
        event ? `/api/events/${event.id}` : '/api/events',
        event ? 'PATCH' : 'POST',
        payload
      )
      toast.success(event ? 'Event saved' : 'Event created')
      setLeaving(true)
      router.push(`/events/${event?.id ?? saved.event.id}`)
      router.refresh()
    } catch {
      // api() has already toasted the server's message
    } finally {
      setBusy(false)
    }
  }

  const err = (k: string) => errors[k] && <p className="field-error">{errors[k]}</p>

  return (
    <form onSubmit={onSubmit} className="space-y-5" noValidate>
      <div className="card space-y-4 p-5">
        <div className="grid gap-4 sm:grid-cols-[2fr_1fr]">
          <div>
            <label htmlFor="name" className="field-label">Event name</label>
            <input
              id="name"
              className="field-input"
              placeholder="Kumarinfotech Hackathon 2026"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            {err('name')}
            <p className="mt-1 text-xs text-slate-500">Invitees see this, in the email and on the RSVP page.</p>
          </div>
          <div>
            <label htmlFor="type" className="field-label">Type</label>
            <select
              id="type"
              className="field-input"
              value={type}
              onChange={(e) => {
                const next = e.target.value as EventTypeValue
                setType(next)
                if (!schemaTouched) setSchema(starterForm(next))
              }}
            >
              {EVENT_TYPES.map((t) => (
                <option key={t} value={t}>{EVENT_TYPE_LABELS[t]}</option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label htmlFor="description" className="field-label">Description</label>
          <textarea
            id="description"
            rows={4}
            className="field-input"
            placeholder="What it is, who it is for, what to bring."
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
          {err('description')}
          <p className="mt-1 text-xs text-slate-500">
            Plain text, shown on the RSVP page. Line breaks are kept; HTML is not.
          </p>
        </div>
      </div>

      <div className="card space-y-4 p-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="startsAt" className="field-label">Starts</label>
            <input id="startsAt" type="datetime-local" className="field-input" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} />
            {err('startsAt')}
          </div>
          <div>
            <label htmlFor="endsAt" className="field-label">Ends (optional)</label>
            <input id="endsAt" type="datetime-local" className="field-input" value={endsAt} onChange={(e) => setEndsAt(e.target.value)} />
            {err('endsAt')}
          </div>
          <div>
            <label htmlFor="venue" className="field-label">Venue</label>
            <input id="venue" className="field-input" placeholder="Leave blank for an online event" value={venue} onChange={(e) => setVenue(e.target.value)} />
            {err('venue')}
          </div>
          <div>
            <label htmlFor="city" className="field-label">City</label>
            <input id="city" className="field-input" placeholder="Pune" value={city} onChange={(e) => setCity(e.target.value)} />
            {err('city')}
          </div>
        </div>
      </div>

      <div className="card space-y-4 p-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="capacity" className="field-label">Capacity</label>
            <input
              id="capacity"
              type="number"
              min={1}
              className="field-input"
              placeholder="Unlimited"
              value={capacity}
              onChange={(e) => setCapacity(e.target.value)}
            />
            {err('capacity')}
            <p className="mt-1 text-xs text-slate-500">
              Counted in <strong>accepted invitations</strong>, not in participants — one place per invited
              organisation. Once it is full, further acceptances are waitlisted automatically.
            </p>
          </div>
          <div>
            <label htmlFor="deadline" className="field-label">Registration deadline</label>
            <input id="deadline" type="datetime-local" className="field-input" value={deadline} onChange={(e) => setDeadline(e.target.value)} />
            {err('registrationDeadline')}
            <p className="mt-1 text-xs text-slate-500">
              After this, the RSVP page is read-only — no new answers and no changes. Enforced on the server, not
              just hidden.
            </p>
          </div>
        </div>
      </div>

      <div className="card space-y-3 p-5">
        <div>
          <span className="field-label">Banner image</span>
          <p className="-mt-1 text-xs text-slate-500">Shown at the top of the RSVP page. JPEG, PNG or WEBP, up to 5 MB.</p>
        </div>
        {banner ? (
          <div className="relative w-fit">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={banner.url} alt="Event banner" className="h-32 rounded-lg border border-slate-200 object-cover" />
            <button
              type="button"
              onClick={() => setBanner(null)}
              aria-label="Remove banner"
              className="absolute -top-2 -right-2 rounded-full border border-slate-200 bg-white p-1 text-slate-500 shadow-sm hover:text-red-600"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : (
          <div className="flex h-32 w-56 items-center justify-center rounded-lg border border-dashed border-slate-300 text-slate-300">
            <ImageIcon className="h-8 w-8" />
          </div>
        )}
        <label className="btn-secondary w-fit cursor-pointer">
          {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
          {banner ? 'Replace image' : 'Upload an image'}
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="hidden"
            disabled={uploading}
            onChange={(e) => {
              const f = e.target.files?.[0]
              e.target.value = ''
              if (f) void onUploadBanner(f)
            }}
          />
        </label>
      </div>

      <div className="card space-y-3 p-5">
        <div>
          <span className="field-label">Response form</span>
          <p className="-mt-1 text-xs text-slate-500">
            What an invitee fills in after choosing Accept. Declining never asks for anything.
          </p>
        </div>
        <FormBuilder
          value={schema}
          onChange={(next) => {
            setSchema(next)
            setSchemaTouched(true)
          }}
        />
        {err('formSchema') ?? err('formSchema.fields')}
      </div>

      <div className="flex justify-end gap-2">
        <button type="button" onClick={() => router.back()} className="btn-secondary">Cancel</button>
        <button type="submit" disabled={busy} className="btn-primary">
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}
          {event ? 'Save event' : 'Create event'}
        </button>
      </div>
    </form>
  )
}
