import { describe, expect, it } from 'vitest'
import {
  decideAccept,
  decideMessage,
  deliveryDue,
  settleSecondPlace,
  settleWait,
  type AcceptFacts,
  type Dispatch,
  type MessageFacts,
  type SecondPlace,
  type SessionRef,
} from '@omne-harness/dispatch-contract'

const sound: AcceptFacts = {
  mode: 'delegate',
  permitted: true,
  dispatcher: { room: 2, archived: false },
  agentType: 'non-master',
  open: 0,
  maxOpen: 4,
  contextCopy: 'given',
  place: 'usable',
  loop: 'none',
  model: 'none',
  graph: { kind: 'none' },
  definition: { kind: 'none' },
}
const accept = (change: Partial<AcceptFacts>) => decideAccept({ ...sound, ...change })
const refuse = (reason: string) => ({ kind: 'refuse', reason })

describe('a request that does not hold when it is asked for is refused with its reason', () => {
  it('accepts a sound request in each mode', () => {
    expect(accept({})).toEqual({ kind: 'accept' })
    expect(accept({ mode: 'spawn' })).toEqual({ kind: 'accept' })
    expect(accept({ mode: 'handoff', agentType: 'master' })).toEqual({ kind: 'accept' })
    for (const mode of ['delegate', 'spawn'] as const)
      expect(accept({ mode, loop: 'fits', model: 'fits' })).toEqual({ kind: 'accept' })
  })

  it('a loop is judged against a definition the tenant sees: an unknown definition is said first', () => {
    expect(accept({ agentType: null, loop: 'unfit' })).toEqual(refuse('unknown-agent'))
  })

  it.each([
    ['the principal may not dispatch now', { permitted: false }, 'not-permitted'],
    [
      'the dispatching session is archived',
      { dispatcher: { room: 2, archived: true } },
      'dispatcher-archived',
    ],
    ['the tenant sees no definition of that name', { agentType: null }, 'unknown-agent'],
    ['a handoff to a definition that is not master', { mode: 'handoff' }, 'agent-not-master'],
    ['as many open dispatches as the limit', { open: 4 }, 'too-many-open'],
    [
      'the loop it names does not fit the target definition (DP-13)',
      { loop: 'unfit' },
      'loop-unfit',
    ],
    [
      'the model or the effort it names is not one the new session may start on (C104)',
      { model: 'unfit' },
      'model-unfit',
    ],
    [
      'the place the dispatching session works in cannot be used now (DP-19)',
      { place: 'unusable' },
      'place-unusable',
    ],
    [
      'a spawn whose session has no moment to fork at',
      { mode: 'spawn', contextCopy: 'none' },
      'context-unavailable',
    ],
  ] as const)('%s', (_label, change, reason) => {
    expect(accept(change)).toEqual(refuse(reason))
  })

  it('a session on the deepest layer dispatches no spawn and no delegate, and still hands off', () => {
    const deep = { dispatcher: { room: 0, archived: false } }
    expect(accept({ ...deep, mode: 'spawn' })).toEqual(refuse('too-deep'))
    expect(accept({ ...deep, mode: 'delegate' })).toEqual(refuse('too-deep'))
    expect(accept({ ...deep, mode: 'handoff', agentType: 'master' })).toEqual({ kind: 'accept' })
    expect(accept({ dispatcher: { room: 1, archived: false } })).toEqual({ kind: 'accept' })
  })

  describe('a workflow (C305)', () => {
    const workflow = (graph: AcceptFacts['graph'], room = 2) =>
      accept({ mode: 'workflow', graph, dispatcher: { room, archived: false } })
    const problems = ['node "ask": the kind "model" is not in the catalog', 'node "take": wait']

    it('runs a graph that checks and fits, with room for the layers it needs', () => {
      expect(workflow({ kind: 'fits', layers: 1 }, 1)).toEqual({ kind: 'accept' })
      expect(workflow({ kind: 'fits', layers: 2 }, 2)).toEqual({ kind: 'accept' })
    })

    it('refuses a graph that does not check or fit with every place that is wrong, before its depth is judged', () => {
      expect(workflow({ kind: 'problems', problems })).toEqual({
        kind: 'refuse',
        reason: 'graph-refused',
        problems,
      })
      expect(workflow({ kind: 'problems', problems }, 0)).toEqual({
        kind: 'refuse',
        reason: 'graph-refused',
        problems,
      })
    })

    it('is too deep when the layers the graph needs are more than the room below the session (DP-09)', () => {
      expect(workflow({ kind: 'fits', layers: 2 }, 1)).toEqual(refuse('too-deep'))
      expect(workflow({ kind: 'fits', layers: 1 }, 0)).toEqual(refuse('too-deep'))
    })

    describe('asked for by the name of a workflow definition (C309)', () => {
      const graph = { kind: 'fits', layers: 1 } as const
      const named = (definition: AcceptFacts['definition'], over: Partial<AcceptFacts> = {}) =>
        accept({ mode: 'workflow', graph, definition, ...over })

      it('runs the definition that was found when the input fits the shape it declares, or it declares none', () => {
        expect(named({ kind: 'found', misfit: null })).toEqual({ kind: 'accept' })
      })

      it('refuses a name no definition is found by, before anything of a graph is judged', () => {
        expect(named({ kind: 'absent' })).toEqual(refuse('no-such-workflow'))
        expect(named({ kind: 'absent' }, { graph: { kind: 'none' }, open: 4 })).toEqual(
          refuse('no-such-workflow'),
        )
      })

      it('refuses an input that does not fit the declared shape, saying where, before the graph is judged', () => {
        const detail = 'the input does not fit its schema: the value/city is not text'
        expect(named({ kind: 'found', misfit: detail })).toEqual({
          kind: 'refuse',
          reason: 'input-unfit',
          detail,
        })
        const problems = ['node "ask": wrong']
        expect(
          named({ kind: 'found', misfit: detail }, { graph: { kind: 'problems', problems } }),
        ).toMatchObject({ reason: 'input-unfit' })
      })
    })

    it('counts against the open dispatches as any dispatch does', () => {
      expect(accept({ mode: 'workflow', graph: { kind: 'fits', layers: 1 }, open: 4 })).toEqual(
        refuse('too-many-open'),
      )
    })
  })

  it('needs no moment for a delegate or a handoff, and one less than the limit is open', () => {
    expect(accept({ contextCopy: 'none' })).toEqual({ kind: 'accept' })
    expect(accept({ mode: 'handoff', agentType: 'master', contextCopy: 'none' })).toEqual({
      kind: 'accept',
    })
    expect(accept({ open: 3 })).toEqual({ kind: 'accept' })
  })

  it('names the permission first, whatever else does not hold', () => {
    expect(accept({ permitted: false, agentType: null, open: 9 })).toEqual(refuse('not-permitted'))
  })
})

