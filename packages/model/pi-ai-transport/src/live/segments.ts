import type { LiveAsk } from '@omne-harness/model-contract'
import type { LiveFact } from '@omne-harness/model-contract/provider'
import type { LiveDecided, WireFact } from './wire.ts'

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
type Answers = LiveDecided['answers']
type Span = Readonly<{ startMs: number; endMs: number }>
type Open = {
  startMs: number
  endMs: number
  text: string
  cancel: () => void
  /** The deltas it holds, the last one last, and the answers already come for any of them. */
  deltas: string[]
  early: Map<string, Answers>
}
type Held = Extract<LiveFact, { kind: 'event' }>

const SENTENCE_END = /[.?!。？！…]$/u
// Facts that keep no order with what was said: they pass without giving out an open segment.
const UNORDERED = new Set<LiveFact['kind']>(['command', 'account', 'media'])

/** Joins the transcript deltas of each side into segments, given out in the order they began: a whole one waits for an open earlier one. After a segment comes the answer to each question of its side that the decision on its last delta puts at or over the line. */
export function transcriptSegments(
  input: Readonly<{
    emit: (fact: LiveFact) => void
    timer: LiveTimer
    asks?: readonly LiveAsk[]
  }>,
) {
  const lines = new Map((input.asks ?? []).map(ask => [`${ask.about}/${ask.name}`, ask.from]))
  const open = new Map<Who, Open>()
  // The segments given out whose last delta is not answered yet, by that delta.
  const waiting = new Map<string, Span & Readonly<{ who: Who }>>()
  let ended = false
  const held: Held[] = []
  const startOf = (fact: Held) =>
    fact.event.t === 'transcript' || fact.event.t === 'answer' ? fact.event.startMs : 0
  const release = () => {
    held.sort((a, b) => startOf(a) - startOf(b))
    for (let first = held[0]; first !== undefined; first = held[0]) {
      const begins = startOf(first)
      if ([...open.values()].some(segment => segment.startMs < begins)) return
      held.shift()
      input.emit(first)
    }
  }
  const answer = (who: Who, span: Span, answers: Answers) => {
    for (const { name, probability } of answers) {
      const from = lines.get(`${who}/${name}`)
      if (from === undefined || probability < from) continue
      held.push({ kind: 'event', event: { t: 'answer', name, who, probability, ...span } })
    }
  }
  const giveOut = (who: Who) => {
    const segment = open.get(who)
    if (segment === undefined) return
    open.delete(who)
    segment.cancel()
    const text = segment.text.trim()
    const { startMs, endMs } = segment
    if (text !== '') {
      held.push({ kind: 'event', event: { t: 'transcript', who, startMs, endMs, text } })
      const last = segment.deltas.at(-1)
      const answers = last === undefined ? undefined : segment.early.get(last)
      if (answers !== undefined) answer(who, { startMs, endMs }, answers)
      else if (last !== undefined && !ended) waiting.set(last, { who, startMs, endMs })
    }
    release()
  }
  const giveOutAll = () => {
    const earliest = [...open].sort(([, a], [, b]) => a.startMs - b.startMs)
    for (const [who] of earliest) giveOut(who)
  }
  const said = (who: Who, startMs: number, endMs: number, text: string, id: string | null) => {
    const before = open.get(who)
    if (before !== undefined && startMs - before.endMs > SEGMENT_GAP_MS) giveOut(who)
    const fresh: Open = { startMs, endMs, text: '', cancel: () => {}, deltas: [], early: new Map() }
    const segment = open.get(who) ?? fresh
    segment.cancel()
    segment.endMs = endMs
    segment.text += text
    if (id !== null) segment.deltas.push(id)
    open.set(who, segment)
    if (SENTENCE_END.test(segment.text.trimEnd()) || [...segment.text].length >= SEGMENT_MAX_CHARS)
      giveOut(who)
    else segment.cancel = input.timer(SEGMENT_QUIET_MS, () => giveOut(who))
  }
  // A decision counts only when it names the last delta of a segment of its own side; it is weighed once.
  const decided = ({ source, who, answers }: LiveDecided) => {
    const given = waiting.get(source)
    if (given !== undefined) {
      waiting.delete(source)
      if (given.who !== who) return
      answer(who, given, answers)
      return release()
    }
    const segment = open.get(who)
    if (segment?.deltas.includes(source) === true && !segment.early.has(source))
      segment.early.set(source, answers)
  }
  return {
    /** One fact of the call, with the identity of the message it came in when it had one. */
    take(fact: WireFact, delta: string | null = null) {
      if (fact.kind === 'decided') return ended ? undefined : decided(fact)
      if (fact.kind === 'event' && fact.event.t === 'transcript') {
        const { who, startMs, endMs, text } = fact.event
        return said(who, startMs, endMs, text, delta)
      }
      if (!UNORDERED.has(fact.kind)) giveOutAll()
      input.emit(fact)
    },
    end() {
      giveOutAll()
      ended = true
      waiting.clear()
    },
  }
}
