'use client'

// The response-form builder.
//
// Deliberately plain: add a field, pick a type, move it, delete it. The thing
// that matters is the SCHEMA it produces, because that one object is what the
// public page renders from and what the server validates against — a drag
// handle would add a dependency and change nothing about either.
//
// Two keys are reserved. `teamName` and `participantCount` behave like any
// other field here, but their answers are also written to their own columns on
// RsvpResponse, which is what the dashboard's "Team" column, the capacity line
// and the XLSX export read.

import { useId, useState } from 'react'
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react'
import {
  FIELD_TYPES,
  FIELD_TYPE_LABELS,
  MAX_FIELDS,
  RESERVED_KEYS,
  type RsvpField,
  type RsvpFieldType,
  type RsvpFormSchema,
} from '@/lib/events/form-schema'

interface Props {
  value: RsvpFormSchema
  onChange: (next: RsvpFormSchema) => void
  /** Per-field messages the server rejected the schema with, keyed by field index. */
  errors?: Record<number, string>
}

function blankField(type: RsvpFieldType, key: string, label: string): RsvpField {
  return { key, label, type, required: false, help: '', options: type === 'select' ? ['Option 1'] : [], min: null, max: null }
}

/** A key derived from the label, uniquified — so nobody has to think about keys. */
function keyFor(label: string, taken: Set<string>): string {
  const words = label
    .normalize('NFKD')
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  let base =
    words
      .map((w, i) => (i === 0 ? w.toLowerCase() : w[0].toUpperCase() + w.slice(1).toLowerCase()))
      .join('')
      .slice(0, 36) || 'field'
  if (!/^[a-z]/.test(base)) base = `f${base}`
  let candidate = base
  for (let n = 2; taken.has(candidate); n++) candidate = `${base}${n}`
  return candidate
}

const PRESETS: { label: string; build: (taken: Set<string>) => RsvpField }[] = [
  {
    label: 'Team name',
    build: () => ({ ...blankField('text', RESERVED_KEYS.teamName, 'Team name'), required: true }),
  },
  {
    label: 'Participants',
    build: () => ({
      ...blankField('number', RESERVED_KEYS.participantCount, 'Number of participants'),
      required: true,
      min: 1,
      max: 500,
    }),
  },
  { label: 'Short text', build: (t) => blankField('text', keyFor('Question', t), 'Question') },
  { label: 'Long text', build: (t) => blankField('textarea', keyFor('Notes', t), 'Notes') },
  { label: 'Number', build: (t) => blankField('number', keyFor('How many', t), 'How many?') },
  { label: 'Choose one', build: (t) => blankField('select', keyFor('Choice', t), 'Pick one') },
  { label: 'File upload', build: (t) => blankField('file', keyFor('Attachment', t), 'Attachment') },
]

