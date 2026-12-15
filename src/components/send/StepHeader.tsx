import { Check } from 'lucide-react'
import { cn } from '@/lib/utils'

const STEPS = ['Who', 'What', 'Review & send'] as const

/**
 * "1 Who · 2 What · 3 Review & send". The same three words on every screen of the
 * flow, so somebody who has never used the app always knows where they are and
 * how much is left.
 */
export function StepHeader({ current }: { current: 1 | 2 | 3 }) {
  return (
    <ol className="flex items-center gap-2 text-sm" aria-label="Progress">
      {STEPS.map((label, i) => {
        const n = i + 1
        const done = n < current
        const here = n === current
        return (
          <li key={label} className="flex items-center gap-2" aria-current={here ? 'step' : undefined}>
            <span
              className={cn(
                'flex h-6 w-6 items-center justify-center rounded-full text-xs font-semibold',
                done && 'bg-indigo-600 text-white',
                here && 'bg-indigo-600 text-white ring-4 ring-indigo-100',
                !done && !here && 'bg-slate-200 text-slate-500'
              )}
            >
              {done ? <Check className="h-3.5 w-3.5" /> : n}
            </span>
            <span className={cn('hidden sm:inline', here ? 'font-semibold text-slate-900' : 'text-slate-500')}>{label}</span>
            {n < STEPS.length && <span className="mx-1 h-px w-6 bg-slate-300 sm:w-10" aria-hidden />}
          </li>
        )
      })}
    </ol>
  )
}
