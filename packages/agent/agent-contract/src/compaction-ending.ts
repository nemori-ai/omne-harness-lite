/** Why a compaction was called for. The set is closed. */
export type CompactionSource = 'budget' | 'requested' | 'before-prefix-change'

/** How a compaction ended, as the loop sees it. */
export type CompactionEnding =
  | 'adopted'
  | 'handoff-advised'
  | 'nothing-to-compact'
  | 'failed'
  | 'cancelled'
  | 'unavailable'
  | 'unknown'
  | 'adoption-refused'

/** What the loop does after a compaction ended, and what the person is told of it. */
export type CompactionDisposition = Readonly<{
  next:
    | 'prepare-again'
    | 'go-on'
    | 'end-cannot-fit'
    | 'end-compaction-failed'
    | 'as-controlled'
    | 'retry'
    | 'cancel-then-go-on'
    | 'recall'
    | 'record-refusal'
    | 'record-refusal-then-go-on'
    | 'end-handed-off'
  /** A note for the person that does not enter the view of the model; null: none. */
  note: 'compacted' | 'nothing-to-compact' | 'failed' | null
}>

const BUDGET: Readonly<Record<CompactionEnding, CompactionDisposition>> = {
  adopted: { next: 'prepare-again', note: null },
  'nothing-to-compact': { next: 'end-cannot-fit', note: null },
  failed: { next: 'end-compaction-failed', note: null },
  cancelled: { next: 'as-controlled', note: null },
  unavailable: { next: 'retry', note: null },
  unknown: { next: 'recall', note: null },
  'adoption-refused': { next: 'record-refusal', note: null },
  'handoff-advised': { next: 'end-handed-off', note: null },
}

// A compaction not called for by the budget never ends the execution: what came to nothing is noted and the request goes on.
const OTHER: Readonly<Record<CompactionEnding, CompactionDisposition>> = {
  adopted: { next: 'prepare-again', note: null },
  'nothing-to-compact': { next: 'go-on', note: null },
  failed: { next: 'go-on', note: 'failed' },
  cancelled: { next: 'as-controlled', note: null },
  unavailable: { next: 'cancel-then-go-on', note: null },
  unknown: { next: 'recall', note: null },
  'adoption-refused': { next: 'record-refusal-then-go-on', note: null },
  'handoff-advised': { next: 'end-handed-off', note: null },
}

const REQUESTED: Readonly<Record<CompactionEnding, CompactionDisposition>> = {
  ...OTHER,
  adopted: { next: 'prepare-again', note: 'compacted' },
  'nothing-to-compact': { next: 'go-on', note: 'nothing-to-compact' },
}

/** The disposition of an ending, by the source the compaction was called for. */
export function compactionDisposition(
  source: CompactionSource,
  ending: CompactionEnding,
): CompactionDisposition {
  if (source === 'budget') return BUDGET[ending]
  return (source === 'requested' ? REQUESTED : OTHER)[ending]
}
