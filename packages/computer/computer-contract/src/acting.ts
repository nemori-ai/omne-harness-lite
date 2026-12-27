import type { ElementInfo, ElementRef, WindowFrame, WindowInfo, WindowRef } from './windows.ts'

export const MODIFIERS = ['cmd', 'shift', 'option', 'control'] as const
export type Modifier = (typeof MODIFIERS)[number]

/** An element, or a place in the last picture of the window: pixels from its top left corner. */
export type Spot = ElementRef | readonly [x: number, y: number]
export const SCROLLS = ['down', 'up', 'left', 'right'] as const

export const AWAITED = ['appears', 'gone', 'still'] as const

export type ActStep =
  /** `seconds`: how long the button stays down, or the key. */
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
  | Readonly<{ do: 'pick'; on: ElementRef; option: string }>
  | Readonly<{ do: 'set'; on: ElementRef; to: number | 'on' | 'off' }>
  | Readonly<{ do: 'select'; on: ElementRef; text: string | null }>
  | Readonly<{ do: 'menu'; path: readonly string[]; on: Spot | null }>
  /** `view`: as far as it takes to show `on`; null is the largest part of the window that scrolls. */
  | Readonly<{
      do: 'scroll'
      on: Spot | null
      by: (typeof SCROLLS)[number] | 'view'
      pages: number
      held?: readonly Modifier[]
    }>
  | Readonly<{ do: 'action'; on: ElementRef; name: string }>
  | Readonly<{ do: 'window'; to: 'minimized' | readonly [width: number, height: number] }>
  | Readonly<{ do: 'hover'; on: Spot }>
  /** Looks until these words stand in the window, stand there no more, or nothing in it moves. Nothing is done meanwhile. */
  | Readonly<{
      do: 'wait'
      until: (typeof AWAITED)[number]
      text: string | null
      seconds: number
    }>
  /** `via`: the places it goes through on the way, in one stroke. */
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
  'not-in-time',
] as const
export type StepRefusal = (typeof STEP_REFUSALS)[number]

/** What the application itself did after it took the input. That a value reads back as it was written is none. */
export type Proof = 'typed' | 'itself' | 'window' | 'elsewhere' | 'already' | 'awaited'

export type StepReport =
  | Readonly<{ end: 'done'; proof: Proof }>
  /** `has`: some of what there is instead; `more`: how many besides. `seenAt`: where it is in the picture of the report,
   * when only the way by its reference was refused and the way by its place is open. */
  | Readonly<{
      end: 'refused'
      why: StepRefusal
      has?: readonly string[]
      more?: number
      seenAt?: readonly [x: number, y: number]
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
  frame: WindowFrame | null
}>
