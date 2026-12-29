import type { ActStep, Modifier, PersonInput } from '@omne-harness/computer-contract'

/** `size`: of the window when the picture was taken, for a place in one of another size is another place. */
export type HandSpot =
  | Readonly<{ element: string }>
  | Readonly<{ point: readonly [number, number]; size: readonly [number, number] }>
type On<K extends string> = Readonly<{ do: K; element: string }>
type Turning = Readonly<{ turn: boolean; asleep?: true }>
/** One step as it is carried out: which way it goes was chosen before. `turn`: the window gets the keyboard first, but for one
 * that is left `asleep`, for its application comes up when it is woken. */
export type HandStep =
  | (Readonly<{
      do: 'click'
      at: HandSpot
      times: 1 | 2 | 3
      held: readonly Modifier[]
      seconds?: number
    }> &
      Turning)
  | (Readonly<{
      do: 'type'
      at: HandSpot
      text: string
      where: 'all' | 'end'
      finish: 'leave' | 'enter' | 'stay'
    }> &
      Turning)
  | (Readonly<{ do: 'key'; key: string; held: readonly Modifier[]; seconds?: number }> & Turning)
  | (On<'pick'> & Readonly<{ option: string }> & Turning)
  | (On<'set'> & Readonly<{ to: number | 'on' | 'off' }>)
  | (On<'select'> & Readonly<{ text: string | null }>)
  | (On<'rows'> & Readonly<{ how: 'add' | 'range' }>)
  | (On<'action'> & Readonly<{ name: string }>)
  | Readonly<{ do: 'menu'; path: readonly string[] }>
  | Readonly<{ do: 'hover'; at: HandSpot }>
  | (Readonly<{ do: 'menu-of'; at: HandSpot; path: readonly string[] }> & Turning)
  | Readonly<{
      do: 'scroll'
      element: string | null
      at?: HandSpot
      held?: readonly Modifier[]
      by: Extract<ActStep, { do: 'scroll' }>['by']
      pages: number
    }>
  | Readonly<{ do: 'window'; to: Extract<ActStep, { do: 'window' }>['to'] }>
  | (Readonly<{ do: 'drag'; from: HandSpot; to: HandSpot; via?: readonly HandSpot[] }> & Turning)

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
  | 'disabled'
  | 'unfit'
  | 'touches-person'
  | 'secret'
  | 'for-the-person'
  | 'out-of-view'
  | 'opens-menu'
  | 'one-at-a-time'
  | 'no-such-choice'
export type StepPlace = readonly [number, number]
export type HandAnswer =
  | Readonly<{ kind: 'sent'; kept: boolean; at?: StepPlace }>
  | Readonly<{ kind: 'already' }>
  | Readonly<{ kind: 'refused'; why: HandRefusal; has?: readonly string[]; more?: number }>
  | Readonly<{
      kind: 'broken-off'
      why: 'person-using' | 'halted' | 'locked' | null
      at?: StepPlace
    }>

export class HandsLost extends Error {
  readonly gone: boolean
  constructor(gone: boolean) {
    super('nobody knows what became of this step')
    this.gone = gone
  }
}

export type Touch = Readonly<{ batch: string; number: number; what: string }>
/** The one program that acts. Nothing here may be asked again: a step whose answer is lost was perhaps carried out. */
export interface DesktopHands {
  act(
    order: Readonly<{
      window: string
      batch: string
      number: number
      step: HandStep
      marks?: true
    }>,
  ): Promise<HandAnswer>
  /** Answers once no key of this batch can come any more, whether it was under way or still waited. An application that is
   * started or handed a file under this name is not, unless the system was asked already. */
  halt(batch: string): Promise<void>
  use(window: string, inputs: readonly PersonInput[]): Promise<'done' | 'gone' | 'not-taken'>
  leaves(window: string): Promise<void>
  /** Heard while the step is done or shortly after it; what it took is given back. */
  touched(heard: (touch: Touch) => void): void
}
