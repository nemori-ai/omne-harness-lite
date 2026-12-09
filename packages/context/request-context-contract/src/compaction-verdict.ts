/** Why a preparation is to compact before its request is sent. The set is closed. */
export type CompactionSource = 'budget' | 'requested' | 'before-prefix-change'

export type PrefixChange = Readonly<{
  /** Whether the entry that call left is still within its lifetime; null: it cannot be told. */
  alive: boolean | null
  /** The input of that call as a percent of its window; null: it cannot be computed. */
  sharePercent: number | null
}>

export type CompactionQuestion = Readonly<{
  /** This preparation went through a compaction already, whether it was adopted or came to nothing. */
  entered: boolean
  overBudget: boolean
  requested: boolean
  prefixChange: PrefixChange | null
  /** The share before a reload at which to compact first; null: none is configured. */
  reloadPercent: number | null
}>

export type CompactionVerdict =
  | Readonly<{ kind: 'compact'; source: CompactionSource }>
  | Readonly<{ kind: 'cannot-fit' }>
  | Readonly<{ kind: 'none' }>

/** Judges once whether a preparation compacts, and for which source: the first that holds, in a fixed order. */
export function compactionVerdictOf(question: CompactionQuestion): CompactionVerdict {
  if (question.entered) return question.overBudget ? { kind: 'cannot-fit' } : { kind: 'none' }
  if (question.overBudget) return { kind: 'compact', source: 'budget' }
  if (question.requested) return { kind: 'compact', source: 'requested' }
  if (dueBeforeChange(question.prefixChange, question.reloadPercent))
    return { kind: 'compact', source: 'before-prefix-change' }
  return { kind: 'none' }
}

function dueBeforeChange(change: PrefixChange | null, line: number | null): boolean {
  if (change === null || line === null) return false
  return change.alive === true && change.sharePercent !== null && change.sharePercent >= line
}
