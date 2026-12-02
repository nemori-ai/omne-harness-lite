import { describe, expect, it } from 'vitest'
import {
  foldLoopRecord,
  type ActionId,
  type AgentExecutionId,
  type LoopPrograms,
  type InputBatchId,
  type LoopData,
  type LoopRecordEntry,
} from '@omne-harness/agent-contract'
import {
  deciderOf,
  graphDecider,
  GraphDecider,
  outcomeOf,
  requestFor,
} from '../src/engine/graph-decider.ts'
import { OFFICIAL_GRAPH } from '../src/official-loop/graph.ts'
import { graphOf } from './graph-engine/representative.ts'

const BUDGET = { transitions: 50 }
const node = (call: number, entry: string, request: Record<string, LoopData>) =>
  ({ call, place: { shares: [], node: entry }, ask: { kind: 'node', entry, request } }) as const
const official = () => graphDecider(OFFICIAL_GRAPH, BUDGET)

const ADOPTED: LoopRecordEntry = {
  kind: 'adopted',
  adoption: { name: 'official', version: '1', startedAt: 1_700_000_000_000, seed: 7 },
}
const TOOK: LoopRecordEntry[] = [
  { kind: 'taken', call: 1, batch: 'batch-1' as InputBatchId },
  { kind: 'fed', call: 1, answer: { kind: 'inline', value: { progression: 'continue' } } },
]
const modelAt = (call: number): LoopRecordEntry => ({
  kind: 'asked',
  call,
  target: { kind: 'model', action: `loop-call-${call}` as ActionId },
  request: null,
})
function recordOf(...entries: LoopRecordEntry[]) {
  const folded = foldLoopRecord([ADOPTED, ...entries])
  if (!('ok' in folded)) throw new Error(`the record breaks ${folded.failure.rule}`)
  const answers = new Map<number, LoopData>()
  for (const entry of entries)
    if (entry.kind === 'fed' && entry.answer.kind === 'inline')
      answers.set(entry.call, entry.answer.value)
  return [folded.ok, answers] as const
}

const work = (result: unknown) => ({
  kind: 'tool',
  name: "'work'",
  exits: { result, failed: { to: 'end' }, blocked: { to: 'end' } },
})
const fanned = (join: 'settle' | 'first', result: unknown) =>
  graphOf({
    start: 'fan',
    nodes: {
      fan: {
        kind: 'map',
        over: '[1, 2]',
        join,
        body: { start: 'work', nodes: { work: work(result), end: { kind: 'return' } } },
        exits:
          join === 'settle'
            ? { done: { to: 'over' } }
            : { won: { to: 'over' }, none: { to: 'over' } },
      },
      over: { kind: 'finish', exits: { vetoed: { to: 'over', back: 'budget' } } },
    },
  })
const WORKED = { ok: true, text: 'x', data: null }

describe('what an answer the record fed amounts to for the node that asked', () => {
  it.each([
    ['take', { inputs: [], progression: null }, 'taken'],
    ['model', { ok: true, text: 'hi', actions: [] }, 'reply'],
    ['model', { ok: false, interrupted: true, text: 'x', actions: [] }, 'interrupted'],
    ['model', { ok: false, blocked: 'needs-compaction', text: 'x' }, 'needs_compaction'],
    ['model', { ok: false, blocked: 'extension', actions: [] }, 'blocked'],
    ['model', { ok: false, lost: true, text: 'x', actions: [] }, 'lost'],
    ['model', { ok: false, rejected: 'reply', text: 'x' }, 'rejected'],
    ['model', { ok: false, text: 'the model took no call', actions: [] }, 'not_taken'],
    [
      'model',
      { ok: false, text: 'the model gave no usable reply (failed)', actions: [] },
      'no_reply',
    ],
    ['model', { ok: false, failed: true, text: 'x' }, 'no_reply'],
    ['act', { outcomes: [] }, 'done'],
    ['compact', { ok: true }, 'done'],
    ['extend', {}, 'passed'],
    ['extend', { veto: 'no' }, 'vetoed'],
    ['tool', { ok: true, text: 'x', data: null }, 'result'],
    ['tool', { ok: false, text: 'x', data: null }, 'failed'],
    ['tool', { ok: false, blocked: 'admission', text: 'x' }, 'blocked'],
    ['finish', { veto: 'not yet' }, 'vetoed'],
    ['fail', { veto: 'not yet' }, 'vetoed'],
  ] as const)('reads what %s heard, %j, as %s', (entry, heard, outcome) => {
    expect(outcomeOf(entry, heard)).toBe(outcome)
  })
})

