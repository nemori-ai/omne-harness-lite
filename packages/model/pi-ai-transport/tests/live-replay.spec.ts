import { readFileSync } from 'node:fs'
import type { LiveAsk, LiveEvent } from '@omne-harness/model-contract'
import { describe, expect, it } from 'vitest'
import { transcriptSegments, type LiveTimer } from '../src/live/segments.ts'
import { deltaIdOf, factsOf } from '../src/live/wire.ts'

const ACCOUNTING = { place: 'live.test.invalid', costUnit: 'USD' } as const
// The questions of the official live loop (packages/agent) by name, side and line; their words do not matter here.
const ASKS: readonly LiveAsk[] = [
  ...['asks', 'other_end', 'quote', 'later', 'keep'].map((name): LiveAsk => ({
    name,
    about: 'caller',
    instructions: name,
    from: 0.9,
  })),
  { name: 'closes', about: 'caller', instructions: 'closes', from: 0.2 },
  { name: 'lets_go', about: 'model', instructions: 'lets_go', from: 0.9 },
]
const CALLS = [
  'mt-cond-pending-07',
  'mt-confirm-option-01',
  'mt-dictation-01',
  'mt-false-preclose-01',
  'mt-keep-open-03',
  'mt-offer-accept-07',
  'mt-offer-none-01',
  'mt-preclose-bye-01',
]
const read = (file: string) =>
  readFileSync(new URL(`fixtures/live/${file}`, import.meta.url), 'utf8')

/** The events the transport gives out for a recorded call, each with the moment it went out; the call is held open to the end. */
function replay(name: string) {
  let now = 0
  let made = 0
  const due = new Map<number, Readonly<{ at: number; fire: () => void }>>()
  const timer: LiveTimer = (ms, fire) => {
    made += 1
    const id = made
    due.set(id, { at: now + ms, fire })
    return () => due.delete(id)
  }
  const advance = (to: number) => {
    for (;;) {
      const [first] = [...due].filter(([, d]) => d.at <= to).sort(([, a], [, b]) => a.at - b.at)
      if (first === undefined) break
      due.delete(first[0])
      now = first[1].at
      first[1].fire()
    }
    now = Math.max(now, to)
  }
  const out: { t: number; event: LiveEvent }[] = []
  const segments = transcriptSegments({
    emit: fact => {
      if (fact.kind === 'event') out.push({ t: now, event: fact.event })
    },
    timer,
    asks: ASKS,
  })
  for (const line of read(`replay-${name}.jsonl`).trim().split('\n')) {
    const { t, ev } = JSON.parse(line) as Readonly<{ t: number; ev: unknown }>
    advance(t)
    for (const fact of factsOf(ev, ACCOUNTING)) segments.take(fact, deltaIdOf(ev))
  }
  advance(Number.MAX_SAFE_INTEGER)
  segments.end()
  return out
}

describe('recorded calls heard with the questions of the official live loop (C503)', () => {
  it.each(CALLS)(
    'gives out for %s the events whose hang-up matched the offline simulation',
    name => {
      expect(replay(name)).toEqual(JSON.parse(read(`replay-${name}.events.json`)))
    },
  )
})
