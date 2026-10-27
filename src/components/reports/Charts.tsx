// components/reports/Charts.tsx — the three charts on the reports screen.
//
// Hand-written inline SVG rather than a charting library, for the same reason
// the template renderer and the link rewriter are hand-written: the job is
// small, well understood, and a dependency here would be 150 kB of JavaScript
// shipped to a browser to draw forty rectangles.
//
// They are also server-rendered. Every one of these is a plain function
// returning SVG — no `'use client'`, no hydration, no layout shift, and the
// numbers are visible with JavaScript switched off.
//
// Design rules, applied deliberately:
//   • One quantity per chart. A combined "sends and open rate" axis invites
//     exactly the misreading it looks like it is avoiding.
//   • Counts as bars, rates as text. A rate drawn as a tall bar off a small
//     sample is the most common way a chart lies.
//   • Every axis is labelled with real units, and every chart states its
//     sample size, because a 100% click rate on three sends is noise.
//   • No gradients, shadows, rounded data or animation. They cost legibility
//     and buy nothing.

import type { DayPoint, SendTimes } from '@/lib/reports/service'

const num = (v: number) => v.toLocaleString('en-IN')

/** Axis ticks a human would choose: 1, 2, 5, 10, 20, 50 … above the maximum. */
function niceCeiling(max: number): number {
  if (max <= 0) return 1
  const magnitude = 10 ** Math.floor(Math.log10(max))
  for (const step of [1, 2, 2.5, 5, 10]) {
    const candidate = step * magnitude
    if (candidate >= max) return candidate
  }
  return 10 * magnitude
}

// ---------------------------------------------------------------------------
// Sends over time
// ---------------------------------------------------------------------------

/**
 * Daily sends as bars, with bounces stacked on top in a darker tone, because
 * "how much went out, and how much of it failed" is one question.
 *
 * Opens and clicks are deliberately NOT on this chart: they arrive over the
 * days following a send, so plotting them against the send date draws a
 * relationship that is not there.
 */
export function SendsOverTime({ points, timezone }: { points: DayPoint[]; timezone: string }) {
  const width = 760
  const height = 190
  const padding = { top: 12, right: 8, bottom: 26, left: 44 }
  const plotWidth = width - padding.left - padding.right
  const plotHeight = height - padding.top - padding.bottom

  const max = niceCeiling(Math.max(...points.map((p) => p.sent), 1))
  const slot = plotWidth / Math.max(points.length, 1)
  // Keep a visible gap between bars until there are so many days that the gap
  // would eat the bar.
  const barWidth = Math.max(1, Math.min(slot - 2, 28))
  const y = (value: number) => padding.top + plotHeight - (value / max) * plotHeight
  const totalSent = points.reduce((sum, p) => sum + p.sent, 0)

  if (totalSent === 0) {
    return <Empty>Nothing was sent in this period.</Empty>
  }

  // A tick every Nth day, so the labels never collide.
  const labelEvery = Math.ceil(points.length / 10)

  return (
    <figure className="m-0">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-auto w-full"
        role="img"
        aria-label={`Daily sends. ${num(totalSent)} messages over ${points.length} days, peaking at ${num(Math.max(...points.map((p) => p.sent)))} in a day.`}
      >
        {/* gridlines first, so the bars sit on top of them */}
        {[0, 0.25, 0.5, 0.75, 1].map((f) => (
          <g key={f}>
            <line x1={padding.left} x2={width - padding.right} y1={y(max * f)} y2={y(max * f)} stroke="#e2e8f0" strokeWidth="1" />
            <text x={padding.left - 6} y={y(max * f) + 3.5} textAnchor="end" className="fill-slate-400 text-[9px]">
              {num(Math.round(max * f))}
            </text>
          </g>
        ))}

        {points.map((p, i) => {
          const x = padding.left + i * slot + (slot - barWidth) / 2
          const sentHeight = padding.top + plotHeight - y(p.sent)
          const bounceHeight = p.sent > 0 ? (p.bounced / max) * plotHeight : 0
          return (
            <g key={p.day}>
              <title>{`${p.day}: ${num(p.sent)} sent${p.bounced > 0 ? `, ${num(p.bounced)} bounced` : ''}${p.unsubscribed > 0 ? `, ${num(p.unsubscribed)} unsubscribed` : ''}`}</title>
              <rect x={x} y={y(p.sent)} width={barWidth} height={Math.max(sentHeight, p.sent > 0 ? 1 : 0)} fill="#6366f1" />
              {p.bounced > 0 && <rect x={x} y={y(p.sent)} width={barWidth} height={Math.max(bounceHeight, 1)} fill="#b91c1c" />}
              {i % labelEvery === 0 && (
                <text x={x + barWidth / 2} y={height - 8} textAnchor="middle" className="fill-slate-500 text-[9px]">
                  {p.day.slice(8)}/{p.day.slice(5, 7)}
                </text>
              )}
            </g>
          )
        })}
        <line x1={padding.left} x2={width - padding.right} y1={y(0)} y2={y(0)} stroke="#94a3b8" strokeWidth="1" />
      </svg>
      <figcaption className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
        <Key colour="#6366f1">sent</Key>
        <Key colour="#b91c1c">of which bounced</Key>
        <span>
          {num(totalSent)} over {points.length} day{points.length === 1 ? '' : 's'}, by calendar day in {timezone}
        </span>
      </figcaption>
    </figure>
  )
}

