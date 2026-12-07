import type { ForkPoint } from './fork.ts'

/** A row of a view as a fork point sees it: its role, the calls it makes and the calls it answers. */
export type ForkRow = Readonly<{
  role: string
  calls: readonly string[]
  answers: readonly string[]
}>

/** The newest rows judged: one assistant message with all its results, and the inputs delivered after them. */
export const FORK_SETTLED_WINDOW = 64

const CALL_PARTS: ReadonlySet<unknown> = new Set([
  'tool_call',
  'tool_call_incomplete',
  'tool_call_unparsed',
])

/** The row of a message of a view; a compaction summary is stored as no message and makes no call. */
export function forkRowOf(message: unknown): ForkRow {
  const { role, blocks } = (message ?? {}) as { role?: unknown; blocks?: unknown }
  const parts = (Array.isArray(blocks) ? blocks : []) as readonly Readonly<
    Record<string, unknown>
  >[]
  const ids = (kept: (kind: unknown) => boolean) =>
    parts.flatMap(part =>
      kept(part['kind']) && typeof part['callId'] === 'string' ? [part['callId']] : [],
    )
  return {
    role: typeof role === 'string' ? role : 'compaction',
    calls: role === 'assistant' ? ids(kind => CALL_PARTS.has(kind)) : [],
    answers: ids(kind => kind === 'tool_result'),
  }
}

/** Whether no tool call waits for its result at the row `upper`, from the newest rows up to it in order. A new
 * assistant message follows only a whole input, so only the calls of the last one can be open. */
export function settledAt(rows: readonly ForkRow[], upper: string): boolean {
  const at = rows.findLastIndex(row => row.role === 'assistant')
  if (at < 0) return BigInt(rows.length) >= BigInt(upper)
  const answered = new Set(rows.slice(at + 1).flatMap(row => row.answers))
  return rows[at]!.calls.every(call => answered.has(call))
}

/** The point at the end of a view, `rows` its newest rows: none while a call of it waits for its result. */
export function forkPointAtEnd(
  epoch: string,
  view: Readonly<{ upper: string; rows: readonly ForkRow[] }>,
  tail: string,
): ForkPoint | null {
  if (BigInt(view.upper) < 1n || !settledAt(view.rows, view.upper)) return null
  return { epoch, upper: view.upper, position: tail }
}
