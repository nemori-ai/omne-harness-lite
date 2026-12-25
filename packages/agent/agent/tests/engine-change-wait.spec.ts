import { describe, expect, it } from 'vitest'
import type { AgentExecutionId } from '@omne-harness/agent-contract'
import { ChangeWait } from '../src/engine/change-wait.ts'
import { createManualAgentClock, type ManualAgentClock } from '../src/testing/clock.ts'

const ACCESS = { principal: 'p', tenant: 't' } as never
const EXECUTION = 'execution' as AgentExecutionId

// A record stream that says nothing until the wait ends.
async function* quiet(input: Readonly<{ signal: AbortSignal }>) {
  await new Promise(resolve => input.signal.addEventListener('abort', resolve, { once: true }))
  yield* []
}

// A record stream that answers a gap: what came between can no longer be read from it.
async function* gapped() {
  yield { ok: { kind: 'gap' } }
}

function waitOn(
  clock: ManualAgentClock,
  events: (input: { signal: AbortSignal }) => AsyncIterable<unknown>,
  delaysMs: readonly number[] = [1_000],
) {
  const deps = { journal: { output: { events } }, cards: { changes: quiet }, clock: clock.port }
  return new ChangeWait(deps as never, ACCESS, EXECUTION, delaysMs, async () => true)
}

// Whether `wait` settles within a few turns of the process, the clock not moving.
async function settles(wait: Promise<unknown>): Promise<boolean> {
  let settled = false
  void wait.then(() => (settled = true))
  for (let turn = 0; turn < 20 && !settled; turn += 1)
    await new Promise(resolve => setImmediate(resolve))
  return settled
}

describe('how an idle drive waits (G1-5, G1-6)', () => {
  it('a poke that comes while the drive steps is kept: the next wait returns at once', async () => {
    const clock = createManualAgentClock('2026-01-01T00:00:00Z')
    const wait = waitOn(clock, quiet)
    wait.poke()
    expect(await settles(wait.until(new AbortController().signal))).toBe(true)
  })

  it('after the stream answers a gap, the next check ends the wait even while every callee holds its call', async () => {
    const clock = createManualAgentClock('2026-01-01T00:00:00Z')
    const wait = waitOn(clock, gapped)
    const until = wait.until(new AbortController().signal)
    expect(await settles(until)).toBe(false)
    expect(clock.pending()).toEqual(['2026-01-01T00:00:01.000Z'])
    clock.advanceTo('2026-01-01T00:00:01.000Z')
    expect(await settles(until)).toBe(true)
    expect(await until).toBeNull()
  })

  it('while the stream is open, a check that finds every callee holding its call waits on to the next check', async () => {
    const clock = createManualAgentClock('2026-01-01T00:00:00Z')
    const signal = new AbortController()
    const wait = waitOn(clock, quiet)
    const until = wait.until(signal.signal)
    expect(await settles(until)).toBe(false)
    clock.advanceTo('2026-01-01T00:00:01.000Z')
    expect(await settles(until)).toBe(false)
    expect(clock.pending()).toEqual(['2026-01-01T00:00:02.000Z'])
    signal.abort()
    expect(await until).toBeNull()
  })

  it('ends at the instant it was told to wake at, and at a poke before that', async () => {
    const clock = createManualAgentClock('2026-01-01T00:00:00Z')
    const wait = waitOn(clock, quiet, [60_000])
    wait.wakeAt = '2026-01-01T00:00:05.000Z'
    const until = wait.until(new AbortController().signal)
    expect(await settles(until)).toBe(false)
    clock.advanceTo('2026-01-01T00:00:05.000Z')
    expect(await settles(until)).toBe(true)
    wait.wakeAt = '2026-01-01T00:00:09.000Z'
    const again = wait.until(new AbortController().signal)
    expect(await settles(again)).toBe(false)
    wait.poke()
    expect(await settles(again)).toBe(true)
  })

  it('with a zero delay, checks that are due at once still let the process take its turns', async () => {
    const clock = createManualAgentClock('2026-01-01T00:00:00Z')
    const signal = new AbortController()
    const until = waitOn(clock, quiet, [0]).until(signal.signal)
    // Checks that spun without a turn would keep this timer from ever firing.
    await new Promise(resolve => setTimeout(resolve, 10))
    signal.abort()
    expect(await until).toBeNull()
  })
})
