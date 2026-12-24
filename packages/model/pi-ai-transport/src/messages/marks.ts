import type { FollowUp } from '@omne-harness/model-contract'

export type MarkLayout = Readonly<{
  tools: number
  system: number
  turns: readonly Readonly<{ role: string; parts: number }>[]
}>
/** What this request knows of the one it continues: whether it begins with all of it, and the live marks it still has. */
export type MarkBelief = Readonly<{ extends: boolean; held: readonly number[] }>

// Measured through the gateway on 2026-12-07: a mark read the entry 21 parts before it, not 22.
export const MARK_REACH = 15
export const MARK_SLOTS = 4

const unique = (positions: readonly (number | null)[]): number[] =>
  positions.filter((at): at is number => at !== null)

/** The end of the request this one continues, as its turns show it: the last user turn before the last answer. */
function previousEnd(layout: MarkLayout, start: number): number | null {
  const { turns } = layout
  const answered = turns.findLastIndex(turn => turn.role === 'assistant')
  const asked = turns.findLastIndex((turn, index) => index < answered && turn.role === 'user')
  if (asked < 0) return null
  const ends = turns.slice(0, asked + 1).reduce((sum, turn) => sum + turn.parts, start)
  const after = turns.slice(asked + 1).reduce((sum, turn) => sum + turn.parts, 0)
  return after > MARK_REACH ? ends : null
}

// At most four, in this order: the end; the end before when the end does not reach it; the system; the last live
// mark the request still begins with; the tools. With no follow-up it marks only positions left live, and writes nothing.
export function cacheMarks(
  layout: MarkLayout,
  belief: MarkBelief | null,
  followUp: FollowUp,
): readonly number[] {
  const start = layout.tools + layout.system
  if (followUp === 'opening') {
    const [first, second] = layout.turns
    const opening = second === undefined ? start : start + (first?.parts ?? 0)
    return opening > 0 ? [opening] : []
  }
  const length = layout.turns.reduce((sum, turn) => sum + turn.parts, start)
  const held = new Set(belief?.held ?? [])
  const live = (at: number): boolean => followUp === 'expected' || held.has(at)
  const tools = layout.tools > 0 && live(layout.tools) ? layout.tools : null
  const system = layout.system > 0 && live(start) ? start : null
  const history = [...held].filter(at => at > start && at <= length)
  const writes = followUp === 'expected'
  const anchor =
    history.length > 0 && (!writes || belief?.extends === false) ? Math.max(...history) : null
  const ranked = unique([
    writes && length > start ? length : null,
    writes ? previousEnd(layout, start) : null,
    system,
    anchor,
    tools,
  ])
  return [...new Set(ranked)].slice(0, MARK_SLOTS)
}
