import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { differs } from '../src/engine/loop-request.ts'
import {
  foldLoopRecord,
  type ActionId,
  type ExecutionRevision,
  type InputBatchId,
  type LoopData,
  type LoopRecordEntry,
} from '@omne-harness/agent-contract'
import { straightLoop } from '@omne-harness/agent-contract/testing'
import { graphDecider, GraphDecider, outcomeOf, requestFor } from '../src/engine/graph-decider.ts'
import { OFFICIAL_GRAPH } from '../src/official-loop/graph.ts'
import { graphOf } from './graph-engine/representative.ts'

const BUDGET = { transitions: 50 }
const AT = 'revision-1' as ExecutionRevision
const node = (call: number, entry: string, request: Record<string, LoopData>) =>
  ({ call, place: { shares: [], node: entry }, ask: { kind: 'node', entry, request } }) as const
const official = () => graphDecider(OFFICIAL_GRAPH, BUDGET, 'attended')

const ADOPTED: LoopRecordEntry = {
  kind: 'adopted',
  adoption: { name: 'official', version: '1', attendance: 'attended', closing: 'custody' },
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
  return [{ ...folded.ok, revision: AT }, answers] as const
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
    ['take', { unreachable: true }, 'unreachable'],
    ['runtime_context', { values: { b: 1 }, missing: [] }, 'read'],
    ['runtime_context', { values: {}, missing: [{ block: 'b', cause: 'no-value' }] }, 'read'],
    ['runtime_context', { refused: 'unauthorized' }, 'refused'],
    ['runtime_context', { unavailable: 'eligibility-unknown' }, 'unavailable'],
    ['media', { ok: true, data: { as: 'text', text: 'x' } }, 'result'],
    ['media', { ok: false, text: 'invalid-reference' }, 'failed'],
    ['media', { ok: false, blocked: 'assembly', text: 'x' }, 'blocked'],
    ['live_open', { ok: true, call: 'c-1' }, 'opened'],
    ['live_open', { ok: false, failed: true, text: 'x' }, 'failed'],
    ['live_open', { ok: false, blocked: 'admission', text: 'x' }, 'blocked'],
    ['live_say', { taken: true }, 'taken'],
    ['live_say', { seen: 'accepted' }, 'seen'],
    ['live_say', { refused: 'closing' }, 'refused'],
    ['live_say', { unavailable: 'not-in-this-process' }, 'unavailable'],
    ['live_end', { requested: true }, 'requested'],
    ['live_end', { settled: { kind: 'none' } }, 'settled'],
    ['live_end', { unavailable: 'not-open' }, 'unavailable'],
    ...(
      [
        ['selected', 'selected'],
        ['unchanged', 'selected'],
        ['cleared', 'selected'],
        ['refused', 'refused'],
        ['unfit', 'refused'],
        ['not-permitted', 'refused'],
        ['unavailable', 'unavailable'],
        ['unknown', 'unknown'],
      ] as const
    ).map(
      ([outcome, end]) =>
        [
          'select_loop',
          { ok: true, text: 'x', data: { outcome, loop: 'a', detail: null } },
          end,
        ] as const,
    ),
    ['select_loop', { ok: false, blocked: 'tool-requests', text: 'x' }, 'blocked'],
    ['select_loop', { ok: false, text: 'executor', data: null }, 'unknown'],
    [
      'select_loop',
      { ok: true, text: 'done Loops use loop=a changed=true', data: null },
      'unknown',
    ],
    ['tool', { backgrounded: { call: 'tcall_1' } }, 'backgrounded'],
    ['agent', { backgrounded: { call: 'tcall_2' } }, 'backgrounded'],
    ['model', { ok: true, text: 'hi', actions: [] }, 'reply'],
    [
      'model',
      { ok: true, truncated: true, source: 'output-budget', dropped: [], text: 'hi', actions: [] },
      'truncated',
    ],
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
    ['agent', { ok: true, text: 'x', data: { report: 'done' } }, 'report'],
    ['agent', { ok: false, text: 'x', data: null }, 'failed'],
    ['agent', { ok: false, withdrawn: true, text: 'x', data: null }, 'withdrawn'],
    ['agent', { ok: false, blocked: 'admission', text: 'x' }, 'blocked'],
    ['workflow', { ok: true, text: 'x', data: { report: 'done' } }, 'result'],
    ['workflow', { ok: false, text: 'x', data: null }, 'failed'],
    ['workflow', { ok: false, withdrawn: true, text: 'x', data: null }, 'withdrawn'],
    ['workflow', { ok: false, blocked: 'admission', text: 'x' }, 'blocked'],
    ['workflow', { backgrounded: { call: 'tcall_3' } }, 'backgrounded'],
    ['code', { ok: true, text: 'x', data: { n: 42 } }, 'result'],
    ['code', { ok: false, text: 'x', data: null }, 'failed'],
    ['code', { ok: false, blocked: 'definition', text: 'x' }, 'blocked'],
    ['chat', { ok: true, text: 'hi', limit: false }, 'reply'],
    ['chat', { ok: false, failed: true, text: 'x' }, 'failed'],
    ['chat', { ok: true, text: '{"n":1}', value: { n: 1 }, limit: false }, 'reply'],
    ['chat', { ok: false, failed: true, unfit: true, text: 'x' }, 'failed'],
    ['chat', { ok: false, blocked: 'admission', text: 'x' }, 'blocked'],
    ['generate', { ok: true, products: [] }, 'made'],
    ['embed', { ok: true, closest: [] }, 'placed'],
    ['embed', { ok: false, failed: true, text: 'x' }, 'failed'],
    ['rerank', { ok: true, ranking: [] }, 'ranked'],
    ['rerank', { ok: false, blocked: 'admission', text: 'x' }, 'blocked'],
    ['generate', { ok: false, failed: true, text: 'x' }, 'failed'],
    ['generate', { ok: false, blocked: 'admission', text: 'x' }, 'blocked'],
    ['decide', { ok: true, choice: 'keep' }, 'keep'],
    ['decide', { ok: true, choice: 'drop', confidence: 0.9 }, 'drop'],
    ['decide', { ok: false, refused: true, text: 'x' }, 'refused'],
    ['decide', { ok: false, failed: true, text: 'x' }, 'failed'],
    ['decide', { ok: true, choice: 7 }, 'failed'],
    ['decide', { ok: false, blocked: 'admission', text: 'x' }, 'blocked'],
    ['finish', { veto: 'not yet' }, 'vetoed'],
    ['fail', { veto: 'not yet' }, 'vetoed'],
  ] as const)('reads what %s heard, %j, as %s', (entry, heard, outcome) => {
    expect(outcomeOf(entry, heard)).toBe(outcome)
  })
})

