import { describe, expect, it } from 'vitest'
import type {
  ActionId,
  AgentPoint,
  CompactionTaskId,
  ConsumptionId,
  EnabledExtension,
  Failure,
  InputBatchId,
  LoopData,
  LoopJournalCommit,
  LoopRecordEntry,
  LoopRecordRead,
} from '@omne-harness/agent-contract'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import {
  LoopDrive,
  drivenLoop,
  type DriveFor,
  type LoopEngineDependencies,
} from '../src/engine/drive.ts'
import { createAgentMeasurer } from '../src/measure.ts'
import { OFFICIAL_LOOP } from '../src/official-loop/index.ts'
import { declare, implementations, observed, output } from './extension-support.ts'
import { adoption, evidence, execution, operation, type Principal } from './journal-support.ts'
import { alice } from './loop-support.ts'

type Entries = readonly LoopRecordEntry[]
const inline = (call: number, value: LoopData): LoopRecordEntry => ({
  kind: 'fed',
  call,
  answer: { kind: 'inline', value },
})
const passed = (call: number, point: AgentPoint): Entries => [
  { kind: 'agent-pass', call, point, action: null, chain: [] },
  { kind: 'agent-passed', call, point, action: null, outcome: 'go', effect: null },
]
const target = (kind: 'model' | 'compact', call: number) => ({
  kind,
  action: `loop-call-${call}` as ActionId,
})
const NEEDS = 'needs-compaction'
const PREPARED = {
  kind: NEEDS,
  calledFor: 'budget',
  id: 'loop-call-2' as ActionId,
  purpose: 'main',
  position: { owner: 'agent', work: execution(), position: 'I3', purpose: 'main' },
  source: evidence('preparation'),
  state: { kind: 'string', value: 'too long' },
  schema: adoption('preparation'),
  original: { input: evidence('input'), alterations: [], beforeModelCall: null },
  input: { source: evidence('input'), schema: adoption('input'), digest: 'sha256:input' },
} as const
const CONSUMPTION = 'compaction/c1' as ConsumptionId
const TASK = {
  task: { authority: 'compaction', task: 'compaction/t1' as CompactionTaskId, requestDigest: 'd' },
  consumption: CONSUMPTION,
  consumer: { owner: 'agent', work: execution(), position: 'C1', purpose: 'compaction' },
} as const

const taken = (progression: string): Entries => [
  {
    kind: 'adopted',
    adoption: { name: 'default', version: 'v1', attendance: 'attended', closing: 'custody' },
  },
  ...passed(0, 'execution_started'),
  { kind: 'taken', call: 1, batch: 'batch-1' as InputBatchId },
  inline(1, { progression }),
]
const HANDED_OFF: Entries = [
  ...taken('continue'),
  { kind: 'asked', call: 2, target: target('model', 2), request: null },
  { kind: 'blocked', call: 2, target: target('model', 2), by: NEEDS, reason: 'too long' },
  { kind: 'compaction-needed', call: 2, preparation: PREPARED },
  inline(2, { ok: false, blocked: NEEDS, text: 'too long' }),
  { kind: 'pass-opened', call: 3, point: 'default.before_compaction', object: {}, chain: [] },
  inline(3, { ok: true }),
  { kind: 'asked', call: 4, target: target('compact', 4), request: null },
  { kind: 'issued', call: 4, target: target('compact', 4) },
  { kind: 'compacting', call: 4, task: TASK },
  {
    kind: 'fed',
    call: 4,
    answer: { kind: 'handed-off', consumption: CONSUMPTION, diagnostic: 'saturated' },
  },
]
const DONE: Entries = [
  ...taken('evaluate-completion'),
  { kind: 'asked', call: 2, target: target('model', 2), request: null },
  ...passed(2, 'before_model_call'),
  { kind: 'issued', call: 2, target: target('model', 2) },
  inline(2, { ok: true, text: 'done', actions: [] }),
]

const CANCEL = {
  operation: operation('cancel-1'),
  command: { kind: 'cancel' },
  stages: {
    'intent-established': { state: 'reached' },
    'qualification-revoked': { state: 'reached' },
  },
}

type World = Readonly<{
  before: Entries
  member?: () => ReturnType<typeof output>
  waiting?: readonly string[]
  controls?: readonly unknown[]
}>

