import type {
  ElementInfo,
  ElementRef,
  Found,
  WindowFrame,
  WindowInfo,
  WindowRef,
} from './windows.ts'

export const MODIFIERS = ['cmd', 'shift', 'option', 'control'] as const
export type Modifier = (typeof MODIFIERS)[number]

/** An element, or a place in the last picture of the window: pixels from its top left corner. */
export type Called = Readonly<{ called: string; role: string | null }>
type Element = ElementRef | Called
export type Spot = Element | readonly [x: number, y: number]
export const SCROLLS = ['down', 'up', 'left', 'right'] as const

export const AWAITED = ['appears', 'gone', 'still'] as const

export type ActStep =
  | Readonly<{
      do: 'click'
      on: Spot
      times: 1 | 2 | 3
      held: readonly Modifier[]
      seconds?: number
    }>
  /** `where`: over all that is there, or after it. `finish`: whether the field is left, which is when most take it over. */
  | Readonly<{
      do: 'fill'
      on: Spot
      text: string
      where: 'all' | 'end'
      finish: 'leave' | 'enter' | 'stay'
    }>
  | Readonly<{ do: 'press'; key: string; held: readonly Modifier[]; seconds?: number }>
  | Readonly<{ do: 'pick'; on: Element; option: string }>
  | Readonly<{ do: 'set'; on: Element; to: number | 'on' | 'off' }>
  | Readonly<{ do: 'select'; on: Element; text: string | null }>
  | Readonly<{ do: 'menu'; path: readonly string[]; on: Spot | null }>
  /** `view`: as far as it takes to show `on`; null is the largest part of the window that scrolls. */
  | Readonly<{
      do: 'scroll'
      on: Spot | null
      by: (typeof SCROLLS)[number] | 'view'
      pages: number
      held?: readonly Modifier[]
    }>
  | Readonly<{ do: 'action'; on: Element; name: string }>
  | Readonly<{ do: 'window'; to: 'minimized' | readonly [width: number, height: number] }>
  | Readonly<{ do: 'hover'; on: Spot }>
  | Readonly<{
      do: 'wait'
      until: (typeof AWAITED)[number]
      text: string | null
      seconds: number
    }>
  | Readonly<{ do: 'drag'; from: Spot; to: Spot; via?: readonly Spot[] }>

export function spotsOf(step: ActStep): readonly Spot[] {
  if (step.do === 'drag') return [step.from, step.to, ...(step.via ?? [])]
  return 'on' in step && step.on !== null ? [step.on] : []
}

export const STEP_REFUSALS = [
  'stale',
  'disabled',
  'unfit',
  'for-the-person',
  'out-of-view',
  'no-such-key',
  'no-quiet-way',
  'touches-person',
  'secret',
  'person-using',
  'closed',
  'not-answering',
  'withheld',
  'opens-menu',
  'one-at-a-time',
  'no-such-choice',
  'not-there',
  'several',
  'not-in-time',
] as const
export type StepRefusal = (typeof STEP_REFUSALS)[number]

/** What else may come to the same in this window: a choice named, an action asked for, a click by
 * the reference of what is there or by its place, keys, the menu bar. */
export const OTHER_WAYS = ['pick', 'action', 'reference', 'place', 'keys', 'menu'] as const
export type OtherWay = (typeof OTHER_WAYS)[number]

/** What the application itself did after it took the input. That a value reads back as it was written is none. */
export type Proof = 'typed' | 'itself' | 'window' | 'elsewhere' | 'keyboard' | 'already' | 'awaited'

export type StepReport =
  /** `went`: where the keyboard is since, for one that moved it. */
  | Readonly<{ end: 'done'; proof: Proof; went?: ElementInfo }>
  /** `has`: some of what there is instead, `more`: how many besides; `among`: those called so; `seenAt`: its place in the picture;
   * `open`: where one way does not go, the others that do now. */
  | Readonly<{
      end: 'refused'
      why: StepRefusal
      has?: readonly string[]
      more?: number
      seenAt?: readonly [x: number, y: number]
      among?: readonly ElementInfo[]
      open?: readonly OtherWay[]
    }>
  | Readonly<{ end: 'sent' | 'unknown' | 'not-done' }>

/** Why the steps after the last one done were not. */
export type Stopped =
  | 'refused'
  | 'unknown'
  | 'unseen'
  | 'locked'
  | 'taken'
  | 'person'
  | 'cancelled'
  | 'overdue'
  | 'closed'
  | 'helper'
  | 'seat'

export type Change = Readonly<{
  appeared: readonly ElementInfo[]
  changed: readonly ElementInfo[]
  gone: number
  more: number
  windows: readonly WindowInfo[]
}>

export type ActReport = Readonly<{
  window: WindowRef
  steps: readonly StepReport[]
  stopped: Stopped | null
  change: Change | null
  shown: Found | null
  /** 'same': nothing in it is other than in the last one of this window that was given. */
  frame: WindowFrame | 'same' | null
}>
