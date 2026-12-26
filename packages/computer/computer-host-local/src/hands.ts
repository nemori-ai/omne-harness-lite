import {
  HandsLost,
  type DesktopHands,
  type HandAnswer,
  type HandStep,
} from '@omne-harness/computer'
import { HelperFailed, HelperLate, HelperLost, type Helper } from './helper.ts'

export type HandWaits = Readonly<{
  /** For what comes before and after the keys of a step, and for each character of them. */
  stepMs: number
  characterMs: number
  haltMs: number
}>
/** An application may keep a step waiting for as long as it takes to read a window of it. */
export const DEFAULT_HAND_WAITS: HandWaits = { stepMs: 20_000, characterMs: 60, haltMs: 5_000 }

const lengthOf = (step: HandStep): number => (step.do === 'type' ? step.text.length : 0)

async function told(helper: Helper, what: string, input: object, waitMs: number) {
  try {
    return (await helper.ask(what, input, waitMs)).answer
  } catch (error) {
    if (error instanceof HelperLate || error instanceof HelperFailed) throw new HandsLost(false)
    if (error instanceof HelperLost) throw new HandsLost(true)
    throw error
  }
}

/** The hands of the helper. Whatever keeps an answer from coming leaves open what was done: it is never asked again. */
export function helperHands(helper: Helper, waits: HandWaits = DEFAULT_HAND_WAITS): DesktopHands {
  return {
    async act(order) {
      const waitMs = waits.stepMs + lengthOf(order.step) * waits.characterMs
      return (await told(helper, 'act', order, waitMs)) as HandAnswer
    },
    async use(window, inputs) {
      const length = inputs.reduce(
        (sum, input) => sum + ('text' in input ? input.text.length : 1),
        0,
      )
      const waitMs = waits.stepMs + length * waits.characterMs
      const came = await told(helper, 'use', { window, inputs }, waitMs)
      return came === null ? 'done' : came === 'gone' ? 'gone' : 'not-taken'
    },
    async leaves(window) {
      if (helper.here) await helper.ask('leaves', { window }, waits.haltMs)
    },
    async halt(batch) {
      // One that is gone sends no key any more, and need not come back to say so.
      if (!helper.here) return
      await helper.ask('halt', { batch }, waits.haltMs)
    },
    touched: heard => helper.whenTouched(heard),
  }
}