// ---------------------------------------------------------------------------
// Best send times
// ---------------------------------------------------------------------------

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

/**
 * Hour of day, with the click rate written on the slots that carry enough
 * sends to support one.
 *
 * The bar is the SEND COUNT, not the rate. That is the whole point: the shape
 * of this chart is mostly a picture of the throttle and the quiet-hours
 * window, and showing it that way makes the sampling problem visible instead of
 * dressing a two-send hour up as the best time to mail.
 */
export function SendTimesChart({ times, timezone }: { times: SendTimes; timezone: string }) {
  const width = 760
  const height = 200
  const padding = { top: 14, right: 8, bottom: 40, left: 44 }
  const plotWidth = width - padding.left - padding.right
  const plotHeight = height - padding.top - padding.bottom

  const totalSent = times.byHour.reduce((s, h) => s + h.sent, 0)
  if (totalSent === 0) return <Empty>Nothing was sent in this period.</Empty>

  const max = niceCeiling(Math.max(...times.byHour.map((h) => h.sent), 1))
  const slot = plotWidth / 24
  const barWidth = slot - 4
  const y = (value: number) => padding.top + plotHeight - (value / max) * plotHeight

  const rate = (slotData: { sent: number; clicked: number }) =>
    slotData.sent >= times.minimumSample ? `${((slotData.clicked / slotData.sent) * 100).toFixed(0)}%` : null

  const best = [...times.byHour]
    .filter((h) => h.sent >= times.minimumSample)
    .sort((a, b) => b.clicked / b.sent - a.clicked / a.sent)[0]

  return (
    <figure className="m-0">
      <svg viewBox={`0 0 ${width} ${height}`} className="h-auto w-full" role="img" aria-label={`Messages sent by hour of day in ${timezone}, with click rates where the sample supports one.`}>
        {[0, 0.5, 1].map((f) => (
          <g key={f}>
            <line x1={padding.left} x2={width - padding.right} y1={y(max * f)} y2={y(max * f)} stroke="#e2e8f0" strokeWidth="1" />
            <text x={padding.left - 6} y={y(max * f) + 3.5} textAnchor="end" className="fill-slate-400 text-[9px]">
              {num(Math.round(max * f))}
            </text>
          </g>
        ))}
        {times.byHour.map((h) => {
          const x = padding.left + h.hour * slot + 2
          const enough = h.sent >= times.minimumSample
          return (
            <g key={h.hour}>
              <title>{`${String(h.hour).padStart(2, '0')}:00 — ${num(h.sent)} sent, ${num(h.clicked)} clicked${enough ? ` (${rate(h)})` : ' (too few to rate)'}`}</title>
              <rect
                x={x}
                y={y(h.sent)}
                width={barWidth}
                height={Math.max(padding.top + plotHeight - y(h.sent), h.sent > 0 ? 1 : 0)}
                // A slot too small to rate is drawn pale, so the eye does not
                // read it as a result.
                fill={enough ? '#6366f1' : '#c7d2fe'}
              />
              {enough && (
                <text x={x + barWidth / 2} y={y(h.sent) - 4} textAnchor="middle" className="fill-slate-600 text-[9px] font-medium">
                  {rate(h)}
                </text>
              )}
              <text x={x + barWidth / 2} y={height - 24} textAnchor="middle" className="fill-slate-500 text-[9px]">
                {h.hour % 2 === 0 ? String(h.hour).padStart(2, '0') : ''}
              </text>
            </g>
          )
        })}
        <line x1={padding.left} x2={width - padding.right} y1={y(0)} y2={y(0)} stroke="#94a3b8" strokeWidth="1" />
        <text x={padding.left + plotWidth / 2} y={height - 6} textAnchor="middle" className="fill-slate-500 text-[10px]">
          hour of day ({timezone})
        </text>
      </svg>
      <figcaption className="mt-2 space-y-1 text-xs text-slate-500">
        <p>
          Bars are <strong className="font-medium text-slate-700">messages sent</strong>; the number above a bar is its
          click rate. Hours with fewer than {times.minimumSample} sends are pale and unrated.
        </p>
        <p>
          {best
            ? `Of the hours with a usable sample, ${String(best.hour).padStart(2, '0')}:00 has the highest click rate (${((best.clicked / best.sent) * 100).toFixed(1)}% of ${num(best.sent)}).`
            : 'No hour has enough sends yet for a click rate to mean anything.'}{' '}
          This is a record of when <em>we</em> sent, not an experiment: the throttle and the quiet-hours window shape it
          far more than recipient behaviour does.
        </p>
      </figcaption>
    </figure>
  )
}

