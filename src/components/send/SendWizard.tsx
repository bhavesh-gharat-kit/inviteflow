'use client'

import { useEffect, useState, useSyncExternalStore } from 'react'
import { useRouter } from 'next/navigation'
import toast from 'react-hot-toast'
import { ArrowLeft, ArrowRight, Loader2 } from 'lucide-react'
import { api } from '@/lib/client-api'
import { DESIGNS, contentProblems, getDesign, type DesignContent } from '@/lib/send/designs'
import { StepHeader } from '@/components/send/StepHeader'
import { WhoStep, type ListOption } from '@/components/send/WhoStep'
import { WhatStep } from '@/components/send/WhatStep'

const STORAGE_KEY = 'inviteflow.send-wizard.v1'

interface Saved {
  step: 1 | 2
  listIds: string[]
  subject: string
  designId: string
  content: DesignContent
  campaignId: string | null
}

function starterState(designId: string): { subject: string; content: DesignContent } {
  const { subject, ...content } = getDesign(designId).starter
  return { subject, content }
}

/**
 * The "Send a message" wizard: Who → What → Review & send.
 *
 * Steps 1 and 2 live here; step 3 is its own page because it is rendered from the
 * saved draft on the server (the real audience, the real rendered email, the real
 * blockers). Answers are kept in sessionStorage, so pressing "Back" on the review
 * page returns to what was typed rather than to a blank form.
 */
/** Read what was typed before, if anything — dropping lists that no longer exist. */
function loadSaved(known: Set<string>): Saved | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const s = JSON.parse(raw) as Saved
    return { ...s, listIds: s.listIds.filter((id) => known.has(id)) }
  } catch {
    // A corrupt entry is not worth surfacing; start fresh.
    return null
  }
}

/**
 * sessionStorage only exists in the browser, so the wizard mounts after
 * hydration and reads it once, in its initial state — no effect that sets state.
 */
export function SendWizard(props: { initialLists: ListOption[]; canUpload: boolean }) {
  const hydrated = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false
  )
  if (!hydrated) return <div className="mx-auto h-64 max-w-5xl animate-pulse rounded-xl bg-slate-100" aria-hidden />
  return <Wizard {...props} />
}

function Wizard({ initialLists, canUpload }: { initialLists: ListOption[]; canUpload: boolean }) {
  const router = useRouter()
  const first = DESIGNS[0].id
  const [saved] = useState(() => loadSaved(new Set(initialLists.map((l) => l.id))))
  const [step, setStep] = useState<1 | 2>(saved?.step ?? 1)
  const [lists, setLists] = useState(initialLists)
  const [listIds, setListIds] = useState<string[]>(saved?.listIds ?? [])
  const [designId, setDesignId] = useState<string>(saved?.designId ?? first)
  const [subject, setSubject] = useState(saved?.subject ?? starterState(first).subject)
  const [content, setContent] = useState<DesignContent>(saved?.content ?? starterState(first).content)
  const [campaignId, setCampaignId] = useState<string | null>(saved?.campaignId ?? null)
  const [saving, setSaving] = useState(false)

  // Keep the answers across the review page and back.
  useEffect(() => {
    const snapshot: Saved = { step, listIds, subject, designId, content, campaignId }
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot))
  }, [step, listIds, subject, designId, content, campaignId])

  /** Switching design loads that design's starter text — but only if nothing was edited yet. */
  function changeDesign(next: string) {
    const old = starterState(designId)
    const untouched = subject === old.subject && JSON.stringify(content) === JSON.stringify(old.content)
    setDesignId(next)
    if (untouched) {
      const fresh = starterState(next)
      setSubject(fresh.subject)
      setContent(fresh.content)
    }
  }

  async function goReview() {
    const problems = contentProblems(subject, designId, content)
    if (problems.length > 0) {
      toast.error(problems[0])
      return
    }
    setSaving(true)
    try {
      const res = await api<{ campaignId: string }>('/api/send/draft', 'POST', { campaignId, listIds, subject, designId, content }, { quiet: true })
      setCampaignId(res.campaignId)
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ step: 2, listIds, subject, designId, content, campaignId: res.campaignId } satisfies Saved))
      router.push(`/send/${res.campaignId}/review`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save your message')
      setSaving(false)
    }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold text-slate-900">Send a message</h1>
        <StepHeader current={step} />
      </div>

      <div className="card p-5 sm:p-6">
        {step === 1 ? (
          <WhoStep lists={lists} onListsChange={setLists} selected={listIds} onSelectedChange={setListIds} canUpload={canUpload} />
        ) : (
          <WhatStep designId={designId} onDesignChange={changeDesign} subject={subject} onSubjectChange={setSubject} content={content} onContentChange={setContent} />
        )}
      </div>

      <div className="flex items-center justify-between">
        {step === 2 ? (
          <button type="button" className="btn-secondary" onClick={() => setStep(1)}>
            <ArrowLeft className="h-4 w-4" />
            Back
          </button>
        ) : (
          <span />
        )}
        {step === 1 ? (
          <button type="button" className="btn-primary" disabled={listIds.length === 0} onClick={() => setStep(2)}>
            Next: write your message
            <ArrowRight className="h-4 w-4" />
          </button>
        ) : (
          <button type="button" className="btn-primary" disabled={saving} onClick={goReview}>
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            Next: review
            <ArrowRight className="h-4 w-4" />
          </button>
        )}
      </div>
    </div>
  )
}
