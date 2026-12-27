import { STATE_LABELS } from '@omne-harness/ui-kit'
import type { WorkspaceLandingBody } from '@omne-harness/workspace-protocol'
import {
  ANOTHER,
  checkedWords,
  filesWords,
  NAMED,
  rawOfStop,
  shortNames,
  stopWords,
  whoseWords,
} from './copy-words.ts'
import { reasonSaid } from './reasons.ts'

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
  raw: string | null
}>

type Standing = Pick<LandingSaid, 'isOut' | 'standing' | 'isAt' | 'move' | 'isGoing' | 'raw'>
type Entangled = Extract<WorkspaceLandingBody['standing'], { kind: 'entangled' }>
const QUIET = {
  isOut: false,
  standing: null,
  isAt: null,
  move: null,
  isGoing: false,
  raw: null,
} as const

/** How far it went before it met what came later. */
function movedWords({ toward, moved, isUnseen }: Entangled): string {
  const isBack = toward === 'in'
  const some = moved.count === 0 ? null : filesWords(moved)
  if (isUnseen !== true) return some === null ? '' : `，${some} 已经${isBack ? '回来' : '退掉'}了`
  const far = `，停下时读不到源，不知道${isBack ? '放回' : '退'}到了哪`
  return some === null ? far : `${far}：${some} 可能${isBack ? '回来' : '退'}了，也可能没有`
}

function entangledSaid(standing: Entangled): Standing {
  const { toward, with: by, sorting } = standing
  const isBack = toward === 'in'
  const knot = `和${whoseWords(by) ?? '后来'}的改动连着`
  const some = movedWords(standing)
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
        move: isBack ? 'redo-landing' : 'undo-landing',
      }
    case 'not-sorted':
      return {
        ...QUIET,
        isOut: isBack,
        standing: `${knot}，没有理顺${some}`,
        move: 'sort-out-landing',
        raw: sorting.reason === '' ? null : sorting.reason,
      }
  }
}

type Settled = Extract<WorkspaceLandingBody['standing'], { kind: 'in' | 'out' }>

/** What it was last asked to do and did not. */
function couldNotSaid(
  { couldNot }: Settled,
  source: string,
): Pick<Standing, 'raw'> & Readonly<{ words: string | null }> {
  if (couldNot === undefined) return { words: null, raw: null }
  const { toward, why } = couldNot
  return {
    words: `上次没有${toward === 'out' ? '退成' : '放回来'}：${stopWords(why, source)}`,
    raw: rawOfStop(why),
  }
}

const together = (...said: readonly (string | null)[]): string | null =>
  said.filter(each => each !== null).join('；') || null

function standingSaid({ standing }: WorkspaceLandingBody, source: string): Standing {
  switch (standing.kind) {
    case 'in': {
      const { words, raw } = couldNotSaid(standing, source)
      return {
        ...QUIET,
        standing: together(standing.untilMs === null ? '过了期限，退不了了' : null, words),
        move: standing.untilMs === null ? null : 'undo-landing',
        raw,
      }
    }
    case 'out': {
      const { words, raw } = couldNotSaid(standing, source)
      return {
        ...QUIET,
        isOut: true,
        standing: together(
          standing.untilMs === null
            ? `${STATE_LABELS.takenBack}，过了期限，要不回来了`
            : STATE_LABELS.takenBack,
          words,
        ),
        move: standing.untilMs === null ? null : 'redo-landing',
        raw,
      }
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

/** Files it had made that were not where it had put them when it was taken out: nobody looked for them. */
function notThereNotes({ standing }: WorkspaceLandingBody): readonly string[] {
  if (standing.kind !== 'out' || standing.notThere === undefined) return []
  const { count, first } = standing.notThere
  const named = shortNames(first.slice(0, NAMED)).join('、')
  const which = `${named}${count > NAMED ? ' 等' : ''}`
  return [`它新建的 ${String(count)} 个文件退回时已经不在原处，可能被改了名，没有动：${which}`]
}

/** `source`: what the workspace it landed in is called. */
export function landingSaid(landing: WorkspaceLandingBody, source = '工作区'): LandingSaid {
  const standing = standingSaid(landing, source)
  const files = filesWords(landing.files)
  const checked = checkedWords(landing.checked)
  const partly = [...(landing.isPartly ? ['只合进来了一部分'] : []), ...notThereNotes(landing)]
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
  const unchecked =
    landing.checked.kind === 'unchecked' ? reasonSaid(landing.checked.reason).raw : null
  return {
    ...standing,
    raw: [standing.raw, unchecked].filter(each => each !== null).join('\n\n') || null,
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