describe('the request a call of the engine is to the driver', () => {
  it.each([
    [node(1, 'take', {}), { kind: 'take', wait: null, most: null }],
    [node(1, 'take', { wait: true }), { kind: 'take', wait: 'person', most: null }],
    // Waiting for named sources and taking at most a few are written in the node; neither waits for a person.
    [
      node(1, 'take', { wait: ['session.background-outcome'], most: 2 }),
      { kind: 'take', wait: { sources: ['session.background-outcome'] }, most: 2 },
    ],
    // A node that does not wait for its call says so; the field is the node's, not an argument of the call.
    [
      node(5, 'tool', { name: 'build', arguments: { n: 1 }, detach: true }),
      { kind: 'tool', tool: 'build', arguments: { n: 1 }, detach: true },
    ],
    [
      node(7, 'agent', { agent: 'coder', instruction: 'fix it', detach: true }),
      {
        kind: 'tool',
        tool: 'Agents',
        detach: true,
        arguments: {
          command: 'dispatch',
          intent: 'delegate to coder',
          params: { mode: 'delegate', agent: 'coder', instruction: 'fix it' },
        },
      },
    ],
    [node(2, 'model', {}), { kind: 'model', asked: {} }],
    [node(2, 'model', { model: 'm-2' }), { kind: 'model', asked: { model: 'm-2' } }],
    [
      node(2, 'model', { model: null, reasoningEffort: 'low', maxOutputTokens: 900 }),
      { kind: 'model', asked: { reasoningEffort: 'low', maxOutputTokens: 900 } },
    ],
    [node(3, 'act', { actions: ['a', 'b'] }), { kind: 'act', ids: ['a', 'b'] }],
    [node(4, 'compact', {}), { kind: 'compact' }],
    [
      node(5, 'tool', { name: 'read', arguments: { n: 1 } }),
      { kind: 'tool', tool: 'read', arguments: { n: 1 }, detach: false },
    ],
    [
      node(6, 'extend', { point: 'ready', side: 'after', object: { a: 1 } }),
      { kind: 'extend', point: 'ready', object: { a: 1 } },
    ],
    [
      node(5, 'tool', { name: 'read' }),
      { kind: 'tool', tool: 'read', arguments: null, detach: false },
    ],
    // A workflow node is one call of the tool DynamicWorkflow: a run by name, with an intent as background calls need.
    [
      node(8, 'workflow', { name: 'triage', input: 'the eight items' }),
      {
        kind: 'tool',
        tool: 'DynamicWorkflow',
        detach: false,
        arguments: {
          command: 'run',
          intent: 'run workflow triage',
          params: { name: 'triage', input: 'the eight items' },
        },
      },
    ],
    [
      node(8, 'workflow', { name: 'triage', input: 'the eight items', detach: true }),
      {
        kind: 'tool',
        tool: 'DynamicWorkflow',
        detach: true,
        arguments: {
          command: 'run',
          intent: 'run workflow triage',
          params: { name: 'triage', input: 'the eight items' },
        },
      },
    ],
    // An agent node is one call of the tool Agents: a delegated dispatch, with an intent as background calls need.
    [
      node(7, 'agent', { agent: 'coder', instruction: 'fix it' }),
      {
        kind: 'tool',
        tool: 'Agents',
        detach: false,
        arguments: {
          command: 'dispatch',
          intent: 'delegate to coder',
          params: { mode: 'delegate', agent: 'coder', instruction: 'fix it' },
        },
      },
    ],
    [
      node(7, 'agent', {
        agent: 'coder',
        instruction: 'fix it',
        loop: 'plan-act',
        expectation: 'a diff',
        shape: {
          type: 'object',
          properties: { n: { type: 'integer' } },
          required: ['n'],
          additionalProperties: false,
        },
      }),
      {
        kind: 'tool',
        tool: 'Agents',
        detach: false,
        arguments: {
          command: 'dispatch',
          intent: 'delegate to coder',
          params: {
            mode: 'delegate',
            agent: 'coder',
            instruction: 'fix it',
            loop: 'plan-act',
            expectation: 'a diff',
            shape: {
              type: 'object',
              properties: { n: { type: 'integer' } },
              required: ['n'],
              additionalProperties: false,
            },
          },
        },
      },
    ],
    // A code node is one call of the tool Code: the program as written, the input as it came out.
    [
      node(5, 'code', { program: 'return input.n * 2', input: { n: 21 } }),
      {
        kind: 'tool',
        tool: 'Code',
        detach: false,
        arguments: {
          command: 'execute',
          intent: 'run the program of a code node',
          code: 'return input.n * 2',
          input: { n: 21 },
        },
      },
    ],
    [
      node(5, 'code', { program: 'return 1' }),
      {
        kind: 'tool',
        tool: 'Code',
        detach: false,
        arguments: {
          command: 'execute',
          intent: 'run the program of a code node',
          code: 'return 1',
        },
      },
    ],
    [
      node(5, 'code', { program: 'return input', input: null }),
      {
        kind: 'tool',
        tool: 'Code',
        detach: false,
        arguments: {
          command: 'execute',
          intent: 'run the program of a code node',
          code: 'return input',
          input: null,
        },
      },
    ],
    [node(6, 'extend', { point: 'ready' }), { kind: 'extend', point: 'ready', object: null }],
    // A node that calls a model by its name hands on its fields as they came out, under its command.
    [
      node(5, 'chat', { model: 'm-1', prompt: 'say hi', system: 'be brief' }),
      {
        kind: 'named',
        command: 'chat',
        fields: { model: 'm-1', prompt: 'say hi', system: 'be brief' },
      },
    ],
    [
      node(5, 'decide', {
        model: 'd-1',
        state: { line: 1 },
        options: { keep: 'worth it', drop: null },
      }),
      {
        kind: 'named',
        command: 'decide',
        fields: { model: 'd-1', state: { line: 1 }, options: { keep: 'worth it', drop: null } },
      },
    ],
    [
      node(5, 'decide', {
        name: 'exchange',
        state: { line: 1 },
        instructions: 'Closed?',
        options: { keep: 'worth it', drop: null },
        questions: { hang_now: { type: 'noul', instructions: 'True when closed.' } },
      }),
      {
        kind: 'named',
        command: 'decide',
        fields: {
          name: 'exchange',
          state: { line: 1 },
          instructions: 'Closed?',
          options: { keep: 'worth it', drop: null },
          questions: { hang_now: { type: 'noul', instructions: 'True when closed.' } },
        },
      },
    ],
    [
      node(5, 'generate', { model: 'g-1', parameters: { prompt: 'a cat' } }),
      {
        kind: 'named',
        command: 'generate',
        fields: { model: 'g-1', parameters: { prompt: 'a cat' } },
      },
    ],
    [
      node(5, 'embed', { model: 'e-1', items: ['a', 'b'] }),
      { kind: 'named', command: 'embed', fields: { model: 'e-1', items: ['a', 'b'] } },
    ],
    [
      node(5, 'rerank', { model: 'r-1', query: 'q', documents: ['a'] }),
      {
        kind: 'named',
        command: 'rerank',
        fields: { model: 'r-1', query: 'q', documents: ['a'] },
      },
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
    expect(requestFor(call)).toStrictEqual(request)
  })

  it("asks a failure that names the node for what the driver cannot make a request of; a withdrawal is the driver's to make", () => {
    const failure = (reason: string) => ({
      kind: 'fail',
      reason,
      cannotFit: false,
      vetoable: false,
    })
    expect(requestFor(node(3, 'act', { actions: [] }))).toEqual(
      failure('act: actions is not the ids of the actions one model reply proposed'),
    )
    expect(requestFor(node(8, 'fail', { reason: { veto: 'x' } }))).toEqual(
      failure('fail: reason is not text, or cause is not cannot-fit'),
    )
    const refused = [
      ['act', { actions: 'a' }, 'actions is not the ids of the actions one model reply proposed'],
      [
        'act',
        { actions: ['a', 1] },
        'actions is not the ids of the actions one model reply proposed',
      ],
      ['tool', { name: 7 }, 'name is not the name of a tool'],
      ['tool', { name: '' }, 'name is not the name of a tool'],
      ['code', { program: 7 }, 'program is not the text of a program'],
      ['code', { program: '' }, 'program is not the text of a program'],
      ['code', {}, 'program is not the text of a program'],
      ['model', { model: '' }, 'model is not the name of a model'],
      [
        'workflow',
        { name: '', input: 'x' },
        'name is not the name of a workflow definition, or input is not text',
      ],
      [
        'workflow',
        { name: 7, input: 'x' },
        'name is not the name of a workflow definition, or input is not text',
      ],
      [
        'workflow',
        { name: 'triage', input: 7 },
        'name is not the name of a workflow definition, or input is not text',
      ],
      [
        'agent',
        { agent: '', instruction: 'x' },
        'agent is not the name of an agent definition, or instruction is not text',
      ],
      [
        'agent',
        { instruction: 'x' },
        'agent is not the name of an agent definition, or instruction is not text',
      ],
      [
        'agent',
        { agent: 'coder', instruction: 7 },
        'agent is not the name of an agent definition, or instruction is not text',
      ],
      ['model', { model: 7 }, 'model is not the name of a model'],
      [
        'model',
        { maxOutputTokens: 0 },
        'maxOutputTokens is not what a model takes: Too small: expected number to be >=1',
      ],
      ['chat', { model: '', prompt: 'hi' }, 'model is not the name of a model'],
      ['chat', { model: 7, prompt: 'hi' }, 'model is not the name of a model'],
      ['chat', { model: 'm-1', prompt: { text: 'hi' } }, 'prompt is not text'],
      [
        'decide',
        { model: '', state: 's', options: { a: null, b: null } },
        'model is not the name of a model',
      ],
      [
        'decide',
        { name: 'Bad-Name', state: 's', options: { a: null, b: null } },
        'name is not a question name',
      ],
      [
        'decide',
        { questions: {}, state: 's', options: { a: null, b: null } },
        'questions is not a mapping of question names to typed questions',
      ],
      [
        'decide',
        { questions: { choice: { type: 'noul' } }, state: 's', options: { a: null, b: null } },
        'questions cannot also use the question name "choice"',
      ],
      [
        'generate',
        { model: 'g-1', parameters: 'a cat' },
        'parameters is not a mapping of names to values',
      ],
      ['generate', { model: null, parameters: {} }, 'model is not the name of a model'],
      ['embed', { model: 'e-1', items: 'a' }, 'items is not a list'],
      ['embed', { items: ['a'] }, 'model is not the name of a model'],
      ['rerank', { model: 'r-1', query: null, documents: ['a'] }, 'query is not given'],
      ['rerank', { model: 'r-1', query: 'q', documents: 'a' }, 'documents is not a list'],
      ['rerank', { query: 'q', documents: ['a'] }, 'model is not the name of a model'],
      ['extend', { point: null }, 'point is not the name of a point'],
      ['finish', { reply: 7 }, 'reply is not text'],
      ['fail', { reason: 'no', cause: 'other' }, 'reason is not text, or cause is not cannot-fit'],
      ['sleep', {}, 'sleep is not a call a loop can make'],
    ] as const
    for (const [entry, fields, reason] of refused)
      expect(requestFor(node(9, entry, fields)), entry).toEqual(failure(`${entry}: ${reason}`))
    const withdrawal = {
      call: 4,
      place: { shares: [], node: 'work' },
      ask: { kind: 'withdraw', of: 2 },
    } as const
    expect(requestFor(withdrawal)).toEqual({ kind: 'withdraw', of: 2 })
  })
})

describe('where a drive stands on the calls its nodes do not wait for (C209)', () => {
  const graph = {
    start: 'take',
    nodes: {
      take: { kind: 'take', exits: { taken: { to: 'build' } } },
      build: {
        kind: 'tool',
        name: "'build'",
        detach: true,
        exits: { backgrounded: { to: 'collect' }, failed: { to: 'end' }, blocked: { to: 'end' } },
      },
      collect: {
        kind: 'take',
        wait: ['outcomes'],
        exits: { taken: { to: 'end' }, unreachable: { to: 'end' } },
      },
      end: { kind: 'finish', exits: { vetoed: { to: 'end', back: 'budget' } } },
    },
  } as LoopData
  const outcome = (call: string) => ({
    source: 'outcomes',
    background: { call, ended: 'completed' },
  })
  const answers = new Map<number, LoopData>([
    [1, { inputs: [], progression: 'continue' }],
    [2, { backgrounded: { call: 'ref-1' } }],
    [
      3,
      {
        inputs: [{ id: 'bg', text: 'done', ...outcome('ref-1'), media: [] }],
        progression: 'continue',
      },
    ],
  ])
  const fed = (count: number) => ({ revision: AT, fed: [1, 2, 3].slice(0, count), calls: [] })

  it('stands on the node with the reference of its call until a take hands the outcome of that call', () => {
    const decider = graphDecider(graph, BUDGET, 'attended')
    decider.wake(fed(1), answers)
    expect(decider.standing()?.detached).toEqual([])
    decider.wake(fed(2), answers)
    expect(decider.standing()?.detached).toEqual([{ node: 'build', call: 2, reference: 'ref-1' }])
    expect(decider.standing()?.root).toMatchObject({ node: 'collect' })
    decider.wake(fed(3), answers)
    expect(decider.standing()?.detached).toEqual([])
  })

  it('names the session a backgrounded call was dispatched to, and its node by the path in the body it runs in (C407)', () => {
    const fanning = {
      start: 'take',
      nodes: {
        take: { kind: 'take', exits: { taken: { to: 'fan' } } },
        fan: {
          kind: 'map',
          over: '[1]',
          join: 'settle',
          limit: null,
          body: {
            start: 'ask',
            vars: {},
            nodes: {
              ask: {
                kind: 'agent',
                agent: "'helper'",
                instruction: "'look'",
                detach: true,
                exits: {
                  backgrounded: { to: 'kept' },
                  failed: { to: 'kept' },
                  blocked: { to: 'kept' },
                },
              },
              kept: { kind: 'return', value: 'item' },
            },
          },
          exits: { done: { to: 'end' } },
        },
        end: { kind: 'finish', exits: { vetoed: { to: 'end', back: 'budget' } } },
      },
    } as LoopData
    const dispatched = new Map<number, LoopData>([
      [1, { inputs: [], progression: 'continue' }],
      [2, { backgrounded: { dispatch: 'dsp_1', session: 'ses_child', call: 'ref-1' } }],
    ])
    const decider = graphDecider(fanning, BUDGET, 'attended')
    decider.wake({ revision: AT, fed: [1, 2], calls: [] }, dispatched)
    expect(decider.standing()?.detached).toEqual([
      { node: 'fan/ask', call: 2, reference: 'ref-1', session: 'ses_child' },
    ])
    const other = graphDecider(fanning, BUDGET, 'attended')
    other.wake(
      { revision: AT, fed: [1, 2], calls: [] },
      new Map([...dispatched, [2, { backgrounded: { call: 'ref-2' } }]]),
    )
    const [only] = other.standing()?.detached ?? []
    expect(only).toMatchObject({ node: 'fan/ask', reference: 'ref-2' })
    expect(only).not.toHaveProperty('session')
  })
  it('stands on the act stop for a call the model proposed that went to the background, named by its session, until its outcome comes back as an input (C407)', () => {
    const acted = new Map<number, LoopData>([
      [1, { inputs: [], progression: 'continue' }],
      [2, { ok: true, text: '', actions: [{ id: 'call-a' }, { id: 'call-b' }] }],
      [
        3,
        {
          outcomes: [
            {
              id: 'call-a',
              kind: 'background',
              ok: true,
              text: 'started',
              call: 'ref-9',
              session: 'ses_c',
            },
            { id: 'call-b', kind: 'result', ok: true, text: 'read' },
          ],
        },
      ],
      [
        4,
        {
          inputs: [{ id: 'bg', text: 'done', ...outcome('ref-9'), media: [] }],
          progression: 'continue',
        },
      ],
    ])
    const decider = official()
    decider.wake({ revision: AT, fed: [1, 2, 3], calls: [] }, acted)
    expect(decider.standing()?.detached).toEqual([
      { node: 'act', call: 3, reference: 'ref-9', session: 'ses_c' },
    ])
    decider.wake({ revision: AT, fed: [1, 2, 3, 4], calls: [] }, acted)
    expect(decider.standing()?.detached).toEqual([])
  })
})

describe('the standing an execution ends with (C311)', () => {
  const take = new Map<number, LoopData>([[1, { inputs: [], progression: 'continue' }]])
  const taken = (decider: GraphDecider) =>
    decider
      .standingAfter({ revision: AT, fed: [1], calls: [] }, take)
      .exits.find(({ node, exit }) => node === 'take' && exit === 'taken')?.times

  it('is that of the whole record: answers the decider was not yet woken to are counted, and none twice', () => {
    expect(taken(official())).toBe(1)
    const woken = official()
    woken.wake({ revision: AT, fed: [1], calls: [] }, take)
    expect(taken(woken)).toBe(1)
  })

  it('names the node of each call it asked, and no node of a call it has not asked yet', () => {
    const decider = official()
    expect(decider.nodeOf(1)).toBe('take')
    expect(decider.nodeOf(2)).toBeNull()
    decider.wake({ revision: AT, fed: [1], calls: [] }, take)
    expect(decider.nodeOf(2)).toBe('model')
  })

  it('is folded from the whole record however far the decider lags behind it; the standing it lagged at is not it', () => {
    const conversing = {
      get: (call: number): LoopData =>
        call % 2 === 1 ? { progression: 'continue' } : { ok: true, text: 'x', actions: [] },
    }
    const fedTo = (count: number) => ({
      revision: AT,
      fed: Array.from({ length: count }, (_, at) => at + 1),
      calls: [],
    })
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 20 }), fc.nat(), (turns, lag) => {
        const calls = turns * 2
        const woken = lag % (calls + 1)
        const lagging = official()
        lagging.wake(fedTo(woken), conversing)
        const stale = official().standingAfter(fedTo(woken), conversing)
        const ended = lagging.standingAfter(fedTo(calls), conversing)
        expect(ended.exits).toContainEqual({
          node: 'take',
          exit: 'taken',
          to: 'model',
          times: turns,
        })
        expect(ended).toEqual(official().standingAfter(fedTo(calls), conversing))
        if (woken < calls) expect(ended).not.toEqual(stale)
      }),
      { seed: 20261206, numRuns: 100 },
    )
  })
})

