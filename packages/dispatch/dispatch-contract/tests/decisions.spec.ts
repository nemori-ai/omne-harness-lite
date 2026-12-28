import { describe, expect, it } from 'vitest'
import {
  decideAccept,
  decideMessage,
  deliveryDue,
  deliveryPlaced,
  isAfterWord,
  settleSend,
  settleWait,
  type AcceptFacts,
  type Dispatch,
  type MessageFacts,
  type SessionRef,
} from '@omne-harness/dispatch-contract'
import { dispatchIn } from './cells.ts'

const sound: AcceptFacts = {
  mode: 'delegate',
  permitted: true,
  dispatcher: { room: 2, archived: false },
  agentType: 'non-master',
  open: 0,
  maxOpen: 4,
  contextCopy: 'given',
  place: 'usable',
  isolation: 'none',
  loop: 'none',
  model: 'none',
  allow: 'none',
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
    ['no copies are laid here', { isolation: 'isolation-not-here' }, 'isolation-not-here'],
    ['nothing is to be copied', { isolation: 'nothing-to-copy' }, 'nothing-to-copy'],
    ['a gate asks a person', { isolation: 'asks-a-person' }, 'asks-a-person'],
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
      'what it lets the new session do is not all open to the dispatcher itself (DP-12)',
      { allow: 'unfit' },
      'allow-unfit',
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

type Outcome = Parameters<typeof settleWait>[0]
const PLAIN = { mode: 'delegate', isolation: null, stop: null } as const
const due = (state: Dispatch['state'], isAfterWord?: true): Outcome => ({
  ...PLAIN,
  state,
  delivery: { kind: 'pending', ...(isAfterWord && { isAfterWord }) },
})
const record = (delivery: object) => ({ kind: 'record', delivery })
const HOLD = { kind: 'hold' }
const ENDED = ['reported', 'failed', 'withdrawn', 'handed-off'] as const

describe('an outcome goes to the wait of the call first', () => {
  it('is due only while its delivery is pending', () => {
    expect(deliveryDue(due('reported'))).toBe(true)
    expect(deliveryDue({ ...PLAIN, delivery: null })).toBe(false)
    expect(deliveryDue({ ...PLAIN, delivery: { kind: 'delivered', to: 'result' } })).toBe(false)
  })

  it('takes no step for a dispatch whose delivery is not pending, whatever the wait answers', () => {
    for (const wait of ['delivered', 'closed', 'unreadable'] as const) {
      expect(settleWait({ ...PLAIN, state: 'started', delivery: null }, wait)).toEqual(HOLD)
      expect(
        settleWait({ ...PLAIN, state: 'reported', delivery: { kind: 'undeliverable' } }, wait),
      ).toEqual(HOLD)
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

  it('waits for the stop of a workflow that was taken back while a word of it was still to be said', () => {
    const held = { ...due('withdrawn'), mode: 'workflow', stop: 'requested' } as const
    expect(deliveryDue(held)).toBe(false)
    expect(deliveryDue({ ...held, stop: 'confirmed' })).toBe(true)
    expect(deliveryDue({ ...held, mode: 'delegate' })).toBe(true)
  })

  it('is owed as an input, whatever it is and whose, once the call was told that a word of it still comes', () => {
    for (const state of ['reported', 'failed', 'withdrawn'] as const)
      for (const mode of ['delegate', 'workflow'] as const) {
        const after = { ...due(state, true), mode }
        expect([isAfterWord(after), isAfterWord(due(state))]).toEqual([true, false])
        expect(settleWait(after, 'closed')).toEqual({ kind: 'send-input' })
      }
  })

  it('has its place only while it is still what was handed over', () => {
    const place = { kind: 'delivered', to: 'result' } as const
    const reported = { ...dispatchIn('reported'), delivery: { kind: 'pending' } as const }
    expect(deliveryPlaced(reported, 'accepted', place)).toBeNull()
    expect(deliveryPlaced(reported, 'reported', place)?.delivery).toEqual(place)
    expect(deliveryPlaced({ ...reported, delivery: place }, 'reported', place)).toBeNull()
  })

  it('a report, or that there is none, has a second place to go to when the wait is closed', () => {
    for (const state of ['reported', 'failed'] as const)
      expect(settleWait(due(state), 'closed')).toEqual({ kind: 'send-input' })
    for (const state of ['withdrawn', 'handed-off'] as const)
      expect(settleWait(due(state), 'closed')).toEqual(record({ kind: 'wait-closed' }))
  })

  it('a stopped workflow was told that nothing follows, so its failure goes nowhere', () => {
    expect(settleWait({ ...due('failed'), mode: 'workflow' }, 'closed')).toEqual(
      record({ kind: 'wait-closed' }),
    )
  })
})

describe('a report whose wait is closed is handed over at exactly one second place', () => {
  it.each([
    ['arrived', record({ kind: 'delivered', to: 'input' })],
    ['gone', record({ kind: 'undeliverable' })],
    ['unknown', HOLD],
  ] as const)('the send of it %s', (sent, step) => {
    expect(settleSend(sent)).toEqual(step)
  })
})
