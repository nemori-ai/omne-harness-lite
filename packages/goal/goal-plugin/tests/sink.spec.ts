import type { GoalClosure } from '@omne-harness/goal'
import type { GoalOutcome } from '@omne-harness/goal-contract'
import { describe, expect, it } from 'vitest'
import type { GoalHost } from '../src/host.ts'
import { closureEvent, createGoalClosureSink } from '../src/closure-sink.ts'

const AT = '2026-12-01T00:00:00.000Z'
const closure = (outcome: GoalOutcome, exit: string | null = null): GoalClosure => ({
  kind: 'closed',
  session: 'ses-1',
  generation: 2,
  outcome,
  purpose: '把首页降下来',
  exit,
  at: AT,
})

type Tell = GoalHost['tell']

describe('a closure as one event of goal.closures', () => {
  it('is the whole event: identity, subject and locator by the session, and the content', () => {
    expect(closureEvent('t-1', closure({ kind: 'achieved' }), 'ses-top')).toEqual({
      tenant: 't-1',
      source: 'goal.closures',
      eventId: 'ses-1:2',
      type: 'closed',
      subject: 'ses-1',
      place: 'ses-top',
      at: AT,
      title: '目标达成了',
      body: '把首页降下来',
      locator: { kind: 'session', ref: 'ses-1' },
      named: [],
    })
  })

  it('a goal that waits for its person says why, once each time it comes to wait', () => {
    const {
      outcome: _outcome,
      exit: _exit,
      ...of
    } = closure({ kind: 'achieved' }) as never as {
      outcome: unknown
      exit: unknown
    }
    const waits = { ...of, kind: 'waits', why: '等你看：A2' } as unknown as GoalClosure
    expect(closureEvent('t-1', waits)).toMatchObject({
      eventId: `ses-1:2:${AT}`,
      type: 'waits',
      title: '目标等你定',
      body: '把首页降下来\n等你看：A2',
    })
  })

  it('titles every outcome; an exit names which exit in the body', () => {
    const outcomes: GoalOutcome[] = [
      { kind: 'achieved' },
      { kind: 'exit', exit: 'X1', counts: 'failure' },
      { kind: 'unattainable' },
      { kind: 'stalled' },
      { kind: 'judge-unavailable' },
      { kind: 'aborted' },
      { kind: 'cancelled' },
    ]
    const seen = outcomes.map(outcome => {
      const event = closureEvent(
        't-1',
        closure(outcome, outcome.kind === 'exit' ? '预算用尽' : null),
      )
      return [outcome.kind, event.title, event.body]
    })
    expect(seen).toEqual([
      ['achieved', '目标达成了', '把首页降下来'],
      ['exit', '目标照写定的退出收场了', '把首页降下来\n退出：预算用尽'],
      ['unattainable', '目标达不成', '把首页降下来'],
      ['stalled', '目标停滞了', '把首页降下来'],
      ['judge-unavailable', '目标查验的一方不可用', '把首页降下来'],
      ['aborted', '目标中止了', '把首页降下来'],
      ['cancelled', '目标取消了', '把首页降下来'],
    ])
  })

  it('goes with the conversation its session works for', async () => {
    const told: unknown[] = []
    const tell: Tell = async (_sending, { place }) => (told.push(place), { kind: 'unknown' })
    const top = async (tenant: string, session: string) => `${tenant}/${session}/top`
    const sink = createGoalClosureSink(tell, () => undefined, top)
    await sink.told('t-1', closure({ kind: 'achieved' }))
    expect(told).toEqual(['t-1/ses-1/top'])
  })

  it('without Notification the sink answers unavailable', async () => {
    const tell: Tell = async sending =>
      sending === undefined ? { kind: 'unavailable' } : { kind: 'unknown' }
    const sink = createGoalClosureSink(
      tell,
      () => undefined,
      async (_tenant, session) => session,
    )
    expect(await sink.told('t-1', closure({ kind: 'cancelled' }))).toEqual({ kind: 'unavailable' })
  })
})
