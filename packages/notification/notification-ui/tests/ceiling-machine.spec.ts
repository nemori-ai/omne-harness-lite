import { TIERED_BEAT_BATCH } from '@omne-harness/notification-protocol'
import { describe, expect, it } from 'vitest'
import {
  INITIAL,
  TEXTS,
  ceilingLanding,
  shownCeilingOf,
  step,
  type Ceiling,
  type Effect,
  type Event,
  type State,
  type Written,
} from '../src/model/preferences-machine.ts'
import { TIERED, strategyBody } from './fixtures/preferences.ts'

function run(events: readonly Event[], from: State = INITIAL) {
  let state = from
  const effects: Effect[] = []
  for (const event of events) {
    const next = step(state, event)
    state = next.state
    effects.push(...next.effects)
  }
  return { state, effects }
}

const ok = (ceiling: Ceiling | null) =>
  ({ outcome: 'succeeded', body: strategyBody(TIERED, { ceiling }) }) as const
const HOUR: Ceiling = { windowMs: 3_600_000, max: 4 }
const TWO: Ceiling = { windowMs: 7_200_000, max: 4 }
const read = (token: number, answer: unknown): Event =>
  ({ kind: 'agent-read', token, answer }) as Event
const written = (agent: string, answer: unknown): Event =>
  ({ kind: 'written', landing: ceilingLanding(agent), write: 'ceiling', answer }) as Written
const put = (agent: string, ceiling: Ceiling | null): Event => ({
  kind: 'write',
  write: { kind: 'ceiling', agent, ceiling },
})
const seen = (state: State) => {
  const shown = shownCeilingOf(state)
  return shown === null ? null : [shown.ref, shown.read.status, shown.ceiling]
}

const PICKED = run([{ kind: 'pick-agent', ref: 'a' }])
const READY = run([read(1, ok(HOUR))], PICKED.state).state
const UNREADABLE = run([read(1, { outcome: 'unavailable' })], PICKED.state).state

describe('the one agent the owner looks at', () => {
  it('table: each event in each state of the agent', () => {
    const rows: readonly (readonly [string, State, Event, unknown, readonly Effect[]])[] = [
      [
        'none, pick',
        INITIAL,
        { kind: 'pick-agent', ref: 'a' },
        ['a', 'loading', null],
        [{ kind: 'read-agent', ref: 'a', token: 1 }],
      ],
      ['none, retry', INITIAL, { kind: 'retry-agent' }, null, []],
      ['none, read', INITIAL, read(1, ok(HOUR)), null, []],
      ['loading, read', PICKED.state, read(1, ok(HOUR)), ['a', 'ready', HOUR], []],
      [
        'loading, read fails',
        PICKED.state,
        read(1, { outcome: 'denied' }),
        ['a', 'unreadable', null],
        [],
      ],
      ['loading, stale read', PICKED.state, read(7, ok(HOUR)), ['a', 'loading', null], []],
      ['loading, retry', PICKED.state, { kind: 'retry-agent' }, ['a', 'loading', null], []],
      [
        'ready, same pick',
        READY,
        { kind: 'pick-agent', ref: 'a' },
        ['a', 'ready', HOUR],
        [{ kind: 'read-agent', ref: 'a', token: 2 }],
      ],
      [
        'ready, other pick',
        READY,
        { kind: 'pick-agent', ref: 'b' },
        ['b', 'loading', null],
        [{ kind: 'read-agent', ref: 'b', token: 2 }],
      ],
      ['ready, retry', READY, { kind: 'retry-agent' }, ['a', 'ready', HOUR], []],
      [
        'unreadable, retry',
        UNREADABLE,
        { kind: 'retry-agent' },
        ['a', 'loading', null],
        [{ kind: 'read-agent', ref: 'a', token: 2 }],
      ],
    ]
    const got = rows.map(([name, from, event]) => {
      const next = run([event], from)
      return [name, from, event, seen(next.state), next.effects] as const
    })
    expect(got).toEqual(rows)
  })

  it('the answer for an agent let go does not change the one looked at now', () => {
    const switched = run([{ kind: 'pick-agent', ref: 'b' }, read(1, ok(HOUR))], PICKED.state)
    expect(seen(switched.state)).toEqual(['b', 'loading', null])
  })
})

