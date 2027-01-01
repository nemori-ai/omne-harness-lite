import type { Message } from '@omne-harness/message'
import {
  inputsToDeliver,
  takeBackOf,
  type InputId,
  type RunId,
  type SessionCommand,
} from '../src/index.ts'
import { creation, evidence } from '../src/testing.ts'
import { compactionReads } from '../src/model-view.ts'
import {
  CALL,
  base,
  bindCall,
  commit,
  committed,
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
type Untold = Readonly<{ run: RunId; ordered: readonly InputId[]; delivered: boolean }>

/** The takes the log does not tell of yet, by the Run that took: what it delivered, and, when it delivered nothing, what it was handed that an earlier Run had delivered. */
export function untold({ log }: Session): readonly Untold[] {
  const open = new Map<RunId, { delivered: InputId[]; seen: InputId[] }>()
  let of: RunId | null = null
  let tail: readonly InputId[] = []
  for (const entry of log) {
    if (entry.kind === 'message.delivered') tail = [...tail, entry.input]
    if (entry.kind === 'message.assistant' || entry.kind === 'session.opened') tail = []
    if (entry.kind === 'run.started') {
      of = entry.run
      open.set(of, { delivered: [], seen: [] })
    }
    const now = of === null ? undefined : open.get(of)
    if (entry.kind === 'message.delivered') now?.delivered.push(entry.input)
    if (entry.kind === 'intake.handed-over' && tail.includes(entry.input))
      now?.seen.push(entry.input)
    // An end that the log of the execution tells comes after every take of it.
    if (entry.kind === 'run.terminal' && entry.sequence !== null) open.delete(entry.terminal.run)
    const told = entry.kind === 'run.batch-taken' ? open.get(entry.run) : undefined
    if (entry.kind === 'run.batch-taken' && told !== undefined) {
      told.delivered = told.delivered.filter(input => !entry.batch.ordered.includes(input))
      told.seen = told.seen.filter(input => !entry.batch.ordered.includes(input))
    }
  }
  return [...open].flatMap(([run, { delivered, seen }]) => {
    const ordered = delivered.length > 0 ? delivered : seen
    return ordered.length === 0 ? [] : [{ run, ordered, delivered: delivered.length > 0 }]
  })
}

/** Whether the Run going on delivered inputs whose take is not told: its next take and its end are told after that. */
const owesATake = (session: Session, run: RunId): boolean =>
  untold(session).some(item => item.run === run && item.delivered)

const ends = (outcome: 'completed' | 'failed'): Operation => ({
  name: outcome,
  most: 2,
  act: ({ session }) =>
    session.snapshot.run.kind !== 'active' || owesATake(session, session.snapshot.run.run)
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
/** The step that takes inputs delivers, in its own commit, those the model was not shown; the take is told after it. */
function deliver(session: Session, taken: readonly InputId[]): Answer | null {
  const { run } = session.snapshot
  const inputs = inputsToDeliver(session.snapshot, taken)
  if (run.kind !== 'active' || inputs.length === 0) return null
  const step = `step-${run.run}-${inputs.join('-')}`
  return commit(session, {
    kind: 'recordMessage',
    input: {
      ...base,
      operation: operationOf(step),
      participation: {
        execution: run.execution.execution,
        operation: `agent-${step}`,
        joint: 'delivered',
        written: run.execution.revision ?? '1',
        handover: evidence(step),
      },
      value: { inputs, source: evidence(step), admission: evidence(step) },
    },
  })
}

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
    name: 'deliver',
    act: ({ session }) => {
      const { run, handed } = session.snapshot
      if (run.kind !== 'active' || owesATake(session, run.run)) return null
      return deliver(session, handed)
    },
  },
  {
    name: 'reply',
    act: ({ session }, name) => {
      const { run } = session.snapshot
      if (run.kind !== 'active') return null
      return commit(session, {
        kind: 'recordMessage',
        input: {
          ...base,
          operation: operationOf(name),
          participation: {
            execution: run.execution.execution,
            operation: `agent-${name}`,
            joint: 'message',
            written: run.execution.revision ?? '1',
            handover: evidence(name),
          },
          value: {
            message: {
              id: 'msg_assistant000000000000reply',
              role: 'assistant',
              blocks: [
                {
                  kind: 'text',
                  id: 'text',
                  text: 'an answer',
                  visibility: { toHuman: true, toModel: true },
                },
              ],
            } as unknown as Message,
            source: evidence(name),
            admission: evidence(name),
            consumption: null,
          },
        },
      })
    },
  },
  {
    // Tells of what was delivered before, whether or not its Run still goes on, or of a batch delivered with this very step.
    name: 'take',
    most: 2,
    act: ({ session }) => {
      const { run, handed, executions = [] } = session.snapshot
      const going = run.kind === 'active' ? run.run : null
      const late = untold(session).find(item => item.run !== going || item.delivered)
      if (late === undefined && (going === null || handed.length === 0)) return null
      const step = late === undefined ? deliver(session, handed) : null
      const ordered = late?.ordered ?? handed
      const by = executions.find(item => item.run === late?.run && item.run !== going)
      return observe(
        step === null ? session : committed(step),
        of => ({
          kind: 'input-taken',
          batch: {
            id: `batch-${of.run}-${of.sequence}` as never,
            ordered,
            watermark: evidence('watermark'),
          },
        }),
        by === undefined ? {} : { by },
      )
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
