import { describe, expect, it } from 'vitest'
import type { AgentExecutionId, ExecutionRevision } from '@omne-harness/agent-contract'
import { ChangeWait } from '../src/engine/change-wait.ts'
import { createManualAgentClock, type ManualAgentClock } from '../src/testing/clock.ts'

// The fallback check of an idle drive (Agent SPEC 99, 101): on the configured delays, longer after each timer wake at
// the same revision, the last delay repeated, the first again after a new revision or an event wake; no wait on its ask.
const ACCESS = { principal: 'p', tenant: 't' } as never
const EXECUTION = 'execution' as AgentExecutionId
const DELAYS_MS = [1000, 2000, 5000]
const revision = (text: string) => text as ExecutionRevision
const at = (seconds: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, seconds)).toISOString()

async function* quiet(input: Readonly<{ signal: AbortSignal }>) {
  await new Promise(resolve => input.signal.addEventListener('abort', resolve, { once: true }))
  yield* []
}

// A record stream that hears one event each time it is rung.
function ringing() {
  let ring = () => {}
  async function* events(input: Readonly<{ signal: AbortSignal }>) {
    const rang = await new Promise<boolean>(resolve => {
      ring = () => resolve(true)
      input.signal.addEventListener('abort', () => resolve(false), { once: true })
    })
    if (rang) yield { ok: { kind: 'page', next: 'after-event', events: [{}] } }
  }
  return { events, ring: () => ring() }
}

function waitOn(
  clock: ManualAgentClock,
  events: (input: Readonly<{ signal: AbortSignal }>) => AsyncIterable<unknown>,
  held: () => Promise<boolean>,
) {
  const deps = { journal: { output: { events } }, cards: { changes: quiet }, clock: clock.port }
  return new ChangeWait(deps as never, ACCESS, EXECUTION, DELAYS_MS, held)
}

// The one check the wait has set, once it is set and is not `before`.
async function nextCheck(clock: ManualAgentClock, before?: string): Promise<string> {
  for (let turn = 0; turn < 50; turn += 1) {
    const [due, ...more] = clock.pending()
    if (due !== undefined && more.length === 0 && due !== before) return due
    await new Promise(resolve => setImmediate(resolve))
  }
  throw new Error(`no new check is set: ${JSON.stringify(clock.pending())}`)
}

// Whether `wait` settles within a few turns of the process, the clock not moving.
async function settles(wait: Promise<unknown>): Promise<boolean> {
  let settled = false
  void wait.then(() => (settled = true))
  for (let turn = 0; turn < 20 && !settled; turn += 1)
    await new Promise(resolve => setImmediate(resolve))
  return settled
}

describe('when the fallback check of an idle drive comes', () => {
  it('after each wait a check ended at the same revision the next comes later, the last delay repeated; a new revision starts over', async () => {
    const clock = createManualAgentClock(at(0))
    const wait = waitOn(clock, quiet, async () => false)
    wait.revision = revision('1')
    const checks: string[] = []
    for (let wake = 0; wake < 4; wake += 1) {
      const until = wait.until(new AbortController().signal)
      const due = await nextCheck(clock)
      checks.push(due)
      clock.advanceTo(due)
      expect(await until).toBeNull()
    }
    expect(checks).toEqual([at(1), at(3), at(8), at(13)])
    wait.revision = revision('2')
    const stop = new AbortController()
    const until = wait.until(stop.signal)
    expect(await nextCheck(clock)).toBe(at(14))
    stop.abort()
    expect(await until).toBeNull()
  })

  it('while every callee holds its call the checks of one wait go along the delays; after an event wake the first delay comes again', async () => {
    const clock = createManualAgentClock(at(0))
    const stream = ringing()
    const wait = waitOn(clock, stream.events, async () => true)
    wait.revision = revision('1')
    const until = wait.until(new AbortController().signal)
    const checks = [await nextCheck(clock)]
    for (let wake = 0; wake < 3; wake += 1) {
      clock.advanceTo(checks.at(-1)!)
      checks.push(await nextCheck(clock, checks.at(-1)))
    }
    expect(checks).toEqual([at(1), at(3), at(8), at(13)])
    stream.ring()
    expect(await until).toBeNull()
    expect(clock.pending()).toEqual([])
    const stop = new AbortController()
    const again = wait.until(stop.signal)
    expect(await nextCheck(clock), 'the first delay after the event, at the same revision').toBe(
      at(9),
    )
    stop.abort()
    expect(await again).toBeNull()
  })
})

describe('what the fallback check does not hold back', () => {
  it('a result that comes while the check asks the callee wakes the drive at once, the answer not awaited', async () => {
    const clock = createManualAgentClock(at(0))
    const stream = ringing()
    const answer = Promise.withResolvers<boolean>()
    let asked = 0
    const wait = waitOn(clock, stream.events, () => {
      asked += 1
      return answer.promise
    })
    wait.revision = revision('1')
    const until = wait.until(new AbortController().signal)
    clock.advanceTo(await nextCheck(clock))
    expect(await settles(until)).toBe(false)
    expect(asked).toBe(1)
    stream.ring()
    expect(await settles(until)).toBe(true)
    expect(await until).toBeNull()
    answer.resolve(true)
  })
})
