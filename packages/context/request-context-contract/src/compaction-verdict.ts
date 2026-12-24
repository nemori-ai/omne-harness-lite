import type { ContinuedEntryFacts } from '@omne-harness/model-contract'

export type CompactionSource = 'budget' | 'requested' | 'before-rewrite'

/** From where on one tenant has a request compacted before its upstream writes it anew whole. */
export type RewriteLine = Readonly<{
  /** How long after the request of the continued call its entry counts as gone, unless it is known to live; 0: disuse alone calls for none. */
  unusedMinutes: number
  /** The least share of the window, in percent, the history takes; what stands before it no compaction can make smaller. */
  sharePercent: number
}>

export const CHANGES_WHOLE = ['tool-set-changed', 'system-prompt-changed', 'model-changed']
const MINUTE_MS = 60_000

/** What has the upstream write a request anew whole: its beginning changed, or the entry it would read was left unused this long and is not known to live. */
export type Rewrite = Readonly<{ kind: 'changed' }> | Readonly<{ kind: 'unused'; quietMs: number }>

export function rewriteOf(
  prefixBreak: string,
  entry: ContinuedEntryFacts | undefined,
): Rewrite | null {
  if (CHANGES_WHOLE.includes(prefixBreak)) return { kind: 'changed' }
  if (entry === undefined || entry.alive === true || entry.quietMs === null) return null
  return entry.quietMs < MINUTE_MS ? null : { kind: 'unused', quietMs: entry.quietMs }
}

export function dueBeforeRewrite(
  rewrite: Rewrite,
  size: Readonly<{ tokens: bigint; window: bigint }>,
  line: RewriteLine,
): boolean {
  if (rewrite.kind === 'unused') {
    if (line.unusedMinutes === 0) return false
    if (rewrite.quietMs < line.unusedMinutes * MINUTE_MS) return false
  }
  return size.tokens * 100n >= size.window * BigInt(line.sharePercent)
}

export type CompactionQuestion = Readonly<{
  /** This preparation went through a compaction already, whether it was adopted or came to nothing. */
  entered: boolean
  overBudget: boolean
  requested: boolean
  beforeRewrite: boolean
}>

export type CompactionVerdict =
  | Readonly<{ kind: 'compact'; source: CompactionSource }>
  | Readonly<{ kind: 'cannot-fit' }>
  | Readonly<{ kind: 'none' }>

export function compactionVerdictOf(question: CompactionQuestion): CompactionVerdict {
  if (question.entered) return question.overBudget ? { kind: 'cannot-fit' } : { kind: 'none' }
  if (question.overBudget) return { kind: 'compact', source: 'budget' }
  if (question.requested) return { kind: 'compact', source: 'requested' }
  return question.beforeRewrite ? { kind: 'compact', source: 'before-rewrite' } : { kind: 'none' }
}
