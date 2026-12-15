'use client'

import { useMemo, useRef, useState } from 'react'
import { ImagePlus } from 'lucide-react'
import { DESIGNS, FRIENDLY_TOKENS, fillPreview, getDesign, renderDesign, type DesignContent } from '@/lib/send/designs'
import { cn } from '@/lib/utils'

interface Props {
  designId: string
  onDesignChange: (id: string) => void
  subject: string
  onSubjectChange: (v: string) => void
  content: DesignContent
  onContentChange: (c: DesignContent) => void
}

/**
 * Step 2 — "What do you want to say?"
 *
 * Pick a look, fill in plain boxes, and watch the email appear beside them. There
 * is no HTML, no code and no "merge tag": to put somebody's name in, press the
 * "Their name" button and it drops [name] into the text.
 */
export function WhatStep({ designId, onDesignChange, subject, onSubjectChange, content, onContentChange }: Props) {
  const design = getDesign(designId)
  const bodyRef = useRef<HTMLTextAreaElement>(null)
  const [showImage, setShowImage] = useState(content.imageUrl !== '')

  const set = <K extends keyof DesignContent>(key: K, value: DesignContent[K]) => onContentChange({ ...content, [key]: value })
  const preview = useMemo(() => fillPreview(renderDesign(designId, content).html), [designId, content])

  /** Insert a [token] at the cursor in the message box. */
  function insert(token: string) {
    const el = bodyRef.current
    const start = el?.selectionStart ?? content.body.length
    const end = el?.selectionEnd ?? content.body.length
    set('body', content.body.slice(0, start) + token + content.body.slice(end))
    requestAnimationFrame(() => {
      el?.focus()
      el?.setSelectionRange(start + token.length, start + token.length)
    })
  }

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-lg font-semibold text-slate-900">What do you want to say?</h2>
        <p className="mt-1 text-sm text-slate-600">Pick a look, then fill in the boxes. The email on the right updates as you type.</p>
      </div>

      <div className="grid gap-3 sm:grid-cols-3" role="radiogroup" aria-label="Design">
        {DESIGNS.map((d) => (
          <label
            key={d.id}
            className={cn(
              'cursor-pointer rounded-xl border p-3 text-sm transition-colors',
              d.id === designId ? 'border-indigo-500 bg-indigo-50/60' : 'border-slate-200 bg-white hover:border-slate-300'
            )}
          >
            <input type="radio" name="design" className="sr-only" checked={d.id === designId} onChange={() => onDesignChange(d.id)} />
            <span className="block font-semibold text-slate-900">{d.label}</span>
            <span className="mt-0.5 block text-xs text-slate-600">{d.blurb}</span>
          </label>
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-4">
          <div>
            <label htmlFor="w-subject" className="field-label">Subject</label>
            <input id="w-subject" className="field-input" value={subject} maxLength={300} onChange={(e) => onSubjectChange(e.target.value)} />
            <p className="mt-1 text-xs text-slate-500">What people see in their inbox before opening. Short and specific works best.</p>
          </div>

          {design.hasHeadline && (
            <div>
              <label htmlFor="w-headline" className="field-label">Big heading</label>
              <input id="w-headline" className="field-input" value={content.headline} maxLength={200} onChange={(e) => set('headline', e.target.value)} />
            </div>
          )}

          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" className="rounded border-slate-300" checked={content.greet} onChange={(e) => set('greet', e.target.checked)} />
            Start with “Hi” and the person&rsquo;s name
          </label>

          <div>
            <label htmlFor="w-body" className="field-label">Your message</label>
            <textarea ref={bodyRef} id="w-body" rows={8} className="field-input" value={content.body} onChange={(e) => set('body', e.target.value)} />
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
              <span>Put in:</span>
              {FRIENDLY_TOKENS.map((t) => (
                <button key={t.token} type="button" onClick={() => insert(t.token)} className="rounded-full border border-slate-300 bg-white px-2.5 py-1 text-slate-700 hover:border-indigo-400 hover:text-indigo-700">
                  {t.label}
                </button>
              ))}
            </div>
            <p className="mt-1 text-xs text-slate-500">Leave a blank line to start a new paragraph. If we do not know someone&rsquo;s name, they are simply greeted as “there”.</p>
          </div>

          {design.id !== 'letter' && (
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="w-btn" className="field-label">Button words <span className="font-normal text-slate-500">(optional)</span></label>
                <input id="w-btn" className="field-input" value={content.buttonText} maxLength={60} onChange={(e) => set('buttonText', e.target.value)} placeholder="Register now" />
              </div>
              <div>
                <label htmlFor="w-link" className="field-label">Where the button goes</label>
                <input id="w-link" className="field-input" value={content.buttonUrl} onChange={(e) => set('buttonUrl', e.target.value)} placeholder="https://…" inputMode="url" />
              </div>
            </div>
          )}

          {design.hasImage && (
            showImage ? (
              <div>
                <label htmlFor="w-img" className="field-label">Picture address <span className="font-normal text-slate-500">(optional)</span></label>
                <input id="w-img" className="field-input" value={content.imageUrl} onChange={(e) => set('imageUrl', e.target.value)} placeholder="https://…/banner.jpg" inputMode="url" />
                <p className="mt-1 text-xs text-slate-500">The web address of a picture that is already online. It must start with https://.</p>
              </div>
            ) : (
              <button type="button" className="inline-flex items-center gap-1.5 text-sm text-indigo-700 hover:underline" onClick={() => setShowImage(true)}>
                <ImagePlus className="h-4 w-4" />
                Add a picture at the top
              </button>
            )
          )}

          <div>
            <label htmlFor="w-sign" className="field-label">Sign off</label>
            <textarea id="w-sign" rows={2} className="field-input" value={content.signOff} onChange={(e) => set('signOff', e.target.value)} />
          </div>
        </div>

        <div className="lg:sticky lg:top-20 lg:self-start">
          <p className="mb-2 text-xs font-medium tracking-wide text-slate-500 uppercase">How it will look</p>
          <p className="mb-2 rounded-lg bg-slate-100 px-3 py-2 text-sm text-slate-800"><span className="text-slate-500">Subject: </span>{subject || '—'}</p>
          <iframe title="Email preview" sandbox="" srcDoc={preview} className="h-[28rem] w-full rounded-xl border border-slate-200 bg-white" />
          <p className="mt-2 text-xs text-slate-500">A real unsubscribe link is added at the bottom of every email automatically.</p>
        </div>
      </div>
    </div>
  )
}
