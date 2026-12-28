import { takeBackOf, type InputId, type RunId, type SessionCommand } from '../src/index.ts'
import { creation, evidence } from '../src/testing.ts'
import { compactionReads } from '../src/model-view.ts'
import {
  CALL,
  base,
  bindCall,
  commit,
  hearOfCall,
  handIn,
  nextToHand,
  observe,
  operationOf,
  wordsOf,
  type Answer,
  type Ordinary,
  type Sender,
  type Session,
} from './changeover-session.ts'

export type Node = Readonly<{
  session: Session
  path: readonly string[]
  used: readonly string[]
  /** The first Run: a person who looks at it may name it whatever goes on by now. */
  first: RunId | null
}>

export type Operation = Readonly<{
  name: string
  /** How often one history does it. */
  most?: number
  act(node: Node, name: string): Answer | null
}>

export const RUN_LOOP = 'review'
export const OTHER_LOOP = 'planner'

export const accept = (value: Ordinary, more: object = {}): SessionCommand => ({
  kind: 'accept',
  input: { ...base, operation: operationOf(`accept-${value.input}`), value, ...more },
})
const says = (
  name: string,
  sender: Sender,
  value: (words: Ordinary) => Ordinary = words => words,
): Operation => ({
  name,
  act: ({ session }) => commit(session, accept(value(wordsOf(sender, name))), sender),
})
const control = (kind: 'archive' | 'unarchive'): Operation => ({
  name: kind,
  most: 2,
  act: ({ session }, name) =>
    commit(session, {
      kind: 'control',
      input: { ...base, operation: operationOf(name), intent: { kind } },
    }),
})
const ends = (outcome: 'completed' | 'failed'): Operation => ({
  name: outcome,
  most: 2,
  act: ({ session }) =>
    session.snapshot.run.kind !== 'active'
      ? null
      : observe(session, () => ({
          kind: 'ended',
          outcome,
          cause: null,
          disposition: evidence(outcome),
          end: null,
        })),
})
/** Whether the compaction of a session has to keep the call: then no handoff is advised (Agent freezes it so). */
export function keepsTheCall({ rows, snapshot }: Session): boolean {
  const open = compactionReads(rows, snapshot, rows.at(-1)!.id)?.open ?? []
  return rows.some(row => row.kind === 'call.bound' && open.some(ref => String(ref) === row.id))
}