describe('the request a call of the engine is to the driver', () => {
  it.each([
    [node(1, 'take', {}), { kind: 'take', wait: false }],
    [node(1, 'take', { wait: true }), { kind: 'take', wait: true }],
    [node(2, 'model', {}), { kind: 'model' }],
    [node(3, 'act', { actions: ['a', 'b'] }), { kind: 'act', ids: ['a', 'b'] }],
    [node(4, 'compact', {}), { kind: 'compact' }],
    [
      node(5, 'tool', { name: 'read', arguments: { n: 1 } }),
      { kind: 'tool', tool: 'read', arguments: { n: 1 } },
    ],
    [
      node(6, 'extend', { point: 'ready', side: 'after', object: { a: 1 } }),
      { kind: 'extend', point: 'ready', object: { a: 1 } },
    ],
    [node(7, 'finish', {}), { kind: 'finish', reply: null }],
    [node(7, 'finish', { reply: 'bye' }), { kind: 'finish', reply: 'bye' }],
    [
      node(8, 'fail', { reason: 'no' }),
      { kind: 'fail', reason: 'no', cannotFit: false, vetoable: false },
    ],
    [
      node(8, 'fail', { reason: 'no', vetoable: true }),
      { kind: 'fail', reason: 'no', cannotFit: false, vetoable: true },
    ],
    [
      node(8, 'fail', { reason: 'big', cause: 'cannot-fit' }),
      { kind: 'fail', reason: 'big', cannotFit: true, vetoable: false },
    ],
  ] as const)('reads %j as %j', (call, request) => {
    expect(requestFor(call)).toEqual(request)
  })

  it('says why the driver has no request for what a node evaluated to, or for a withdrawal', () => {
    expect(requestFor(node(3, 'act', { actions: [] }))).toEqual(expect.any(String))
    expect(requestFor(node(8, 'fail', { reason: { veto: 'x' } }))).toEqual(expect.any(String))
    expect(
      requestFor({
        call: 4,
        place: { shares: [], node: 'work' },
        ask: { kind: 'withdraw', of: 2 },
      }),
    ).toMatch(/withdraw call 2/u)
  })
})

