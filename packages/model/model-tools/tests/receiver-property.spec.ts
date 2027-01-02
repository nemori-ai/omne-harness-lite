// Random interleavings of what Tool keeps of the call, the session, reads that fail and Model
// pushing again: whatever happens, one result ends in exactly one place, or nowhere when Model abandons it.
import { describe, expect, it } from 'vitest'
import type { Outcome } from '@omne-harness/operation-result'
import type { ModelDeliveryFailure, ModelSavedReceipt } from '@omne-harness/model-contract'
import {
  callCompletion,
  createModelsReceiver,
  type CallWaits,
  type SendAnswer,
} from '../src/index.ts'
import { delivery, ids, VERSION, wait, type WaitPhase } from './deliveries.ts'
import { TENANT } from './world.ts'

type Answer = Outcome<ModelSavedReceipt, ModelDeliveryFailure>
const OTHER = { owner: 'someone-else', name: 'report-wait', revision: '1', digest: 'sha256:x' }
const STEPS = [
  'push',
  'continued',
  'cancelled',
  'terminal',
  'archive',
  'refuse',
  'unreadable',
  'no-port',
  'unknown',
] as const
const OPEN: readonly WaitPhase[] = ['opening', 'open', 'responding']

function random(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let mixed = Math.imul(state ^ (state >>> 15), state | 1)
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61)
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296
  }
}

/** One world: what Tool keeps of the call, the session Models sends into, and what Model pushed. */
function world(next: () => number) {
  const pick = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T
  const at = {
    wait: pick<WaitPhase | 'lost'>([...OPEN, 'lost']),
    foreign: next() < 0.3,
    settled: false,
    took: false,
    readable: true,
    port: true,
    archived: false,
    refusing: false,
    unknown: false,
  }
  const committed = new Set<string>()
  const sends: { request: string; wake: boolean }[] = []
  let scheduled = 0
  const receiver = createModelsReceiver({
    callOf: async (): Promise<CallWaits> => {
      if (!at.readable) return { kind: 'unavailable' }
      if (at.wait === 'lost') return { kind: 'read', value: null }
      const waits = [wait(at.wait), ...(at.foreign ? [wait('continued', OTHER)] : [])]
      return { kind: 'read', value: { settled: at.settled, waits } }
    },
    schedule: async () => void (scheduled += 1),
    sessions: () =>
      at.port
        ? {
            send: async (_tenant, input): Promise<SendAnswer> => {
              sends.push({ request: input.request, wake: input.wake })
              if (committed.has(input.request)) return 'sent'
              if (at.archived) return { refused: 'archived' }
              if (at.refusing) return { refused: 'content' }
              if (at.unknown) {
                if (next() < 0.5) committed.add(input.request)
                return 'unknown'
              }
              committed.add(input.request)
              return 'sent'
            },
          }
        : undefined,
  })
  const close = (phase: WaitPhase) => {
    if (at.wait === 'lost' || !OPEN.includes(at.wait)) return
    at.wait = phase
    at.settled = true
    at.took = phase === 'continued'
  }
  const push = async () => {
    const before = { scheduled, sends: sends.length }
    const answer: Answer = await receiver.push({
      access: { principal: 'model', tenant: TENANT },
      delivery: delivery(),
      signal: new AbortController().signal,
    })
    const both = scheduled > before.scheduled && sends.length > before.sends
    return { answer, both }
  }
  return { at, committed, sends, close, push }
}

const definite = (answer: Answer) =>
  'ok' in answer || answer.failure.kind === 'denied' || answer.failure.kind === 'invalid'

async function run(seed: number) {
  const next = random(seed)
  const w = world(next)
  const trace: string[] = [String(w.at.wait), w.at.foreign ? 'foreign' : '']
  let final: Answer | null = null
  const push = async () => {
    const { answer, both } = await w.push()
    expect(both, `seed ${String(seed)}: one push both scheduled Tool and sent`).toBe(false)
    if (definite(answer)) final = answer
  }
  for (let step = 0; step < 8 && final === null; step += 1) {
    const chosen = STEPS[Math.floor(next() * STEPS.length)] ?? 'push'
    trace.push(chosen)
    if (chosen === 'push') await push()
    else if (chosen === 'continued' || chosen === 'cancelled' || chosen === 'terminal')
      w.close(chosen)
    else if (chosen === 'archive') w.at.archived = true
    else if (chosen === 'refuse') w.at.refusing = true
    else if (chosen === 'unreadable') w.at.readable = !w.at.readable
    else if (chosen === 'no-port') w.at.port = !w.at.port
    else w.at.unknown = !w.at.unknown
  }
  // Then the faults pass: Tool takes a result whose wait is still open, and Model pushes until it is told.
  Object.assign(w.at, { readable: true, port: true, unknown: false })
  w.close('continued')
  for (let tries = 0; tries < 3 && final === null; tries += 1) await push()
  return { w, final: final as Answer | null, trace: trace.join(' ') }
}

describe('where one result of a Models call ends, over random interleavings (C5, MD-69)', () => {
  it('ends in exactly one place: the wait that took it, or one input of its session; nowhere only when Model abandons it', async () => {
    const distinct = new Set<string>()
    for (let seed = 1; seed <= 3000; seed += 1) {
      const { w, final, trace } = await run(seed)
      distinct.add(trace)
      const where = `seed ${String(seed)}: ${trace}`
      expect(final, where).not.toBeNull()
      expect(new Set(w.sends.map(item => item.request)).size, where).toBeLessThanOrEqual(1)
      const places = (w.at.took ? 1 : 0) + w.committed.size
      if (final !== null && 'ok' in final) {
        expect(places, where).toBe(1)
        expect(final.ok.evidence, where).toEqual(callCompletion(ids.call, VERSION))
      } else {
        const kind = w.at.archived ? 'denied' : 'invalid'
        expect(final, where).toMatchObject({ failure: { kind } })
        expect([places, w.at.archived || w.at.refusing], where).toEqual([0, true])
      }
      for (const sent of w.sends) expect(sent.wake, where).toBe(w.at.wait !== 'cancelled')
    }
    console.log(`receiver interleavings: ${String(distinct.size)} distinct of 3000`)
    expect(distinct.size).toBeGreaterThan(1000)
  })
})
