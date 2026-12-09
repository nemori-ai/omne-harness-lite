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
  | Readonly<{ kind: 'refused'; as: 'absent' | 'reload-in-this-standing' | 'no-such-command' }>

/** Judges a compaction request where it is taken in. */
export function judgeCompactionRequest(
  _question: CompactionRequestQuestion,
): CompactionRequestAnswer {
  return { kind: 'refused', as: 'no-such-command' }
}

/** What a run that reached its terminal owes a request it left unconsumed. */
export function compactionAfterTerminal(
  _held: Readonly<{ pending: boolean; standing: CompactionRequestQuestion['standing'] }>,
): 'compact-only-run' | 'nothing' {
  return 'nothing'
}
