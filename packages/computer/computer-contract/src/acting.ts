import type { ElementInfo, ElementRef, WindowFrame, WindowInfo, WindowRef } from './windows.ts'

export const MODIFIERS = ['cmd', 'shift', 'option', 'control'] as const
export type Modifier = (typeof MODIFIERS)[number]

export type ActStep =
  | Readonly<{ do: 'click'; on: ElementRef; times: 1 | 2; held: readonly Modifier[] }>
  /** `where`: over all that is there, or after it. `finish`: whether the field is left, which is when most take it over. */
  | Readonly<{
      do: 'fill'
      on: ElementRef
      text: string
      where: 'all' | 'end'
      finish: 'leave' | 'enter' | 'stay'
    }>
  | Readonly<{ do: 'press'; key: string; held: readonly Modifier[] }>

/** Why one step was not done: nothing of it was sent. */
export const STEP_REFUSALS = [
  'stale',
  'disabled',
  'unfit',
  'no-such-key',
  'no-quiet-way',
  'person-using',
  'closed',
  'not-answering',
  'withheld',
] as const
export type StepRefusal = (typeof STEP_REFUSALS)[number]

/** What the application itself did after it took the input. That a value reads back as it was written is none. */
export type Proof = 'typed' | 'itself' | 'window' | 'elsewhere'

export type StepReport =
  | Readonly<{ end: 'done'; proof: Proof }>
  | Readonly<{ end: 'refused'; why: StepRefusal }>
  | Readonly<{ end: 'sent' | 'unknown' | 'not-done' }>

/** Why the steps after the last one done were not. */
export type Stopped =
  | 'refused'
  | 'unknown'
  | 'unseen'
  | 'locked'
  | 'person'
  | 'cancelled'
  | 'overdue'
  | 'closed'
  | 'helper'

export type Change = Readonly<{
  appeared: readonly ElementInfo[]
  changed: readonly ElementInfo[]
  gone: number
  /** So many more appeared or changed than are listed. */
  more: number
  windows: readonly WindowInfo[]
}>

export type ActReport = Readonly<{
  window: WindowRef
  steps: readonly StepReport[]
  stopped: Stopped | null
  /** Null when the window could not be read afterwards. */
  change: Change | null
  frame: WindowFrame | null
}>