describe('writing the wake ceiling, the way of every write', () => {
  it('shown at once, then what the server answered', () => {
    const sent = run([put('a', TWO)], READY)
    expect(sent.effects).toEqual([
      {
        kind: 'write',
        landing: ceilingLanding('a'),
        write: { kind: 'ceiling', agent: 'a', ceiling: TWO },
      },
    ])
    expect(seen(sent.state)).toEqual(['a', 'ready', TWO])
    expect(run([put('a', null)], sent.state).effects).toEqual([])
    for (const outcome of ['succeeded', 'no-change']) {
      const done = run(
        [written('a', { ...ok({ windowMs: 7_200_000, max: 5 }), outcome })],
        sent.state,
      )
      expect([done.effects, done.state.attachments[ceilingLanding('a')], seen(done.state)]).toEqual(
        [[], { kind: 'settled' }, ['a', 'ready', { windowMs: 7_200_000, max: 5 }]],
      )
    }
  })

  it('a refusal says why and shows the old value again', () => {
    const sent = run([put('a', TWO)], READY).state
    const cases = [
      [
        { outcome: 'invalid', body: { reason: 'bound-shorter', why: 'daily' } },
        '这个 agent 的「daily」最多等的时间比这里的时段短，先改它的提醒方式或把时段放短',
      ],
      [
        { outcome: 'invalid', body: { reason: 'bound-shorter', why: TIERED_BEAT_BATCH } },
        '这个 agent 的「节拍」最多等的时间比这里的时段短，先改它的提醒方式或把时段放短',
      ],
      [{ outcome: 'invalid', body: { reason: 'request', why: '' } }, TEXTS.refused],
      [{ outcome: 'denied' }, TEXTS.denied],
      [{ outcome: 'unavailable' }, TEXTS.unavailable],
    ] as const
    const got = cases.map(([answer]) => {
      const failed = run([written('a', answer)], sent)
      const held = failed.state.attachments[ceilingLanding('a')]
      return [
        answer,
        held?.kind === 'failed' ? held.text : held,
        seen(failed.state),
        failed.effects,
      ]
    })
    expect(got).toEqual(cases.map(([answer, text]) => [answer, text, ['a', 'ready', HOUR], []]))
  })

  it('an unknown result shows the old value and reads the agent again, only while it is looked at', () => {
    const sent = run([put('a', TWO)], READY).state
    const unknown = run([written('a', { outcome: 'unknown' })], sent)
    expect([seen(unknown.state), unknown.effects]).toEqual([
      ['a', 'ready', HOUR],
      [{ kind: 'read-agent', ref: 'a', token: 2 }],
    ])
    const away = run([{ kind: 'pick-agent', ref: 'b' }, written('a', { outcome: 'unknown' })], sent)
    expect(away.effects).toEqual([{ kind: 'read-agent', ref: 'b', token: 2 }])
  })

  it('a late answer for an agent let go does not change the one looked at now', () => {
    const sent = run([put('a', TWO), { kind: 'pick-agent', ref: 'b' }, read(2, ok(null))], READY)
    const late = run([written('a', ok(TWO))], sent.state).state
    expect([seen(late), late.attachments[ceilingLanding('a')]]).toEqual([
      ['b', 'ready', null],
      { kind: 'settled' },
    ])
  })
})

describe('the landings of ceilings and answers that find nobody', () => {
  it('each agent has a landing of its own, apart from every other landing', () => {
    expect(ceilingLanding('a')).toBe('["ceiling","a"]')
    expect(ceilingLanding('a')).not.toBe(ceilingLanding('b'))
    const both = run([put('a', HOUR), put('b', TWO)], READY)
    expect(both.effects).toEqual([
      {
        kind: 'write',
        landing: ceilingLanding('a'),
        write: { kind: 'ceiling', agent: 'a', ceiling: HOUR },
      },
      {
        kind: 'write',
        landing: ceilingLanding('b'),
        write: { kind: 'ceiling', agent: 'b', ceiling: TWO },
      },
    ])
  })

  it('an answer for an agent while none is looked at changes nothing it shows and does not throw', () => {
    const waiting = run([put('a', TWO)], INITIAL).state
    const settled = run([written('a', ok(TWO))], waiting).state
    expect(seen(settled)).toBeNull()
    expect(settled.attachments[ceilingLanding('a')]).toEqual({ kind: 'settled' })
    const unknown = run([written('a', { outcome: 'unknown' })], waiting)
    expect(unknown.effects).toEqual([])
    expect(unknown.state.attachments[ceilingLanding('a')]).toEqual({
      kind: 'failed',
      text: TEXTS.unknown,
    })
  })
})
