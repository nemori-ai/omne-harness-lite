import type { Modifier } from '@omne-harness/computer-contract'

/** One step as it is carried out: which way it goes was chosen before. `turn`: the window is made the one that has the
 * keyboard in its own application first. */
export type HandStep =
  | Readonly<{
      do: 'click'
      element: string
      times: 1 | 2
      held: readonly Modifier[]
      turn: boolean
    }>
  | Readonly<{
      do: 'type'
      element: string
      text: string
      where: 'all' | 'end'
      finish: 'leave' | 'enter' | 'stay'
      turn: boolean
    }>
  | Readonly<{ do: 'key'; key: string; held: readonly Modifier[]; turn: boolean }>

export type HandRefusal =
  | 'gone'
  | 'stale'
  | 'no-such-key'
  | 'person-using'
  | 'not-the-key-window'
  | 'halted'
  | 'locked'
  | 'withheld'
  | 'no-answer'
export type HandAnswer =
  | Readonly<{ kind: 'sent'; kept: boolean }>
  | Readonly<{ kind: 'refused'; why: HandRefusal }>
  /** It was stopped after a part of it was sent. */
  | Readonly<{ kind: 'broken-off'; why: 'person-using' | 'halted' | 'locked' | null }>

export class HandsLost extends Error {
  readonly gone: boolean
  /** `gone`: with the program that acts itself, so that nobody can say what it still does. */
  constructor(gone: boolean) {
    super('nobody knows what became of this step')
    this.gone = gone
  }
}

/** The one program that acts. Nothing here may be asked again: a step whose answer is lost was perhaps carried out. */
export interface DesktopHands {
  act(
    order: Readonly<{ window: string; batch: string; number: number; step: HandStep }>,
  ): Promise<HandAnswer>
  /** Answers once no key of this batch can come any more, whether it was under way or still waited. */
  halt(batch: string): Promise<void>
}