// A drive of the official loop over a record that takes its commits; a veto fed back, or a wait, stops it there.
async function driven({
  before,
  member = () => output({ kind: 'veto', reason: 'the work is not done' }),
  waiting = [],
  controls = [],
}: World) {
  const entries = [...before]
  const stop = new AbortController()
  const written: LoopRecordEntry[] = []
  const read = () =>
    ({ revision: String(entries.length), entries: [...entries], controls, effects: [] }) as never
  const journal = {
    loadLoop: async (): Promise<Outcome<LoopRecordRead, Failure>> => succeed(read()),
    appendLoop: async ({ append }: LoopJournalCommit<Principal>) => {
      entries.push(...append)
      written.push(...append)
      if (append.some(entry => entry.kind === 'fed')) stop.abort()
      return succeed({})
    },
  }
  const extensions = implementations()
  extensions.define('is-it-done', member)
  extensions.define('observer', () => observed)
  const members: readonly EnabledExtension[] = [
    declare('is-it-done', 'before_terminal'),
    declare('observer', 'after_terminal', { power: 'observe' }),
  ].map(declaration => ({ declaration, implementation: adoption(declaration.name) }))
  const deps = {
    loops: { journal },
    journal: {
      inputs: async () => succeed({ batch: { ordered: waiting } }),
      query: async () => succeed({ kind: 'committed' }),
      output: { events: async function* () {} },
    },
    clock: {
      now: async () => succeed('2026-01-01T00:00:00.000Z'),
      waitUntil: async () => {
        stop.abort()
        return succeed(null)
      },
    },
    adoptions: { resolve: async () => succeed({ extensions: [] }) },
    systemExtensions: {
      read: async ({ position }: { position: AgentPoint }) =>
        succeed(members.filter(item => item.declaration.position === position)),
      resolve: extensions.port.resolve,
    },
    extensions: { resolve: async () => fail({ kind: 'busy' }) },
  } as unknown as LoopEngineDependencies<Principal, never>
  const drive = new LoopDrive(deps, {
    access: alice,
    execution: execution(),
    delaysMs: [1_000],
    definition: adoption('definition'),
    jointCommits: [],
    loop: drivenLoop(OFFICIAL_LOOP.definition),
    transitionLimit: 100,
    callLimit: 100,
    nested: () => [],
    stood: () => {},
    measurer: createAgentMeasurer(undefined),
    endedFailed: () => {},
    waiting: () => {},
  } as unknown as DriveFor<Principal>)
  expect(await drive.run(stop.signal)).toBeNull()
  return {
    asked: extensions.invocations.map(invocation => invocation.extension),
    ends: written.flatMap(entry => (entry.kind === 'finished' ? [entry.outcome] : [])),
    vetoes: written.flatMap(entry =>
      entry.kind === 'fed' && entry.answer.kind === 'inline' ? [entry.answer.value] : [],
    ),
  }
}

describe('the end of a run whose compaction advised a handoff', () => {
  it('asks no member before the end whether the work is done, and ends complete; the members after the end observe it', async () => {
    const { asked, ends, vetoes } = await driven({ before: HANDED_OFF })
    expect(ends).toEqual([{ kind: 'complete' }])
    expect(asked).toEqual(['observer'])
    expect(vetoes).toEqual([])
  })

  it('is not held by a member before the end that has no conclusion', async () => {
    const recovery = evidence('recovery')
    const member = () =>
      ({ kind: 'invocationUnresolved', start: { kind: 'unknown' }, recovery }) as never
    const { asked, ends } = await driven({ before: HANDED_OFF, member })
    expect(ends).toEqual([{ kind: 'complete' }])
    expect(asked).toEqual(['observer'])
  })

  it('leaves the input the session still holds to the session, and ends', async () => {
    const { ends, vetoes } = await driven({ before: HANDED_OFF, waiting: ['input-2'] })
    expect(ends).toEqual([{ kind: 'complete' }])
    expect(vetoes).toEqual([])
  })
})

describe('the ends beside it', () => {
  it('an ordinary complete is asked before the end, and its veto is fed back in place of an end', async () => {
    const { asked, ends, vetoes } = await driven({ before: DONE })
    expect(asked).toEqual(['is-it-done'])
    expect(vetoes).toEqual([{ veto: 'the work is not done' }])
    expect(ends).toEqual([])
  })

  it('an ordinary complete no member vetoes ends complete after both points', async () => {
    const { asked, ends } = await driven({ before: DONE, member: () => observed })
    expect(asked).toEqual(['is-it-done', 'observer'])
    expect(ends).toEqual([{ kind: 'complete' }])
  })

  it('a cancel asks no member before the end, handed off or not', async () => {
    for (const before of [DONE, HANDED_OFF]) {
      const { asked, ends } = await driven({ before, controls: [CANCEL] })
      expect(asked).not.toContain('is-it-done')
      expect(ends).toEqual([{ kind: 'cancelled' }])
    }
  })
})
