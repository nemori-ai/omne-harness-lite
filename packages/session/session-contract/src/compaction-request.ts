import type { MessageId, SystemReminderMessage } from '@omne-harness/message'
import { noTerms, reminderEntries } from './background-outcome.ts'
import {
  completeEvidence,
  controlSource,
  entries,
  invalid,
  originOf,
  rejected,
} from './decision-support.ts'
import { encodeEntry } from './entries.ts'
import { carriedFrom } from './carried.ts'
import { compactionInputId, compactionRequestOf } from './compaction-input.ts'
import { CONTINUITY_HANDOFF_PURPOSE } from './continuity.ts'
import type { InputId, SessionId, SessionOperationId } from './identity.ts'
import { admitDerivedOf, type InputSourceName, type IntakeTerms } from './input-sources.ts'
import { keptFromHandoff } from './intake.ts'
import { deriveSessionOperation, digestOf } from './operations.ts'
import type { CompactionEnded, RoutedInput } from './values.ts'
import { judgeAdvance, type Decision } from './judgments.ts'
import type { SessionCommand } from './ports.ts'
import type { WorkSnapshot } from './values.ts'

/** What a compaction request meets when it arrives at a session. */
export type CompactionRequestQuestion = Readonly<{
  /** Whether the one who asks may continue this session; an agent in a run asks as the session it works for. */
  eligible: boolean
  /** The same request, by its identity, was answered before. */
  replayed: boolean
  standing: 'open' | 'archived' | 'frozen'
  /** A request nothing has consumed is held, or a compaction of any source is under way. */
  pending: boolean
  run: 'none' | 'running' | 'ending'
}>

export type CompactionRequestAnswer =
  | Readonly<{
      kind: 'accepted'
      starts: 'compact-only-run' | 'before-next-request' | 'after-this-run'
    }>
  | Readonly<{ kind: 'already' }>
  | Readonly<{ kind: 'recalled' }>
  | Readonly<{ kind: 'refused'; as: 'absent' | 'reload-in-this-standing' }>

/** Judges a compaction request where it is taken in. The first that holds decides: who asks, a replay, the standing, a request held, the run. */
export function judgeCompactionRequest(
  question: CompactionRequestQuestion,
): CompactionRequestAnswer {
  if (!question.eligible) return { kind: 'refused', as: 'absent' }
  if (question.replayed) return { kind: 'recalled' }
  if (question.standing !== 'open') return { kind: 'refused', as: 'reload-in-this-standing' }
  if (question.pending) return { kind: 'already' }
  return { kind: 'accepted', starts: STARTS[question.run] }
}

const STARTS = {
  none: 'compact-only-run',
  running: 'before-next-request',
  ending: 'after-this-run',
} as const

export function compactionAfterTerminal(
  held: Readonly<{ pending: boolean; standing: CompactionRequestQuestion['standing'] }>,
): 'compact-only-run' | 'nothing' {
  return held.pending && held.standing === 'open' ? 'compact-only-run' : 'nothing'
}

const ENDINGS = [
  'nothing-to-compact',
  'failed',
  'cancelled',
  'adoption-refused',
  'cannot-fit',
  'handoff-advised',
]
const SOURCES = ['budget', 'requested', 'before-rewrite']

/** A compaction of the execution that advances the run ended without being adopted: the session keeps how, for the person. */
export function decideCompactionEnd(
  snapshot: WorkSnapshot,
  command: Extract<SessionCommand, { kind: 'endCompaction' }>,
): Decision {
  const { participation, ended, completion } = command.input
  if (participation.joint !== 'processed')
    return invalid('participation', 'not a processed handover')
  if (!ENDINGS.includes(ended.ending) || !SOURCES.includes(ended.calledFor))
    return invalid('ended', 'not an ending or a source this session knows')
  const judgment = judgeAdvance(snapshot, { kind: 'participation', ...participation })
  if (judgment.kind !== 'ok') return rejected(judgment)
  if (!completeEvidence(completion)) return invalid('completion', 'incomplete evidence')
  if (ended.ending === 'handoff-advised') return handedOff(snapshot, command, ended)
  return entries([encodeEntry({ kind: 'session.compaction-ended', ended }, originOf(completion))])
}

