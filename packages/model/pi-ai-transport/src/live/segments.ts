import type { LiveFact } from '@omne-harness/model-contract/provider'

/** Upstream time between two deltas of one side past which the second starts a new segment. */
export const SEGMENT_GAP_MS = 1500
/** Wall time a side may stay quiet before its open segment is given out. */
export const SEGMENT_QUIET_MS = 1500
/** A segment this long is given out at once. */
export const SEGMENT_MAX_CHARS = 600

/** Calls `fire` once after `ms` of wall time unless the returned cancel is called first. */
export type LiveTimer = (ms: number, fire: () => void) => () => void

export const unrefTimer: LiveTimer = (ms, fire) => {
  const timer = setTimeout(fire, ms)
  timer.unref()
  return () => clearTimeout(timer)
}

type Who = 'caller' | 'model'
type Open = { startMs: number; endMs: number; text: string; cancel: () => void }

const SENTENCE_END = /[.?!。？！…]$/u
// Facts that keep no order with what was said: they pass without giving out an open segment.
const UNORDERED = new Set<LiveFact['kind']>(['command', 'account', 'media'])

/** Joins the transcript deltas of each side into segments, given out in the order they began: a whole one waits for an open earlier one. */
export function transcriptSegments(
  input: Readonly<{ emit: (fact: LiveFact) => void; timer: LiveTimer }>,
) {
  const open = new Map<Who, Open>()
  const held: Extract<LiveFact, { kind: 'event' }>[] = []
  const startOf = (fact: (typeof held)[number]) =>
    fact.event.t === 'transcript' ? fact.event.startMs : 0
  const release = () => {
    held.sort((a, b) => startOf(a) - startOf(b))
    for (let first = held[0]; first !== undefined; first = held[0]) {
      const begins = startOf(first)
      if ([...open.values()].some(segment => segment.startMs < begins)) return
      held.shift()
      input.emit(first)
    }
  }
  const giveOut = (who: Who) => {
    const segment = open.get(who)
    if (segment === undefined) return
    open.delete(who)
    segment.cancel()
    const text = segment.text.trim()
    const { startMs, endMs } = segment
    if (text !== '')
      held.push({ kind: 'event', event: { t: 'transcript', who, startMs, endMs, text } })
    release()
  }
  const giveOutAll = () => {
    const earliest = [...open].sort(([, a], [, b]) => a.startMs - b.startMs)
    for (const [who] of earliest) giveOut(who)
  }
  const said = (who: Who, startMs: number, endMs: number, text: string) => {
    const before = open.get(who)
    if (before !== undefined && startMs - before.endMs > SEGMENT_GAP_MS) giveOut(who)
    const segment = open.get(who) ?? { startMs, endMs, text: '', cancel: () => {} }
    segment.cancel()
    segment.endMs = endMs
    segment.text += text
    open.set(who, segment)
    if (SENTENCE_END.test(segment.text.trimEnd()) || [...segment.text].length >= SEGMENT_MAX_CHARS)
      giveOut(who)
    else segment.cancel = input.timer(SEGMENT_QUIET_MS, () => giveOut(who))
  }
  return {
    take(fact: LiveFact) {
      if (fact.kind === 'event' && fact.event.t === 'transcript') {
        const { who, startMs, endMs, text } = fact.event
        return said(who, startMs, endMs, text)
      }
      if (!UNORDERED.has(fact.kind)) giveOutAll()
      input.emit(fact)
    },
    end: giveOutAll,
  }
}
