import {
  forwardOperation,
  takeBackOf,
  type InputId,
  type SessionCommand,
  type SessionId,
} from '../src/index.ts'
import { creation, evidence } from '../src/testing.ts'
import { capturedBy, handoffTaskOf, settlementOf, type Undelivered } from './handoff-adapter.ts'
import {
  base,
  commit,
  handIn,
  nextToHand,
  observe,
  operationOf,
  wordsOf,
  type Answer,
  type Ordinary,
  type Sender,
  type Session,
} from './handoff-session.ts'

/** Where an input is. Captured: it goes along. Went: the Run that handed off took it. */
export type Place = 'pending' | 'captured' | 'taken' | 'went' | 'answered' | 'gone' | 'undelivered'

/** Who said an input. `here`: a person, in this session. `own`: it chose a loop, so it is of this session. */
type Said = Readonly<{ name: string; sender: Sender; here: boolean; own: boolean }>

export type Node = Readonly<{
  session: Session
  path: readonly string[]
  used: readonly string[]
  /** `late`: said after the Run that handed off ended. */
  said: ReadonlyMap<InputId, Said & Readonly<{ late: boolean }>>
  places: ReadonlyMap<InputId, Place>
  outcome: 'completed' | 'failed' | 'cancelled' | null
}>

export type Operation = Readonly<{
  name: string
  /** How often one history does it. */
  most?: number
  act(node: Node, name: string): Answer | null
  said?: Omit<Said, 'name'>
}>

export const RUN_LOOP = 'review'
const OTHER_LOOP = 'live'
export const CHILD = 'session-child' as SessionId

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
  said: { sender, here: sender === 'person', own: false },
  act: ({ session }) => commit(session, accept(value(wordsOf(sender, name))), sender),
})
const calls = (name: string, loop: string): Operation => ({
  name,
  said: { sender: 'person', here: true, own: true },
  act: ({ session }) =>
    commit(
      session,
      accept(wordsOf('person', name), { reselect: { loop, authorization: evidence(name) } }),
    ),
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
const settles = (name: string, left: (inputs: readonly InputId[]) => readonly Undelivered[]) => ({
  name,
  act: ({ session }: Node): Answer | null => {
    const task = handoffTaskOf(session.snapshot)
    if (task === undefined) return null
    const undelivered = left(capturedBy(task))
    if (name !== 'settle' && undelivered.length === 0) return null
    const fact = settlementOf(task, evidence('settled'), undelivered)
    return commit(session, {
      kind: 'receive',
      input: { ...base, operation: operationOf(name), fact },
    })
  },
})

export const OPERATIONS: readonly Operation[] = [
  says('person', 'person'),
  says('later', 'person', words => ({ ...words, afterRun: true })),
  says('plugin', 'plugin'),
  says('system', 'system'),
  {
    name: 'forward',
    said: { sender: 'person', here: false, own: false },
    act: ({ session }) => {
      const value = wordsOf('person', 'forward')
      const operation = forwardOperation(base.session, value.input)
      return commit(session, { kind: 'accept', input: { ...base, operation, value } })
    },
  },
  calls('call-other', OTHER_LOOP),
  calls('call-same', RUN_LOOP),
  {
    name: 'interrupt',
    said: { sender: 'person', here: true, own: false },
    act: ({ session }) =>
      session.snapshot.run.kind !== 'active'
        ? null
        : commit(session, {
            kind: 'interrupt',
            input: {
              ...base,
              operation: operationOf('interrupt'),
              run: session.snapshot.run.run,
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
      if (run.kind !== 'active') return null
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
            baton: { text: 'baton', archive: 'origin', originChain: [], diagnostic: 'sensor' },
          },
          completion: evidence(name),
        },
      })
    },
  },
  ends('completed'),
  ends('failed'),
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
  settles('settle', () => []),
  settles('settle-undelivered', inputs =>
    inputs.slice(0, 1).map(input => ({ input, reason: 'archived' })),
  ),
]

/** A person takes back one input, by the identity it has in this session. */
export const takeBackFor = (input: InputId): Operation => ({
  name: 'take-back',
  act: ({ session }) => {
    const operation = takeBackOf(base.tenant, base.session, input)
    return commit(session, { kind: 'takeBackInput', input: { ...base, operation, input } })
  },
})
