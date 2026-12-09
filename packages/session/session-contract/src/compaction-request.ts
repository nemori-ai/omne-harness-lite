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

/** What a run that reached its terminal owes a request it left unconsumed. */
export function compactionAfterTerminal(
  held: Readonly<{ pending: boolean; standing: CompactionRequestQuestion['standing'] }>,
): 'compact-only-run' | 'nothing' {
  return held.pending && held.standing === 'open' ? 'compact-only-run' : 'nothing'
}