describe('the graph engine as the decider of a drive', () => {
  it('asks the first call of the graph when the record holds none', () => {
    expect(official().wake({ fed: [], calls: [] }, new Map())).toEqual({
      kind: 'asked',
      calls: [{ call: 1, request: { kind: 'take', wait: false } }],
    })
  })

  it('reads one answer for each answer fed since the last wake, and all of them when it starts afresh', () => {
    let read = 0
    const answers = {
      get: (call: number): LoopData => (
        (read += 1),
        call % 2 === 1 ? { progression: 'continue' } : { ok: true, text: 'x', actions: [] }
      ),
    }
    const fedTo = (count: number) => ({
      fed: Array.from({ length: count }, (_, at) => at + 1),
      calls: [],
    })
    const living = official()
    const perWake = [10, 100, 1000].map(turns => {
      for (let count = 1; count < turns * 2; count += 1) living.wake(fedTo(count), answers)
      read = 0
      living.wake(fedTo(turns * 2), answers)
      return read
    })
    expect(perWake).toEqual([1, 1, 1])

    const afresh = [10, 100, 1000].map(turns => {
      read = 0
      official().wake(fedTo(turns * 2), answers)
      return read
    })
    expect(afresh).toEqual([20, 200, 2000])
  })

  it('says the record answers a call the graph never asked', () => {
    expect(official().wake({ fed: [3], calls: [] }, new Map([[3, null]]))).toEqual({
      kind: 'diverged',
      call: 3,
      reason: 'the record answers a call not asked',
    })
  })

  it('asks a failure at the next call when an expression cannot be evaluated, naming the node, the exit and the expression', () => {
    const woke = official().wake(
      { fed: [1], calls: [] },
      new Map<number, LoopData>([[1, 'not an object']]),
    )

    expect(woke).toMatchObject({
      kind: 'asked',
      calls: [
        { call: 1 },
        {
          call: 2,
          request: {
            kind: 'fail',
            cannotFit: false,
            vetoable: false,
            reason: expect.stringMatching(/^take: taken: answer\.progression: /u),
          },
        },
      ],
    })
  })

  it('answers that the wake exceeded its transitions, and which limit that is', () => {
    const spinning = graphOf({
      start: 'spin',
      nodes: {
        spin: {
          kind: 'choice',
          exits: { evaluated: [{ when: 'true', to: 'spin', back: 'budget' }, { to: 'end' }] },
        },
        end: { kind: 'fail', reason: "'over'" },
      },
    })

    expect(new GraphDecider(spinning, BUDGET).wake({ fed: [], calls: [] }, new Map())).toEqual({
      kind: 'exceeded',
      diagnostic: 'more than 50 transitions without a call',
    })
  })

  it('asks only the calls beyond the record, and waits when the record holds them all', () => {
    expect(official().wake(...recordOf(...TOOK))).toEqual({
      kind: 'asked',
      calls: [{ call: 2, request: { kind: 'model' } }],
    })
    expect(official().wake(...recordOf(...TOOK, modelAt(2)))).toEqual({ kind: 'waiting' })
  })

  it('asks across the wakes of one drive what a decider started afresh asks of the same record', () => {
    const living = official()

    expect(living.wake(...recordOf())).toMatchObject({ calls: [{ call: 1 }] })
    expect(living.wake(...recordOf(...TOOK))).toEqual({
      kind: 'asked',
      calls: [{ call: 2, request: { kind: 'model' } }],
    })
    expect(living.wake(...recordOf(...TOOK, modelAt(2)))).toEqual({ kind: 'waiting' })
  })

  it('says where the record holds another call than the graph asks, also for a call it asked before the record held it', () => {
    const diverged = {
      kind: 'diverged',
      call: 1,
      reason: 'the record has asked model, not take()',
    }
    expect(official().wake(...recordOf(modelAt(1)))).toEqual(diverged)

    const living = official()
    living.wake(...recordOf())
    expect(living.wake(...recordOf(modelAt(1)))).toEqual(diverged)
  })

  it('says the record answers a call with an outcome its node does not have', () => {
    const after = graphOf({
      start: 'seen',
      nodes: {
        seen: {
          kind: 'extend',
          point: 'seen',
          side: 'after',
          object: 'null',
          exits: { passed: { to: 'over' } },
        },
        over: { kind: 'finish', exits: { vetoed: { to: 'over', back: 'budget' } } },
      },
    })
    const fed = new Map<number, LoopData>([[1, { veto: 'no' }]])

    expect(new GraphDecider(after, BUDGET).wake({ fed: [1], calls: [] }, fed)).toEqual({
      kind: 'diverged',
      call: 1,
      reason: 'seen has no outcome "vetoed"',
    })
  })

  it('still asks the failure when the record fed more answers after the one that could not be evaluated', () => {
    const decider = new GraphDecider(
      fanned('settle', [{ when: 'answer.data.n > 0', to: 'end' }, { to: 'end' }]),
      BUDGET,
    )
    const fed = new Map<number, LoopData>([
      [1, WORKED],
      [2, WORKED],
    ])

    expect(decider.wake({ fed: [1, 2], calls: [] }, fed)).toMatchObject({
      kind: 'asked',
      calls: [
        { call: 1, request: { kind: 'tool' } },
        { call: 2, request: { kind: 'tool' } },
        {
          call: 3,
          request: {
            kind: 'fail',
            reason: expect.stringMatching(/^work: result: answer\.data\.n > 0: /u),
          },
        },
      ],
    })
  })

  it('names the node and the expression alone when what failed to evaluate is a field of the request', () => {
    const dividing = graphOf({
      start: 'work',
      nodes: {
        work: { ...work({ to: 'over' }), arguments: '1 / 0' },
        end: { kind: 'fail', reason: "'ended'" },
        over: { kind: 'finish', exits: { vetoed: { to: 'over', back: 'budget' } } },
      },
    })

    expect(new GraphDecider(dividing, BUDGET).wake({ fed: [], calls: [] }, new Map())).toEqual({
      kind: 'asked',
      calls: [
        {
          call: 1,
          request: {
            kind: 'fail',
            cannotFit: false,
            vetoable: false,
            reason: expect.stringMatching(/^work: 1 \/ 0: /u),
          },
        },
      ],
    })
  })

  it('says it cannot follow a graph that withdraws a call, at that call', () => {
    const racing = new GraphDecider(fanned('first', { to: 'end' }), BUDGET)

    expect(racing.wake({ fed: [1], calls: [] }, new Map<number, LoopData>([[1, WORKED]]))).toEqual({
      kind: 'diverged',
      call: 3,
      reason: 'the driver cannot withdraw call 2 for a loop yet',
    })
  })

  it('refuses a graph that does not pass its check, saying each thing the check found', () => {
    const twice = { start: 'nowhere', nodes: { end: { kind: 'finish', exits: {} } } }

    expect(() => graphDecider(twice, BUDGET)).toThrow(
      new TypeError(
        'the loop\'s graph does not pass its check: the start "nowhere" is not a node; the nodes are end; end: vetoed: there is no exit for "vetoed"; end\'s outcomes are vetoed',
      ),
    )
  })
})