type HandoffEnded = Extract<CompactionEnded, { ending: 'handoff-advised' }>

export const mayHandOff = (
  snapshot: Pick<WorkSnapshot, 'relation' | 'continuedBy' | 'creation'>,
): boolean =>
  snapshot.relation?.kind !== 'child' &&
  snapshot.continuedBy === undefined &&
  snapshot.creation.noHandoff !== true

export function deriveHandoffSessionId(
  tenant: WorkSnapshot['tenant'],
  session: SessionId,
  operation: SessionOperationId,
): SessionId {
  return digestOf([CONTINUITY_HANDOFF_PURPOSE, tenant, session, operation]) as SessionId
}

function untakenInputs(snapshot: WorkSnapshot): readonly InputId[] {
  const kept = keptFromHandoff(snapshot)
  return snapshot.pending.filter(input => !kept.has(input) && !snapshot.handed.includes(input))
}

function handedOff(
  snapshot: WorkSnapshot,
  command: Extract<SessionCommand, { kind: 'endCompaction' }>,
  ended: HandoffEnded,
): Decision {
  if (snapshot.relation?.kind === 'child')
    return invalid('ended', 'a child session never hands off')
  if (!mayHandOff(snapshot))
    return invalid('ended', 'a session hands its work on once, and not one created to keep it')
  if (snapshot.lifecycle !== 'active' || snapshot.frozen !== null)
    return invalid('ended', 'only an active session hands off')
  const { tenant, session, operation, completion } = command.input
  const successor = deriveHandoffSessionId(tenant, session, operation)
  const createOperation = deriveSessionOperation({ kind: 'continuity-handoff', session, successor })
  const forwarded = untakenInputs(snapshot)
  const carried = carriedFrom(snapshot)
  const entry = {
    kind: 'session.handed-off',
    successor,
    createOperation,
    baton: ended.baton,
    forwarded,
    ...(carried === undefined ? {} : { carried }),
    calledFor: ended.calledFor,
    reason: ended.reason,
  } as const
  return entries([encodeEntry(entry, originOf(completion))])
}

type Ordinary = Extract<RoutedInput, { kind: 'ordinary' }>
const ASKED = 'A compaction of this conversation was asked for.'

export function compactionRequestInput(
  session: SessionId,
  request: SessionOperationId,
  source: InputSourceName,
): Ordinary {
  const of = compactionRequestOf(session, request)
  const id = digestOf(['compaction-request', session, request]).slice(0, 32)
  const visibility = { toHuman: true, toModel: false }
  const block = { kind: 'text', id: `blk_${id}`, visibility, text: ASKED }
  return {
    kind: 'ordinary',
    input: compactionInputId(session, request),
    source,
    message: {
      id: `msg_${id}` as MessageId,
      role: 'system_reminder',
      blocks: [block as SystemReminderMessage['blocks'][number]],
    },
    origin: {
      owner: 'session-compaction-request',
      record: request,
      revision: '1',
      digest: `sha256:${digestOf(of)}`,
    },
  }
}

export function decideCompactionStart(
  snapshot: WorkSnapshot,
  command: Extract<SessionCommand, { kind: 'startCompaction' }>,
  terms: IntakeTerms | undefined,
): Decision {
  const { request, operation } = command.input
  if (snapshot.lifecycle === 'archived') return rejected({ kind: 'archived' })
  if (snapshot.frozen !== null) return rejected({ kind: 'frozen', verdict: snapshot.frozen })
  if (snapshot.compactionRequest !== request)
    return rejected({ kind: 'changed', revision: snapshot.revision })
  if (snapshot.run.kind === 'active') return rejected({ kind: 'run-active' })
  const source = admitDerivedOf(terms?.derived, 'compaction-request', {})
  if (source === null) return rejected(noTerms('a compaction request'))
  const input = compactionRequestInput(snapshot.session, request, source.name)
  const written = reminderEntries(snapshot, input, source, originOf(controlSource(operation)))
  return { kind: 'entries', entries: written, admitted: [input] }
}
