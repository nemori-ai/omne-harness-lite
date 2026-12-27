import { describe, expect, it } from 'vitest'
import type { GoalRecord } from '@omne-harness/goal-contract'
import { OWNER, refusal, SESSION, TENANT, value, world } from './world.ts'

const AGENT = { tenant: TENANT, subject: 'agent' }

async function begun(proposal: Parameters<ReturnType<typeof world>['direct']>[0] = {}) {
  const w = world()
  value(await w.goals.write(OWNER, w.direct(proposal)))
  const record = () => w.store.rows(TENANT).at(-1) as GoalRecord
  return { ...w, record }
}

describe('what the agent is told as a round begins', () => {
  it('the goal in progress and what is still open, in the first round after the work was handed on and in no other', async () => {
    const w = await begun()
    expect(value(await w.goals.begun(AGENT, SESSION))).toBeNull()
    w.sessions.beginning(SESSION)
    const note = value(await w.goals.begun(AGENT, SESSION))
    expect(note).toContain('This session goes on with the work of an earlier session.')
    expect(note).toContain('Purpose: 把首页的加载时间降下来')
    expect(note).toContain('Still open:\n- [A1]')
  })

  it('nothing of a goal that stands paused, or when there is none', async () => {
    const w = await begun()
    w.sessions.beginning(SESSION)
    value(await w.goals.command(OWNER, { session: SESSION, command: { kind: 'pause' } }))
    expect(value(await w.goals.begun(AGENT, SESSION))).toBeNull()
    const bare = world()
    bare.sessions.beginning(SESSION)
    expect(value(await bare.goals.begun(AGENT, SESSION))).toBeNull()
  })

  it('has no basis while the session or its goal cannot be read, so the round waits', async () => {
    const w = await begun()
    w.sessions.beginning(SESSION)
    w.store.readable(false)
    expect(await w.goals.begun(AGENT, SESSION)).toEqual({ kind: 'basis-unavailable' })
    w.store.readable(true)
    w.sessions.readable(false)
    expect(await w.goals.begun(AGENT, SESSION)).toEqual({ kind: 'basis-unavailable' })
  })

  it('does not wait for the goals in any other round', async () => {
    const w = await begun()
    w.store.readable(false)
    expect(value(await w.goals.begun(AGENT, SESSION))).toBeNull()
  })
})

describe('the calls an agent cites', () => {
  it('a call id alone is one of the current segment, though an earlier one had the same', async () => {
    const w = await begun()
    w.calls.made('s1:call_1', 's2:call_1')
    const cite = (refs: string[]) =>
      w.goals.track(AGENT, {
        session: SESSION,
        patch: { criteria: { A1: { status: 'doing', refs, note: '' } } },
      })
    value(await cite(['call_1']))
    expect(w.record().progress.criteria).toMatchObject({ A1: { refs: ['s1:call_1'] } })
    w.calls.segment(2)
    value(await cite(['s1:call_1', 'call_1']))
    expect(w.record().progress.criteria).toMatchObject({ A1: { refs: ['s1:call_1', 's2:call_1'] } })
  })

  it('names in the metrics and the obstacle are full too, and what cites nothing real is refused', async () => {
    const w = await begun({
      proposal: {
        kind: 'set',
        draft: {
          purpose: '首页快起来',
          criteria: [{ statement: '到目标', evidence: { kind: 'metric', metric: 'M1' } }],
          metrics: [
            {
              statement: '加载时间',
              measure: { command: 'node ms.js', path: '.ms' },
              direction: 'lower',
              target: 1,
            },
          ],
        },
      },
    })
    w.calls.made('s1:call_1', 's1:call_2')
    const patch = {
      metrics: { M1: { ref: 'call_1' } },
      obstacle: { what: '慢', tried: ['call_2'], exit: null },
    }
    value(await w.goals.track(AGENT, { session: SESSION, patch }))
    expect(w.record().progress).toMatchObject({
      metrics: { M1: { ref: 's1:call_1' } },
      obstacle: { tried: ['s1:call_2'] },
    })
    const lost = { ...patch, metrics: { M1: { ref: 'call_9' } } }
    expect(refusal(await w.goals.track(AGENT, { session: SESSION, patch: lost }))).toMatchObject({
      kind: 'invalid',
      issues: [{ problem: expect.stringContaining('call_9') as string }],
    })
  })
})