describe('how a drive wakes the decider of its loop', () => {
  const asking = (view = recordOf()[0]) => ({
    principal: 'p',
    tenant: 't' as never,
    execution: 'exec-1' as AgentExecutionId,
    view,
    answers: new Map<number, LoopData>(),
  })
  const loop = { name: 'l', summary: 's', description: 'd', source: 'the script', points: [] }
  const noPrograms = {
    run: () => {
      throw new Error('a loop written as a graph ran as a script')
    },
  } as unknown as LoopPrograms<string>

  it('wakes the graph engine for a loop written as a graph, within the transitions it is given', async () => {
    const official = deciderOf({ ...loop, graph: OFFICIAL_GRAPH }, noPrograms, 50)
    expect(await official(asking())).toEqual({
      ok: { kind: 'asked', calls: [{ call: 1, request: { kind: 'take', wait: false } }] },
    })

    const spin = {
      kind: 'choice',
      exits: { evaluated: [{ when: 'true', to: 'spin', back: 'budget' }, { to: 'end' }] },
    }
    const spinning = { start: 'spin', nodes: { spin, end: { kind: 'fail', reason: "'over'" } } }
    expect(await deciderOf({ ...loop, graph: spinning }, noPrograms, 7)(asking())).toEqual({
      ok: { kind: 'exceeded', diagnostic: 'more than 7 transitions without a call' },
    })
  })

  it('runs the script of a loop that has no graph, with the access and the record it is asked with', async () => {
    const ran: unknown[] = []
    const failure = { kind: 'unavailable', owner: 'programs', diagnostic: 'down' } as const
    const programs = {
      run: async (input: Readonly<{ source: string; execution: string; principal: string }>) => {
        ran.push([input.source, input.execution, input.principal])
        return { failure }
      },
    } as unknown as LoopPrograms<string>

    expect(await deciderOf(loop, programs, 50)(asking())).toEqual({ failure })
    expect(ran).toEqual([['the script', 'exec-1', 'p']])
  })
})
