import { openGap, progressSummary } from './observe.ts'
import type { GoalRecord } from './record.ts'
import { renderReferences } from './render.ts'
import { STALL_LIMIT } from './verdict.ts'

const parts = (...lines: readonly (string | null)[]): string =>
  lines.filter((line): line is string => line !== null && line !== '').join('\n\n')

const gapOf = ({ body, readings, state }: GoalRecord): string =>
  openGap(body, readings, state.rounds)

function pauseReason(record: GoalRecord): string | null {
  const { state, body } = record
  if (state.status !== 'paused' || state.pause.by !== 'verdict') return null
  const { row, exit } = state.pause
  if (row === 5) {
    const named = body.exits.find(entry => entry.id === exit)
    return `判定看到要你来定的情形出现了：[${String(exit)}] ${named?.statement ?? ''}`.trimEnd()
  }
  if (row === 6) return '判定认为照现在的条件它达不成：进展清单里写的阻碍被试过，仍然挡着。'
  if (row === 7)
    return state.stalled >= STALL_LIMIT
      ? `连续 ${String(STALL_LIMIT)} 次核对，agent 都做了事，差距却没有比最好的一次更近。`
      : '这一次核对读到的与上一次完全一样：agent 没有再做任何事，再核对读数也不会变。'
  return '这一次判定答不出，没法核对做没做到。'
}

/** The line left in the conversation when a verdict hands the goal to the person: why it stopped and what is still open. Null for any other state. */
export function pausedNote(record: GoalRecord): string | null {
  const reason = pauseReason(record)
  if (reason === null || record.state.status !== 'paused') return null
  const open = gapOf(record)
  const { pause } = record.state
  const byExit = pause.by === 'verdict' && pause.exit !== null ? `，或照 [${pause.exit}] 收场` : ''
  return parts(
    `目标暂停了，交给你定。${reason}`,
    open === '' ? null : `还没合上的：\n${open}`,
    `这一轮到这里结束。你可以恢复、修订或取消这个目标${byExit}。`,
  )
}

const COMPACTED = 'The context of this session was compacted. Its goal still stands'
const TAKEN_OVER =
  'This session goes on with the work of an earlier session. The goal of that work still stands'

/** What the goal in progress is for, where the material is, what is still open. Null when none is in progress. */
function standingNote(record: GoalRecord, opening: string): string | null {
  if (record.state.status !== 'active') return null
  const references = renderReferences(record.body)
  const open = gapOf(record)
  const summary = progressSummary(record.body, record.readings, record.state)
  return parts(
    `${opening}, and your work is still checked against it each time you are about to stop.`,
    `Purpose: ${record.body.purpose}`,
    summary,
    references === '' ? null : `Where the material is:\n${references}`,
    open === '' ? null : `Still open:\n${open}`,
    'Goal show reads the whole goal, how far each entry is from done, and your progress list.',
  )
}

/** What the agent is told of the goal in progress after its context was compacted. */
export const compactedNote = (record: GoalRecord): string | null => standingNote(record, COMPACTED)
/** What the agent of the next session is told of the goal in progress before its first request. */
export const takenOverNote = (record: GoalRecord): string | null => standingNote(record, TAKEN_OVER)

function outcomeLabel(record: GoalRecord): string | null {
  const { state } = record
  if (state.status !== 'settled') return null
  const { kind } = state.outcome
  if (kind === 'achieved' || kind === 'cancelled') return null
  const label = kind === 'exit' ? `exit ${state.outcome.exit}` : kind
  return `Outcome of prior period: ${label} (${String(state.rounds)} rounds).`
}

function obstacleLabel(record: GoalRecord): string | null {
  const { obstacle } = record.progress
  if (obstacle === null) return null
  const tried = obstacle.tried.length === 0 ? '' : ` (tried: ${obstacle.tried.join(', ')})`
  return `Obstacle recorded in prior period: ${obstacle.what}${tried}`
}

export function priorPeriodNote(record: GoalRecord): string | null {
  const outcome = outcomeLabel(record)
  if (outcome === null) return null
  const open = gapOf(record)
  const deliverables = record.progress.deliverables
  return parts(
    outcome,
    open === '' ? null : `Unclosed from prior period:\n${open}`,
    obstacleLabel(record),
    deliverables.length === 0 ? null : `Deliverables from prior period: ${deliverables.join(', ')}`,
  )
}
