import { SPEAKING_HOLD_MS, SPEAKING_LEVEL, type Levels } from './level.ts'

export type Side = 'person' | 'agent'

/** One span of speech, on this page's monotonic clock; `to` is null while it is still going. */
export type SpeechSpan = Readonly<{ side: Side; from: number; to: number | null }>

export type Spans = Readonly<{
  spans: readonly SpeechSpan[]
  loudAt: Readonly<Record<Side, number | null>>
}>

export const NO_SPANS: Spans = { spans: [], loudAt: { person: null, agent: null } }

/** How many spans a device keeps: the plugins that read them ask about the last few turns, not the whole call. */
export const SPANS_KEPT = 64

const loud = (level: number | null): boolean => level !== null && level >= SPEAKING_LEVEL

const openOf = (spans: readonly SpeechSpan[], side: Side): SpeechSpan | undefined =>
  spans.find(span => span.side === side && span.to === null)

/** One sample of both sides' levels: a span starts at the first loud sample and, after the hold, ends at the last. */
export function heard(held: Spans, levels: Levels, now: number): Spans {
  const loudAt = {
    person: loud(levels.local) ? now : held.loudAt.person,
    agent: loud(levels.remote) ? now : held.loudAt.agent,
  }
  let spans = held.spans
  for (const side of ['person', 'agent'] as const) {
    const open = openOf(spans, side)
    const last = loudAt[side]
    if (loud(side === 'person' ? levels.local : levels.remote)) {
      if (open === undefined) spans = [{ side, from: now, to: null }, ...spans].slice(0, SPANS_KEPT)
      continue
    }
    if (open === undefined || last === null || now - last <= SPEAKING_HOLD_MS) continue
    spans = spans.map(span => (span === open ? { ...span, to: last } : span))
  }
  return { spans, loudAt }
}
