import { describe, expect, it } from 'vitest'
import type { AgentExecutionId } from '@omne-harness/agent-contract'
import { ChangeWait } from '../src/engine/change-wait.ts'
import { createManualAgentClock } from '../src/testing/clock.ts'
import { createScriptedDecisionCards } from '../src/testing/fixtures.ts'

const ACCESS = { principal: 'p', tenant: 't' } as never
const EXECUTION = 'execution' as AgentExecutionId

async function* quiet(input: Readonly<{ signal: AbortSignal }>) {
  await new Promise(resolve => input.signal.addEventListener('abort', resolve, { once: true }))
  yield* []
}

function waitFor(awaitsPerson: boolean) {
  const clock = createManualAgentClock('2026-01-01T00:00:00Z')
  const cards = createScriptedDecisionCards<unknown>()
  const deps = { journal: { output: { events: quiet } }, cards: cards.port, clock: clock.port }
  const wait = new ChangeWait(deps as never, ACCESS, EXECUTION, [10_000], async () => true)
  wait.awaitsPerson = awaitsPerson
  return { wait, clock, changes: cards.changes }
}

const turns = async (count = 20) => {
  for (let turn = 0; turn < count; turn += 1) await new Promise(resolve => setImmediate(resolve))
}

async function settles(wait: Promise<unknown>): Promise<boolean> {
  let settled = false
  void wait.then(() => (settled = true))
  await turns()
  return settled
}

describe('the card changes an idle drive of the engine listens to (Agent SPEC 99)', () => {
  it('subscribes only while a person is awaited, and the subscription ends with the wait', async () => {
    const alone = waitFor(false)
    const stopAlone = new AbortController()
    const quietly = alone.wait.until(stopAlone.signal)
    await turns()
    alone.changes.emit()
    expect(await settles(quietly)).toBe(false)
    expect(alone.changes.calls).toHaveLength(0)
    stopAlone.abort()
    expect(await quietly).toBeNull()

    const asked = waitFor(true)
    const stopAsked = new AbortController()
    const listening = asked.wait.until(stopAsked.signal)
    await turns()
    expect(asked.changes.calls).toEqual([
      { principal: 'p', tenant: 't', signal: expect.any(AbortSignal) },
    ])
    expect(asked.changes.open()).toBe(1)
    stopAsked.abort()
    expect(await listening).toBeNull()
    await turns()
    expect(asked.changes.open()).toBe(0)
  })

  it('ends the wait on one change, lets the subscription go and leaves no check pending, the clock standing still', async () => {
    const asked = waitFor(true)
    const listening = asked.wait.until(new AbortController().signal)
    await turns()
    expect(asked.changes.open()).toBe(1)
    expect(asked.clock.pending()).toEqual(['2026-01-01T00:00:10.000Z'])
    asked.changes.emit()
    expect(await settles(listening)).toBe(true)
    expect(await listening).toBeNull()
    await turns()
    expect(asked.changes.open()).toBe(0)
    expect(asked.clock.pending()).toEqual([])
    expect(asked.clock.now()).toBe('2026-01-01T00:00:00Z')
  })
})
