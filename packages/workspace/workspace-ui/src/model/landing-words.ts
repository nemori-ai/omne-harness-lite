import { STATE_LABELS } from '@omne-harness/ui-kit'
import type { WorkspaceLandingBody } from '@omne-harness/workspace-protocol'
import { ANOTHER, checkedWords, filesWords, reasonOf, whoseWords } from './copy-words.ts'

/** What a person can do with a landing now. */
export type LandingMove = 'undo-landing' | 'redo-landing' | 'sort-out-landing'
export type LandingSaid = Readonly<{
  name: string
  files: string
  checked: string
  isChecked: boolean
  command: string | null
  isOut: boolean
  /** How it stands, when it is not simply in. `isAt`: another landing that tells more. */
  standing: string | null
  isAt: string | null
  /** What else there is to know of it. */
  notes: readonly string[]
  /** While it is on its way there, `isGoing`, it is what it was asked to do. */
  move: LandingMove | null
  isGoing: boolean
}>

type Standing = Pick<LandingSaid, 'isOut' | 'standing' | 'isAt' | 'move' | 'isGoing'>
type Entangled = Extract<WorkspaceLandingBody['standing'], { kind: 'entangled' }>
const QUIET = { isOut: false, standing: null, isAt: null, move: null, isGoing: false } as const

function entangledSaid({ toward, with: by, moved, sorting }: Entangled): Standing {
  const isBack = toward === 'in'
  const knot = `和${whoseWords(by) ?? '后来'}的改动连着`
  const some = moved.count === 0 ? '' : `，${filesWords(moved)} 已经${isBack ? '回来' : '退掉'}了`
  switch (sorting.kind) {
    case 'asked':
      return { ...QUIET, isOut: isBack, standing: `${knot}，正在理顺${some}` }
    case 'nobody':
      return {
        ...QUIET,
        isOut: isBack,
        standing: `${knot}，还没有谁来理顺${some}`,
        move: 'sort-out-landing',
      }
    case 'sorted':
      return {
        ...QUIET,
        isOut: !isBack,
        standing: isBack ? '已由 agent 放回来' : '已由 agent 拿掉',
        isAt: sorting.landing,
      }
    case 'not-sorted': {
      const reason = reasonOf(sorting.reason)
      return {
        ...QUIET,
        isOut: isBack,
        standing: `${knot}，没有理顺${reason === null ? '' : `：${reason}`}${some}`,
        move: 'sort-out-landing',
      }
    }
  }
}

function standingSaid({ standing }: WorkspaceLandingBody): Standing {
  switch (standing.kind) {
    case 'in':
      return {
        ...QUIET,
        standing: standing.untilMs === null ? '过了期限，退不了了' : null,
        move: standing.untilMs === null ? null : 'undo-landing',
      }
    case 'out':
      return {
        ...QUIET,
        isOut: true,
        standing:
          standing.untilMs === null
            ? `${STATE_LABELS.takenBack}，过了期限，要不回来了`
            : STATE_LABELS.takenBack,
        move: standing.untilMs === null ? null : 'redo-landing',
      }
    case 'going': {
      const { toward, waitsFor } = standing
      const who = waitsFor === null ? null : whoseWords([waitsFor])
      const wait = who === null ? '' : `，等${who}写完`
      return {
        ...QUIET,
        isOut: toward === 'in',
        standing: `${toward === 'out' ? '正在退回' : '正在放回来'}${wait}`,
        move: toward === 'out' ? 'undo-landing' : 'redo-landing',
        isGoing: true,
      }
    }
    case 'entangled':
      return entangledSaid(standing)
  }
}

export function landingSaid(landing: WorkspaceLandingBody): LandingSaid {
  const standing = standingSaid(landing)
  const files = filesWords(landing.files)
  const checked = checkedWords(landing.checked)
  const partly = landing.isPartly ? ['只合进来了一部分'] : []
  if (landing.kind !== 'own')
    return {
      ...standing,
      name: ANOTHER,
      files,
      checked,
      isChecked: landing.checked === 'passed',
      command: null,
      notes: partly,
      move: landing.mayUndo ? standing.move : null,
    }
  return {
    ...standing,
    name: landing.name,
    files,
    checked,
    isChecked: landing.checked.kind === 'passed',
    command: landing.checked.kind === 'passed' ? landing.checked.command : null,
    notes: [
      ...partly,
      ...(landing.commits === 0
        ? []
        : [`里面有 ${String(landing.commits)} 个提交不在任何分支上，要留就在它那一份里提到分支上`]),
    ],
  }
}
