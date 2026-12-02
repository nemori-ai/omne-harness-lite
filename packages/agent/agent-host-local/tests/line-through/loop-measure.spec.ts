// @module-tag slow
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentMeasureEvent } from '@omne-harness/agent'
import { openOfficial } from './loop-world.ts'
import { TENANT } from './world.ts'
import { replyText, type W2Options, type W2World } from './w2-world.ts'

// What the Agent of the host measures over a Run of the official loop (Agent SPEC 183, 189).
const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

const reply = () => ({ parts: [replyText('hi', 'hello there')], reason: 'stop' as const })

async function run(name: string, agentMeasure?: W2Options['agentMeasure']) {
  const w = await openOfficial(worlds, {
    model: reply,
    tool: () => ({ content: [] }),
    ...(agentMeasure === undefined ? {} : { agentMeasure }),
  })
  await w.createSession(name)
  await w.runRound(1, 'say hello', 30_000)
  return w
}

const runEnded = (events: readonly AgentMeasureEvent[]) =>
  events.filter(event => event.pass === 'run').at(-1)?.phase === 'end'

describe('the Agent segment of a Run', () => {
  it('one invoke emits the acceptance pass first and drive passes, each start before its end, of the execution and the tenant, with no failure', async () => {
    const events: AgentMeasureEvent[] = []
    const w = await run('measure-pairs', event => events.push(event))
    await vi.waitFor(() => expect(runEnded(events)).toBe(true))
    const execution = await w.execution()
    expect([events[0]?.pass, events[0]?.phase]).toEqual(['accept', 'start'])
    const accept = events.filter(event => event.pass === 'accept')
    expect(accept.map(event => event.phase)).toEqual(['start', 'end'])
    expect(events.filter(event => event.pass === 'run').length).toBeGreaterThanOrEqual(2)
    for (const event of events) expect(event.execution).toBe(execution)
    const open = new Set<number>()
    for (const event of events) {
      if (event.phase === 'start') open.add(event.span)
      else expect(open.delete(event.span)).toBe(true)
    }
    expect(open.size).toBe(0)
    expect(
      events
        .filter(event => event.phase === 'end')
        .map(event => 'outcome' in event && event.outcome),
    ).not.toContain('failure')
    for (const event of events) expect(event.tenant).toEqual(TENANT)
  })

  it('the Run ends the same with and without an observer, and with one that throws', async () => {
    const plain = await run('measure-plain')
    const throwing = await run('measure-throwing', () => {
      throw new Error('observer crashed')
    })
    for (const w of [plain, throwing]) {
      expect(await w.lastOutcome()).toBe('completed')
      expect(w.modelCalls).toHaveLength(1)
    }
  })
})
