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
  raw: string | null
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

type OwnCopy = Extract<WorkspaceCopyBody, { kind: 'own' }>

/** What is done in it now; where nothing was since something came into it, what came. */
function nowIn({ stage, marks }: OwnCopy, doing: Doing): string | null {
  if (stage.kind !== 'working' && stage.kind !== 'rework') return null
  const last = marks.at(-1)
  const now = doingSince(doing, last?.atMs ?? 0)
  return now === null && stage.kind === 'working' && last?.kind === 'took' ? tookWords(last) : now
}

/** What each line says of itself, with what its session does now and what of it landed. */
export function laneSaid(
  copy: WorkspaceCopyBody,
  given: Readonly<{ source: string; doing: Doing; landed: WorkspaceLandingBody | null }>,
): LaneSaid {
  const { source, doing, landed } = given
  const from = `从 ${source} 分出去`
  if (copy.kind !== 'own')
    return {
      name: ANOTHER,
      standing: stageStanding(copy.stage),
      why: null,
      doing: null,
      told: from,
      raw: null,
    }
  const standing = standingOf(copy.stage, source)
  const isIn = standing.state === 'landed' && landed !== null
  return {
    name: copy.name,
    standing,
    why: isIn ? `改了 ${filesWords(landed.files)}` : standing.why,
    doing: nowIn(copy, doing),
    told: [from, ...copy.marks.map(markWords)].join('；'),
    raw: standing.raw ?? null,
  }
}