const a = 'session-a' as SessionRef
const b = 'session-b' as SessionRef
const fit: MessageFacts = { permitted: true, sender: a, to: b, receiver: { archived: false } }
const message = (change: Partial<MessageFacts>) => decideMessage({ ...fit, ...change })

describe('a message goes between any two open sessions of one tenant', () => {
  it('is sent without any dispatch relation between the two', () => {
    expect(message({})).toEqual({ kind: 'send' })
  })

  it.each([
    ['the sender may not send now', { permitted: false }, 'not-permitted'],
    ['it is addressed to the sender', { to: a }, 'to-self'],
    [
      'the tenant has no such session, or it is of another tenant',
      { receiver: null },
      'no-such-session',
    ],
    ['the receiver is archived', { receiver: { archived: true } }, 'archived'],
  ] as const)('%s', (_label, change, reason) => {
    expect(message(change)).toEqual(refuse(reason))
  })

  it('does not say whether the session exists to a sender that may not send', () => {
    expect(message({ permitted: false, receiver: null })).toEqual(refuse('not-permitted'))
  })
})

type Outcome = Pick<Dispatch, 'state' | 'delivery'>
const due = (state: Dispatch['state']): Outcome => ({ state, delivery: { kind: 'pending' } })
const seen = (change: Partial<SecondPlace>): SecondPlace => ({
  input: 'absent',
  archived: false,
  ...change,
})
const record = (delivery: object) => ({ kind: 'record', delivery })
const HOLD = { kind: 'hold' }
const ENDED = ['reported', 'failed', 'withdrawn', 'handed-off'] as const

describe('an outcome goes to the wait of the call first', () => {
  it('is due only while its delivery is pending', () => {
    expect(deliveryDue(due('reported'))).toBe(true)
    expect(deliveryDue({ delivery: null })).toBe(false)
    expect(deliveryDue({ delivery: { kind: 'delivered', to: 'result' } })).toBe(false)
  })

  it('takes no step for a dispatch whose delivery is not pending, whatever the wait answers', () => {
    for (const wait of ['delivered', 'closed', 'unreadable'] as const) {
      expect(settleWait({ state: 'started', delivery: null }, wait)).toEqual(HOLD)
      expect(settleWait({ state: 'reported', delivery: { kind: 'undeliverable' } }, wait)).toEqual(
        HOLD,
      )
    }
  })

  it.each(ENDED)(
    'the wait took the outcome of a %s dispatch: it is the result of the call',
    state => {
      expect(settleWait(due(state), 'delivered')).toEqual(
        record({ kind: 'delivered', to: 'result' }),
      )
    },
  )

  it.each(ENDED)('nothing moves for a %s dispatch while the wait cannot be read', state => {
    expect(settleWait(due(state), 'unreadable')).toEqual(HOLD)
  })

  it('only a report has a second place to look at when the wait is closed', () => {
    expect(settleWait(due('reported'), 'closed')).toEqual({ kind: 'look' })
    for (const state of ['failed', 'withdrawn', 'handed-off'] as const)
      expect(settleWait(due(state), 'closed')).toEqual(record({ kind: 'wait-closed' }))
  })
})

describe('a report whose wait is closed is handed over at exactly one second place', () => {
  it('goes into the dispatching session as an input', () => {
    expect(settleSecondPlace(seen({}))).toEqual({ kind: 'send-input' })
  })

  it('an input that is already there is recorded, and not sent again', () => {
    const there = record({ kind: 'delivered', to: 'input' })
    expect(settleSecondPlace(seen({ input: 'present' }))).toEqual(there)
    expect(settleSecondPlace(seen({ input: 'present', archived: true }))).toEqual(there)
    expect(settleSecondPlace(seen({ input: 'present', archived: 'unknown' }))).toEqual(there)
  })

  it('is undeliverable for an archived dispatcher that got no input', () => {
    expect(settleSecondPlace(seen({ archived: true }))).toEqual(record({ kind: 'undeliverable' }))
  })

  it('holds while it is not known whether the input is there or the dispatcher is archived', () => {
    expect(settleSecondPlace(seen({ input: 'unknown' }))).toEqual(HOLD)
    expect(settleSecondPlace(seen({ input: 'unknown', archived: true }))).toEqual(HOLD)
    expect(settleSecondPlace(seen({ archived: 'unknown' }))).toEqual(HOLD)
  })
})
