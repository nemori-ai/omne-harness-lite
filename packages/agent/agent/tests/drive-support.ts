import type {
  ActionId,
  AgentPoint,
  EnabledExtension,
  Failure,
  InputBatchId,
  LoopData,
  LoopJournalCommit,
  LoopRecordEntry,
  LoopRecordRead,
} from '@omne-harness/agent-contract'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { LoopDrive, drivenLoop, type LoopEngineDependencies } from '../src/engine/drive.ts'
import type { DriveFor } from '../src/engine/drive-for.ts'
import { createAgentMeasurer } from '../src/measure.ts'
import { OFFICIAL_LOOP } from '../src/official-loop/index.ts'
import { declare, implementations, observed, output } from './extension-support.ts'
import { adoption, execution, type Principal } from './journal-support.ts'
import { alice } from './loop-support.ts'

export type Entries = readonly LoopRecordEntry[]
export const inline = (call: number, value: LoopData): LoopRecordEntry => ({
  kind: 'fed',
  call,
  answer: { kind: 'inline', value },
})
export const passed = (call: number, point: AgentPoint): Entries => [
  { kind: 'agent-pass', call, point, action: null, chain: [] },
  { kind: 'agent-passed', call, point, action: null, outcome: 'go', effect: null },
]
export const target = (kind: 'model' | 'compact', call: number) => ({
  kind,
  action: `loop-call-${call}` as ActionId,
})
export const taken = (progression: string): Entries => [
  {
    kind: 'adopted',
    adoption: { name: 'default', version: 'v1', attendance: 'attended', closing: 'custody' },
  },
  ...passed(0, 'execution_started'),
  { kind: 'taken', call: 1, batch: 'batch-1' as InputBatchId },
  inline(1, { progression }),
]
export const DONE: Entries = [
  ...taken('evaluate-completion'),
  { kind: 'asked', call: 2, target: target('model', 2), request: null },
  ...passed(2, 'before_model_call'),
  { kind: 'issued', call: 2, target: target('model', 2) },
  inline(2, { ok: true, text: 'done', actions: [] }),
]

export type DriveWorld = Readonly<{
  before: Entries
  member?: () => ReturnType<typeof output>
  waiting?: readonly string[]
  controls?: readonly unknown[]
  /** Answers a commit `changed` where another writer moved the record first, or where the record stands as it was. */
  refuses?: (commit: LoopJournalCommit<Principal>) => 'moved' | 'still' | null
}>

/** A drive of the official loop over a record that takes its commits; a veto fed back, or a wait, stops it there. */
export function driveOver({
  before,
  member = () => output({ kind: 'veto', reason: 'the work is not done' }),
  waiting = [],
  controls = [],
  refuses = () => null,
}: DriveWorld) {
  const entries = [...before]
  const submitted: string[] = []
  let moves = 0
  const stop = new AbortController()
  const written: LoopRecordEntry[] = []
  const read = () =>
    ({
      revision: String(entries.length + moves),
      entries: [...entries],
      controls,
      effects: [],
    }) as never
  const journal = {
    loadLoop: async (): Promise<Outcome<LoopRecordRead, Failure>> => succeed(read()),
    appendLoop: async (commit: LoopJournalCommit<Principal>) => {
      const { append, operation } = commit
      submitted.push(operation)
      const refused = refuses(commit)
      if (refused === 'moved') moves += 1
      if (refused !== null) return fail({ kind: 'changed' } as const)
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
      inputs: async () =>
        succeed({
          batch: { ordered: waiting },
          provenance: waiting.map(() => ({ source: 'test.person' })),
        }),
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
  return {
    drive,
    read: async (): Promise<LoopRecordRead> => read(),
    write: (entry: LoopRecordEntry) => void entries.push(entry),
    run: () => drive.run(stop.signal),
    seen: () => ({
      submitted,
      asked: extensions.invocations.map(invocation => invocation.extension),
      ends: written.flatMap(entry => (entry.kind === 'finished' ? [entry.outcome] : [])),
      vetoes: written.flatMap(entry =>
        entry.kind === 'fed' && entry.answer.kind === 'inline' ? [entry.answer.value] : [],
      ),
    }),
  }
}