/** One call in the background: started, moved there, stopped, ended; its outcome may be handed over again. */
const CALL_OPERATIONS: readonly Operation[] = [
  { name: 'call', act: ({ session }) => bindCall(session) },
  { name: 'moves', act: ({ session }) => hearOfCall(session, 'placeholder') },
  { name: 'outcome', most: 2, act: ({ session }, name) => hearOfCall(session, name) },
  {
    name: 'stop-call',
    act: ({ session }) =>
      session.snapshot.backgroundCalls === undefined
        ? null
        : commit(session, {
            kind: 'stopCall',
            input: { ...base, operation: operationOf('stop-call'), producer: CALL },
          }),
  },
]
export const OPERATIONS: readonly Operation[] = [
  ...CALL_OPERATIONS,
  says('person', 'person'),
  says('later', 'person', words => ({ ...words, afterRun: true })),
  says('plugin', 'plugin'),
  says('system', 'system'),
  {
    name: 'other-loop',
    act: ({ session }, name) =>
      commit(session, {
        kind: 'change',
        input: {
          ...base,
          operation: operationOf(name),
          declaration: { kind: 'loop', name: OTHER_LOOP, authorization: evidence(name) },
        },
      }),
  },
  {
    name: 'interrupt',
    act: ({ session, first }) =>
      first === null
        ? null
        : commit(session, {
            kind: 'interrupt',
            input: {
              ...base,
              operation: operationOf('interrupt'),
              run: first,
              urgent: wordsOf('person', 'interrupt'),
              decision: evidence('interrupt'),
            },
          }),
  },
  {
    name: 'hand',
    most: 3,
    act: ({ session }) => {
      const input = nextToHand(session.snapshot)
      return session.snapshot.run.kind !== 'active' || input === undefined
        ? null
        : handIn(session, input)
    },
  },
  {
    name: 'take',
    most: 2,
    act: ({ session }) => {
      const { run, handed } = session.snapshot
      if (run.kind !== 'active' || handed.length === 0) return null
      return observe(session, of => ({
        kind: 'input-taken',
        batch: {
          id: `batch-${of.run}-${of.sequence}` as never,
          ordered: handed,
          watermark: evidence('watermark'),
        },
      }))
    },
  },
  {
    name: 'handoff',
    most: 2,
    act: ({ session }, name) => {
      const { run } = session.snapshot
      if (run.kind !== 'active' || keepsTheCall(session)) return null
      return commit(session, {
        kind: 'endCompaction',
        input: {
          ...base,
          operation: operationOf(name),
          participation: {
            execution: run.execution.execution,
            operation: 'agent-processed',
            joint: 'processed',
            written: '2',
            handover: evidence('processed'),
          },
          ended: {
            ending: 'handoff-advised',
            calledFor: 'budget',
            reason: 'sensor',
            baton: { text: 'baton', archive: 'origin', diagnostic: 'sensor' },
          },
          completion: evidence(name),
        },
      })
    },
  },
  ends('completed'),
  ends('failed'),
  {
    name: 'paused',
    act: ({ session }, name) => {
      const { run } = session.snapshot
      if (run.kind !== 'active') return null
      return commit(session, {
        kind: 'finishRun',
        input: {
          ...base,
          operation: operationOf(name),
          run: run.run,
          expected: run.revision,
          bounded: { kind: 'unit-paused', interruptions: 3, traced: null },
        },
      })
    },
  },
  {
    name: 'retry',
    act: ({ session }, name) => {
      const { run } = session.snapshot
      if (run.kind !== 'terminal') return null
      return commit(session, {
        kind: 'retryRun',
        input: { ...base, operation: operationOf(name), run: run.terminal.run },
      })
    },
  },
  {
    name: 'stop-first',
    act: ({ session, first }, name) =>
      first === null
        ? null
        : commit(session, {
            kind: 'cancelRun',
            input: { ...base, operation: operationOf(name), run: first, urgency: 'graceful' },
          }),
  },
  {
    name: 'stop',
    most: 2,
    act: ({ session }, name) => {
      const { run } = session.snapshot
      if (run.kind !== 'active') return null
      return commit(session, {
        kind: 'cancelRun',
        input: { ...base, operation: operationOf(name), run: run.run, urgency: 'graceful' },
      })
    },
  },
  {
    name: 'start',
    most: 2,
    act: ({ session }, name) =>
      commit(session, {
        kind: 'startRun',
        input: {
          ...base,
          operation: operationOf(name),
          entry: 'interactive',
          candidate: creation().definition.candidate,
          instance: { owner: 'agent', id: name },
        },
      }),
  },
  control('archive'),
  control('unarchive'),
  {
    name: 'freeze',
    act: ({ session }) =>
      session.snapshot.frozen !== null
        ? null
        : commit(session, {
            kind: 'freeze',
            input: {
              ...base,
              operation: operationOf('freeze'),
              verdict: {
                cause: 'tool-shape-lost',
                capability: 'probe',
                evidence: evidence('lost'),
              },
            },
          }),
  },
  {
    name: 'compact',
    act: ({ session }) =>
      commit(session, {
        kind: 'requestCompaction',
        input: { ...base, operation: operationOf('compact') },
      }),
  },
]

/** A person takes back one input, by the identity it has in this session. */
export const takeBackFor = (input: InputId): Operation => ({
  name: 'take-back',
  act: ({ session }) => {
    const operation = takeBackOf(base.tenant, base.session, input)
    return commit(session, { kind: 'takeBackInput', input: { ...base, operation, input } })
  },
})
