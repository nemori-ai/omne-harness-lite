import { spentUnder } from './going-on.ts'
import { openGap, progressSummary } from './observe.ts'
import type { GoalRecord } from './record.ts'
import { renderReferences } from './render.ts'
import type { Broke, Pause, SpentUnit } from './state.ts'

const parts = (...lines: readonly (string | null)[]): string =>
  lines.filter((line): line is string => line !== null && line !== '').join('\n\n')

const gapOf = ({ body, readings, state }: GoalRecord): string =>
  openGap(body, readings, state.rounds)

const BROKE: Readonly<Record<Broke, string>> = {
  'kept-breaking': '这份工作接连中断，没能做到可以核对的一步。',
  'unit-paused': '这段对话的工作接连让服务进程意外退出，已经停止自动继续。先弄清是哪一步，再恢复。',
  'cannot-fit': '压缩过之后，上下文仍然装不进这个型号。换一个上下文更大的型号，再恢复。',
  'handoffs-spent':
    '这段对话交接的次数用完了，写满之后不能再接着做。打开「不限交接次数」（设置的「实验功能」里对全部对话，或这段对话的「更多」里只对它），再恢复。',
  'model-refused': '型号拒绝了这种请求，再发也是一样。换一个型号，再恢复。',
  'extension-stop': '一个拓展件要求停下。看过它为什么停，再恢复。',
}
const UNKNOWN_BREAK = '这份工作中断了，没能做到可以核对的一步。'

const COUNTED: Readonly<Record<SpentUnit, (amount: string) => string>> = {
  rounds: amount => `预算用完了：定的是${amount} 轮，都用了。`,
  examinations: amount => `预算用完了：定的是查验${amount} 次，都用了，还有要查的没查。`,
}
function spentReason(record: GoalRecord, spent: SpentUnit): string {
  const { body } = record
  if (spentUnder(record) === null) return '预算加过了，还停着：恢复它，就接着做。'
  const budget = body.exits.find(exit => exit.kind === 'budget')
  const amount = budget?.limits.find(({ unit }) => unit === spent)?.amount
  return COUNTED[spent](amount === undefined ? '' : ` ${String(amount)}`)
}

type Stopped = Extract<Pause, { by: 'verdict' }>

const personReason = ({ body }: GoalRecord, exit: Stopped['exit']): string => {
  const named = body.exits.find(entry => entry.id === exit)
  return `判定看到要你来定的情形出现了：[${String(exit)}] ${named?.statement ?? ''}`.trimEnd()
}
const stallReason = (stalled: number, idle: boolean): string =>
  idle || stalled === 0
    ? '这一次核对读到的与上一次完全一样：agent 没有再做任何事，再核对读数也不会变。'
    : `连续 ${String(stalled)} 次核对，agent 都做了事，差距却没有比最好的一次更近。`

function pauseReason(record: GoalRecord, stalled: number, pause: Stopped): string {
  switch (pause.row) {
    case 3:
      return spentReason(record, pause.spent ?? 'rounds')
    case 5:
      return personReason(record, pause.exit)
    case 6:
      return '判定认为照现在的条件它达不成：进展清单里写的阻碍被试过，仍然挡着。'
    case 7:
      return stallReason(stalled, pause.idle === true)
    case 8:
      return '隔着时间问了几次，判定都答不出，没法核对做没做到。'
    case 9:
      return pause.broke === undefined ? UNKNOWN_BREAK : BROKE[pause.broke]
  }
}

/** Why a goal stopped, in the words of whoever has to move it: the note, the notification and the panel say the same. Null: it did not stop, or the person stopped it. */
export function stopReason(record: GoalRecord): string | null {
  const { state } = record
  if (state.status === 'paused')
    return state.pause.by === 'verdict' ? pauseReason(record, state.stalled, state.pause) : null
  if (state.status !== 'settled' || state.outcome.kind !== 'aborted') return null
  return state.outcome.broke === undefined ? null : BROKE[state.outcome.broke]
}

/** The criteria that wait for nothing but the person: the goal is in progress and the last check left it at them. */
export function waitingForPerson(record: GoalRecord): readonly string[] {
  if (record.state.status !== 'active' || record.observed?.answer !== 'tell') return []
  return record.body.criteria
    .filter(({ id, evidence }) => {
      const value = record.readings.criteria[id]?.value
      return evidence.kind === 'person' && value !== 'holds' && value !== 'fails'
    })
    .map(({ id, statement }) => `- [${id}] ${statement}`)
}

function askingNote(record: GoalRecord): string | null {
  const waits = waitingForPerson(record)
  if (waits.length === 0) return null
  return parts(
    '能当场核对的都过了，剩下的等你看：',
    waits.join('\n'),
    '在目标面板上确认，或写一句哪里没做到。',
  )
}

/** The line left in the conversation when the goal is the person's to move: why it stopped, what is still open, or what they are to confirm. Null when it is not. */
export function handedNote(record: GoalRecord): string | null {
  const reason = stopReason(record)
  if (reason === null || record.state.status !== 'paused') return askingNote(record)
  const open = gapOf(record)
  const { pause } = record.state
  const [row, exit] = pause.by === 'verdict' ? [pause.row, pause.exit] : [null, null]
  const byExit = exit === null ? '' : `，或照 [${exit}] 收场`
  const ways =
    row === 3
      ? `要接着做，先加预算：在目标面板上写加多少，或者告诉我加多少。也可以取消这个目标${byExit}。`
      : `你可以恢复、修订或取消这个目标${byExit}。`
  return parts(
    `目标暂停了，交给你定。${reason}`,
    open === '' ? null : `还没合上的：\n${open}`,
    `这一轮到这里结束。${ways}`,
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