describe('the graph engine as the decider of a drive', () => {
  it('asks the first call of the graph when the record holds none', () => {
    expect(official().wake({ revision: AT, fed: [], calls: [] }, new Map())).toEqual({
      kind: 'asked',
      calls: [{ call: 1, request: { kind: 'take', wait: null, most: null } }],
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
      revision: AT,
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
    expect(official().wake({ revision: AT, fed: [3], calls: [] }, new Map([[3, null]]))).toEqual({
      kind: 'diverged',
      call: 3,
      reason: 'the record answers a call not asked',
    })
  })

  it('asks a failure at the next call when an expression cannot be evaluated, naming the node, the exit and the expression', () => {
    const woke = official().wake(
      { revision: AT, fed: [1], calls: [] },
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

    expect(
      new GraphDecider(spinning, BUDGET).wake({ revision: AT, fed: [], calls: [] }, new Map()),
    ).toEqual({
      kind: 'exceeded',
      diagnostic: 'more than 50 transitions without a call',
    })
  })

  it('asks only the calls beyond the record, and waits when the record holds them all', () => {
    expect(official().wake(...recordOf(...TOOK))).toEqual({
      kind: 'asked',
      calls: [{ call: 2, request: { kind: 'model', asked: {} } }],
    })
    expect(official().wake(...recordOf(...TOOK, modelAt(2)))).toEqual({ kind: 'waiting' })
  })

  it('asks across the wakes of one drive what a decider started afresh asks of the same record', () => {
    const living = official()

    expect(living.wake(...recordOf())).toMatchObject({ calls: [{ call: 1 }] })
    expect(living.wake(...recordOf(...TOOK))).toEqual({
      kind: 'asked',
      calls: [{ call: 2, request: { kind: 'model', asked: {} } }],
    })
    expect(living.wake(...recordOf(...TOOK, modelAt(2)))).toEqual({ kind: 'waiting' })
  })

  it('walks the graph derived for an execution nobody attends: where the attended one waits for a person, it goes on by the exit for nobody (D1)', () => {
    const answer = { ok: false, blocked: 'extension', actions: [] }
    const target = { kind: 'model', action: 'loop-call-2' as ActionId } as const
    const refused: LoopRecordEntry = {
      kind: 'blocked',
      call: 2,
      target,
      by: 'admission',
      reason: 'denied',
    }
    const blocked: LoopRecordEntry[] = [
      ...TOOK,
      modelAt(2),
      refused,
      { kind: 'fed', call: 2, answer: { kind: 'inline', value: answer } },
    ]
    expect(official().wake(...recordOf(...blocked))).toEqual({
      kind: 'asked',
      calls: [{ call: 3, request: { kind: 'take', wait: 'person', most: null } }],
    })
    const alone = graphDecider(OFFICIAL_GRAPH, BUDGET, 'unattended')
    const reason = 'the model call was blocked and there is nobody to wait for'
    expect(alone.wake(...recordOf(...blocked))).toEqual({
      kind: 'asked',
      calls: [{ call: 3, request: { kind: 'fail', reason, cannotFit: false, vetoable: false } }],
    })
  })

  it('says where the record holds another call than the graph asks, also for a call it asked before the record held it', () => {
    const diverged = {
      kind: 'diverged',
      call: 1,
      reason: 'the record has asked model, not a take',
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

    expect(
      new GraphDecider(after, BUDGET).wake({ revision: AT, fed: [1], calls: [] }, fed),
    ).toEqual({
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

    expect(decider.wake({ revision: AT, fed: [1, 2], calls: [] }, fed)).toMatchObject({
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

    expect(
      new GraphDecider(dividing, BUDGET).wake({ revision: AT, fed: [], calls: [] }, new Map()),
    ).toEqual({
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

  it('asks the driver to withdraw the loser at a call of its own', () => {
    const racing = new GraphDecider(fanned('first', { to: 'end' }), BUDGET)

    expect(
      racing.wake({ revision: AT, fed: [1], calls: [] }, new Map<number, LoopData>([[1, WORKED]])),
    ).toMatchObject({
      kind: 'asked',
      calls: [
        { call: 1 },
        { call: 2 },
        {
          call: 3,
          request: { kind: 'withdraw', of: 2 },
        },
      ],
    })
  })

  it('refuses a graph that does not pass its check, saying each thing the check found', () => {
    const twice = { start: 'nowhere', nodes: { end: { kind: 'finish', exits: {} } } }

    expect(() => graphDecider(twice, BUDGET, 'attended')).toThrow(
      new TypeError(
        'the loop\'s graph does not pass its check: the start "nowhere" is not a node; the nodes are end; end: vetoed: there is no exit for "vetoed"; end\'s outcomes are vetoed',
      ),
    )
  })
})

describe('the decider a drive builds on the graph of its loop', () => {
  const nothing = new Map<number, LoopData>()

  it('asks the first call of the graph, and stops within the transitions it is given', () => {
    const within = graphDecider(OFFICIAL_GRAPH, { transitions: 50 }, 'attended')
    expect(within.wake(recordOf()[0], nothing)).toEqual({
      kind: 'asked',
      calls: [{ call: 1, request: { kind: 'take', wait: null, most: null } }],
    })

    const spin = {
      kind: 'choice',
      exits: { evaluated: [{ when: 'true', to: 'spin', back: 'budget' }, { to: 'end' }] },
    }
    const spinning = { start: 'spin', nodes: { spin, end: { kind: 'fail', reason: "'over'" } } }
    const round = graphDecider(spinning, { transitions: 7 }, 'attended')
    expect(round.wake(recordOf()[0], nothing)).toEqual({
      kind: 'exceeded',
      diagnostic: 'more than 7 transitions without a call',
    })
  })
})

describe('the decider against a record of the calls it asked', () => {
  const kept = { to: 'end', set: { read: 'answer' } }
  const reader = graphOf({
    start: 'take',
    vars: { said: null, read: null },
    nodes: {
      take: {
        kind: 'take',
        exits: { taken: { to: 'read', set: { said: 'answer.inputs[0].text' } } },
      },
      read: {
        kind: 'tool',
        name: '"Files"',
        arguments: '{"path": "README.md"}',
        exits: { result: kept, failed: kept, blocked: kept },
      },
      end: {
        kind: 'finish',
        reply: 'said + ": " + read.text',
        exits: { vetoed: { to: 'end', back: 'budget' } },
      },
    },
  })
  const acting = graphOf(straightLoop(['take', 'model', 'act']))
  const woke = (graph: typeof reader, ...entries: LoopRecordEntry[]) =>
    new GraphDecider(graph, BUDGET).wake(...recordOf(...entries))
  const taken: LoopRecordEntry[] = [
    { kind: 'taken', call: 1, batch: 'batch-1' as InputBatchId },
    {
      kind: 'fed',
      call: 1,
      answer: { kind: 'inline', value: { inputs: [{ id: 'in-1', text: 'hi' }] } },
    },
  ]
  const asked = (tool: string, call = 2, path = 'README.md'): LoopRecordEntry => ({
    kind: 'asked',
    call,
    target: { kind: 'tool', tool, action: `loop-call-${call}` as ActionId },
    request: { name: tool, arguments: { path } },
  })
  const issued = (tool: string, call = 2): LoopRecordEntry[] => [
    asked(tool, call),
    { kind: 'agent-pass', call, point: 'before_action', action: null, chain: [] },
    {
      kind: 'agent-passed',
      call,
      point: 'before_action',
      action: null,
      outcome: 'go',
      effect: null,
    },
    {
      kind: 'issued',
      call,
      target: { kind: 'tool', tool, action: `loop-call-${call}` as ActionId },
    },
  ]
  const fedTool: LoopRecordEntry = {
    kind: 'fed',
    call: 2,
    answer: { kind: 'inline', value: { ok: true, text: 'read' } },
  }

  it('answers the same for the same record every time it starts afresh, and waits while its call is out', () => {
    for (const record of [
      taken,
      [...taken, asked('Files')],
      [...taken, ...issued('Files')],
      [...taken, ...issued('Files'), fedTool],
    ])
      expect(woke(reader, ...record)).toEqual(woke(reader, ...record))
    for (const waits of [[asked('Files')], issued('Files')])
      expect(woke(reader, ...taken, ...waits)).toEqual({ kind: 'waiting' })
    expect(woke(reader, ...taken, ...issued('Files'), fedTool)).toEqual({
      kind: 'asked',
      calls: [{ call: 3, request: { kind: 'finish', reply: 'hi: read' } }],
    })
  })

  it('says the call where the record holds another tool, other arguments, or a tool where it takes', () => {
    expect(woke(reader, ...taken, ...issued('Shell'))).toEqual({
      kind: 'diverged',
      call: 2,
      reason: 'the record has tool Shell, not tool Files',
    })
    expect(woke(reader, ...taken, asked('Files', 2, 'LICENSE'))).toEqual({
      kind: 'diverged',
      call: 2,
      reason: 'the record asked tool Files with other arguments',
    })
    expect(woke(reader, ...issued('Files', 1))).toEqual({
      kind: 'diverged',
      call: 1,
      reason: 'the record has tool Files, not a take',
    })
  })

  it('holds a model call and the actions of a batch against what the record asked', () => {
    const model = modelAt(2)
    const fedModel: LoopRecordEntry = {
      kind: 'fed',
      call: 2,
      answer: {
        kind: 'inline',
        value: { ok: true, text: '', actions: [{ id: 'call-b' }] },
      },
    }
    const act: LoopRecordEntry = {
      kind: 'asked',
      call: 3,
      target: { kind: 'act', actions: ['step-2/tool/0' as ActionId] },
      request: { model: 2, ids: ['call-a'] },
    }
    expect(woke(reader, ...taken, model)).toEqual({
      kind: 'diverged',
      call: 2,
      reason: 'the record has asked model, not tool Files',
    })
    expect(woke(acting, ...taken, model)).toEqual({ kind: 'waiting' })
    const modelled: LoopRecordEntry[] = [
      model,
      { kind: 'agent-pass', call: 2, point: 'before_model_call', action: null, chain: [] },
      {
        kind: 'agent-passed',
        call: 2,
        point: 'before_model_call',
        action: null,
        outcome: 'go',
        effect: null,
      },
      { kind: 'issued', call: 2, target: { kind: 'model', action: 'loop-call-2' as ActionId } },
      fedModel,
    ]
    expect(woke(acting, ...taken, ...modelled, act)).toEqual({
      kind: 'diverged',
      call: 3,
      reason: 'the record has asked act, not act on call-b',
    })
  })
})

describe('a call of a model by its name against the record', () => {
  const fields = { model: 'm-1', prompt: 'hi' }
  const request = { kind: 'named', command: 'chat', fields } as const
  const action = 'loop-call-2'
  const recorded = (target: object, asked: unknown = fields, kind = 'asked') =>
    ({ kind, call: 2, target, request: asked, fed: false, held: false }) as never

  it('is the recorded call when the record holds a model call of that command with those fields', () => {
    expect(differs(request, recorded({ kind: 'model', action, named: 'chat' }))).toBeNull()
    for (const kind of ['issued', 'blocked'])
      expect(
        differs(request, recorded({ kind: 'model', action, named: 'chat' }, fields, kind)),
      ).toBeNull()
  })

  it('differs from the model call of the conversation, from another command and from other fields', () => {
    const not = 'the record has asked model, not a chat of a named model'
    expect(differs(request, recorded({ kind: 'model', action }, null))).toBe(not)
    expect(differs(request, recorded({ kind: 'model', action, named: 'decide' }))).toBe(not)
    expect(
      differs(request, recorded({ kind: 'model', action, named: 'chat' }, { model: 'm-2' })),
    ).toBe('the record asked a chat with other fields')
    expect(differs(request, { kind: 'taken', call: 2 } as never)).toBe(
      'the record has a take, not a chat of a named model',
    )
  })
})