/** Weekday totals as a plain row of bars — the same rules, less of them. */
export function WeekdayChart({ times }: { times: SendTimes }) {
  const total = times.byWeekday.reduce((s, d) => s + d.sent, 0)
  if (total === 0) return <Empty>Nothing was sent in this period.</Empty>
  const max = Math.max(...times.byWeekday.map((d) => d.sent), 1)

  return (
    <div className="space-y-1.5">
      {times.byWeekday.map((d) => {
        const enough = d.sent >= times.minimumSample
        return (
          <div key={d.weekday} className="flex items-center gap-2 text-xs">
            <span className="w-8 shrink-0 text-slate-500">{WEEKDAYS[d.weekday]}</span>
            <div className="h-4 flex-1 bg-slate-100">
              <div className={`h-4 ${enough ? 'bg-indigo-500' : 'bg-indigo-200'}`} style={{ width: `${(d.sent / max) * 100}%` }} />
            </div>
            <span className="w-14 shrink-0 text-right tabular-nums text-slate-600">{num(d.sent)}</span>
            <span className="w-12 shrink-0 text-right tabular-nums text-slate-500">
              {enough ? `${((d.clicked / d.sent) * 100).toFixed(0)}%` : '—'}
            </span>
          </div>
        )
      })}
      <p className="pt-1 text-xs text-slate-500">
        Count, then click rate. A dash means fewer than {times.minimumSample} sends — not a zero.
      </p>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Shared bits
// ---------------------------------------------------------------------------

function Key({ colour, children }: { colour: string; children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span aria-hidden className="inline-block h-2.5 w-2.5" style={{ backgroundColor: colour }} />
      {children}
    </span>
  )
}

function Empty({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex h-24 items-center justify-center rounded-lg border border-dashed border-slate-200 text-sm text-slate-500">
      {children}
    </p>
  )
}

/**
 * A horizontal proportion bar for a single campaign or event row.
 *
 * Takes already-computed segments so the caller decides what the whole is —
 * "of sent" and "of invited" are different denominators and the component
 * should not guess.
 */
export function ProportionBar({
  segments,
  total,
  label,
}: {
  segments: { value: number; colour: string; name: string }[]
  total: number
  label: string
}) {
  if (total <= 0) return <span className="text-xs text-slate-400">—</span>
  return (
    <div className="flex h-3 w-full overflow-hidden rounded-sm bg-slate-100" role="img" aria-label={label}>
      {segments.map((s) =>
        s.value > 0 ? (
          <div key={s.name} style={{ width: `${(s.value / total) * 100}%`, backgroundColor: s.colour }} title={`${s.name}: ${num(s.value)}`} />
        ) : null
      )}
    </div>
  )
}
