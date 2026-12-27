import { STATE_LABELS } from '@omne-harness/ui-kit'
import type {
  WorkspaceCopyBody,
  WorkspaceCopyMarkBody,
  WorkspaceLandingBody,
} from '@omne-harness/workspace-protocol'
import {
  ANOTHER,
  filesWords,
  stageStanding,
  standingOf,
  tookWords,
  type Standing,
} from './copy-words.ts'
import type { Doing } from '../ports.ts'

/** One line of work as a person reads it. `why`: what stands behind the word. `doing`: the one thing done now. */
export type LaneSaid = Readonly<{
  name: string
  standing: Standing
  why: string | null
  doing: string | null
  told: string
}>

const SENT_BACK = {
  clashing: '撞上了，退回去返工',
  'markers-left': '冲突没解完，退回去返工',
  'still-changing': '还有程序在写，退回去返工',
  'brought-in': '带进来了新东西，要再看一遍',
  'check-failed': '检查没过，退回去返工',
  unchecked: '没验成，退回去返工',
  'settings-unreadable': '检查没法跑，退回去返工',
} as const satisfies Record<Extract<WorkspaceCopyMarkBody, { kind: 'sent-back' }>['why'], string>

function markWords(mark: WorkspaceCopyMarkBody): string {
  switch (mark.kind) {
    case 'took':
      return tookWords(mark)
    case 'sent-back':
      return SENT_BACK[mark.why]
    case 'landed':
      return STATE_LABELS.landed
  }
}

/** What was done after the last thing that happened to the copy; what was done before it says nothing of it. */
function doingSince(doing: Doing, sinceMs: number): string | null {
  if (doing.kind !== 'doing' || doing.atMs < sinceMs) return null
  return doing.result === null ? doing.words : `${doing.words}，${doing.result}`
}

/** What each line says of itself, with what its session does now and what of it landed. */
export function laneSaid(
  copy: WorkspaceCopyBody,
  given: Readonly<{ source: string; doing: Doing; landed: WorkspaceLandingBody | null }>,
): LaneSaid {
  const { source, doing, landed } = given
  if (copy.kind !== 'own') {
    const standing = stageStanding(copy.stage)
    return { name: ANOTHER, standing, why: null, doing: null, told: `从 ${source} 分出去` }
  }
  const { name, stage, marks } = copy
  const standing = standingOf(stage, source)
  const told = [`从 ${source} 分出去`, ...marks.map(markWords)].join('；')
  const last = marks.at(-1)
  const said = { name, standing, told, why: standing.why, doing: null }
  switch (stage.kind) {
    case 'working': {
      const now = doingSince(doing, last?.atMs ?? 0)
      return now === null && last?.kind === 'took'
        ? { ...said, doing: tookWords(last) }
        : { ...said, doing: now }
    }
    case 'rework':
      return { ...said, doing: doingSince(doing, last?.atMs ?? 0) }
    case 'done':
    case 'closed':
      return standing.state === 'landed' && landed !== null
        ? { ...said, why: `改了 ${filesWords(landed.files)}` }
        : said
    default:
      return said
  }
}