export function FormBuilder({ value, onChange, errors = {} }: Props) {
  const uid = useId()
  const [open, setOpen] = useState<number | null>(null)
  const fields = value.fields
  const taken = new Set(fields.map((f) => f.key))
  const hasFile = fields.some((f) => f.type === 'file')

  const set = (next: RsvpField[]) => onChange({ ...value, fields: next })
  const patch = (i: number, p: Partial<RsvpField>) => set(fields.map((f, n) => (n === i ? { ...f, ...p } : f)))

  function add(preset: (typeof PRESETS)[number]) {
    if (fields.length >= MAX_FIELDS) return
    const field = preset.build(taken)
    if (taken.has(field.key)) return // a reserved preset already on the form
    set([...fields, field])
    setOpen(fields.length)
  }

  function move(i: number, by: number) {
    const to = i + by
    if (to < 0 || to >= fields.length) return
    const next = [...fields]
    ;[next[i], next[to]] = [next[to], next[i]]
    set(next)
    setOpen(to)
  }

  return (
    <div className="space-y-3">
      {fields.length === 0 && (
        <p className="rounded-lg border border-dashed border-slate-300 px-4 py-6 text-center text-sm text-slate-500">
          No questions yet. An invitee will still be able to accept or decline — add fields only if you need the
          answers.
        </p>
      )}

      <ul className="space-y-2">
        {fields.map((f, i) => {
          const reserved = f.key === RESERVED_KEYS.teamName || f.key === RESERVED_KEYS.participantCount
          const expanded = open === i
          return (
            <li key={`${f.key}-${i}`} className="rounded-lg border border-slate-200">
              <div className="flex items-center gap-2 px-3 py-2">
                <button
                  type="button"
                  onClick={() => setOpen(expanded ? null : i)}
                  className="min-w-0 flex-1 text-left"
                  aria-expanded={expanded}
                >
                  <span className="truncate text-sm font-medium text-slate-800">{f.label || '(no label)'}</span>
                  <span className="ml-2 text-xs text-slate-500">
                    {FIELD_TYPE_LABELS[f.type]}
                    {f.required && ' · required'}
                    {reserved && ' · reserved key'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => move(i, -1)}
                  disabled={i === 0}
                  aria-label={`Move ${f.label} up`}
                  className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-30"
                >
                  <ArrowUp className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => move(i, 1)}
                  disabled={i === fields.length - 1}
                  aria-label={`Move ${f.label} down`}
                  className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-30"
                >
                  <ArrowDown className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    set(fields.filter((_, n) => n !== i))
                    setOpen(null)
                  }}
                  aria-label={`Remove ${f.label}`}
                  className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-red-600"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>

              {expanded && (
                <div className="space-y-3 border-t border-slate-100 bg-slate-50/60 px-3 py-3">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label htmlFor={`${uid}-label-${i}`} className="field-label">Label</label>
                      <input
                        id={`${uid}-label-${i}`}
                        className="field-input"
                        value={f.label}
                        onChange={(e) => patch(i, { label: e.target.value })}
                      />
                    </div>
                    <div>
                      <label htmlFor={`${uid}-type-${i}`} className="field-label">Type</label>
                      <select
                        id={`${uid}-type-${i}`}
                        className="field-input"
                        value={f.type}
                        disabled={reserved}
                        onChange={(e) => {
                          const type = e.target.value as RsvpFieldType
                          patch(i, {
                            type,
                            options: type === 'select' ? (f.options.length ? f.options : ['Option 1']) : [],
                          })
                        }}
                      >
                        {FIELD_TYPES.map((t) => (
                          <option key={t} value={t} disabled={t === 'file' && hasFile && f.type !== 'file'}>
                            {FIELD_TYPE_LABELS[t]}
                          </option>
                        ))}
                      </select>
                      {reserved && (
                        <p className="mt-1 text-xs text-slate-500">
                          A reserved field&rsquo;s type is fixed — the dashboard reads it as a column.
                        </p>
                      )}
                    </div>
                  </div>

                  <div>
                    <label htmlFor={`${uid}-help-${i}`} className="field-label">Hint (optional)</label>
                    <input
                      id={`${uid}-help-${i}`}
                      className="field-input"
                      placeholder="Shown in small text under the field"
                      value={f.help}
                      onChange={(e) => patch(i, { help: e.target.value })}
                    />
                  </div>

                  {f.type === 'select' && (
                    <div>
                      <label htmlFor={`${uid}-options-${i}`} className="field-label">Options, one per line</label>
                      <textarea
                        id={`${uid}-options-${i}`}
                        rows={4}
                        className="field-input"
                        value={f.options.join('\n')}
                        onChange={(e) =>
                          patch(i, { options: e.target.value.split('\n').map((s) => s.trim()).filter(Boolean) })
                        }
                      />
                    </div>
                  )}

                  {f.type === 'number' && (
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label htmlFor={`${uid}-min-${i}`} className="field-label">Minimum</label>
                        <input
                          id={`${uid}-min-${i}`}
                          type="number"
                          className="field-input"
                          value={f.min ?? ''}
                          onChange={(e) => patch(i, { min: e.target.value === '' ? null : Number(e.target.value) })}
                        />
                      </div>
                      <div>
                        <label htmlFor={`${uid}-max-${i}`} className="field-label">Maximum</label>
                        <input
                          id={`${uid}-max-${i}`}
                          type="number"
                          className="field-input"
                          value={f.max ?? ''}
                          onChange={(e) => patch(i, { max: e.target.value === '' ? null : Number(e.target.value) })}
                        />
                      </div>
                    </div>
                  )}

                  <label className="flex w-fit cursor-pointer items-center gap-2 text-sm text-slate-700">
                    <input
                      type="checkbox"
                      className="rounded border-slate-300"
                      checked={f.required}
                      onChange={(e) => patch(i, { required: e.target.checked })}
                    />
                    Required
                  </label>

                  <p className="text-xs text-slate-500">
                    Stored as <code className="rounded bg-slate-200 px-1">{f.key}</code> — the column header in the
                    XLSX export.
                  </p>
                </div>
              )}

              {errors[i] && <p className="px-3 pb-2 text-xs text-red-600">{errors[i]}</p>}
            </li>
          )
        })}
      </ul>

      <div className="flex flex-wrap gap-2">
        {PRESETS.map((p) => {
          const already =
            (p.label === 'Team name' && taken.has(RESERVED_KEYS.teamName)) ||
            (p.label === 'Participants' && taken.has(RESERVED_KEYS.participantCount)) ||
            (p.label === 'File upload' && hasFile)
          return (
            <button
              key={p.label}
              type="button"
              onClick={() => add(p)}
              disabled={already || fields.length >= MAX_FIELDS}
              className="btn-secondary px-3 py-1.5 text-xs"
            >
              <Plus className="h-3.5 w-3.5" />
              {p.label}
            </button>
          )
        })}
      </div>
      <p className="text-xs text-slate-500">
        Up to {MAX_FIELDS} fields, one file upload. Everything here is re-checked on the server when an invitee
        submits — a field removed later keeps the answers already collected.
      </p>
    </div>
  )
}
