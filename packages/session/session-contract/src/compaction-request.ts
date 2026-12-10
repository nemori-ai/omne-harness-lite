import { completeEvidence, entries, invalid, originOf, rejected } from './decision-support.ts'
import { encodeEntry } from './entries.ts'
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

const ENDINGS = ['nothing-to-compact', 'failed', 'cancelled', 'adoption-refused', 'cannot-fit']
const SOURCES = ['budget', 'requested', 'before-prefix-change']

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
  return entries([encodeEntry({ kind: 'session.compaction-ended', ended }, originOf(completion))])
}
