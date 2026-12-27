import { giveTurn, type LandingQueue } from '../src/landing-queue.ts'
import type { TurnsPlan } from './turns-world.ts'

/** Short lines come again and again: the long one gets in all the same, in the order they asked. */
export const LONG_AMONG_SHORT: TurnsPlan = { ends: 3 }
/** The agent of the long line or of a short one may be gone for good: the others go on. */
export const SOME_GONE: TurnsPlan = { ends: 2, mortal: ['long', 'short'] }
/** One line never passes the check: it comes to an end and is in nobody's way. */
export const ONE_FAILS: TurnsPlan = { ends: 2, failing: 'short' }
/** Agents are called away or too slow: nobody keeps the place, and nobody is sent back without end. */
export const ALL_SLOW: TurnsPlan = { ends: 2, isSlow: true }

/** One says that it is done with marks in its files, and gets nowhere: it comes to an end soon, and moves nobody's place. */
export const ONE_STUCK: TurnsPlan = { ends: 2, marked: 'short', stuck: 'short' }

const turned = (queue: LandingQueue): LandingQueue => ({
  ...queue,
  turns: queue.turns.map(turn => ({ ...turn, ticket: -turn.ticket })),
})

/** Each lacks one thing the design asks for. */
export const BROKEN_TURNS = {
  /** A line never keeps the place while it settles. */
  noHold: { ends: 6, limits: { holdAfter: 99 } },
  /** The one that asked last goes first. */
  noOrder: {
    ends: 3,
    give: queue => {
      const given = giveTurn(turned(queue))
      return given.place === queue.place ? queue : turned(given)
    },
  },
  /** The place is kept without a time. */
  noEnd: {
    ends: 3,
    afterSendBack: queue => ({ ...queue, place: { ...queue.place!, untilMs: null } }),
  },
  /** That it is sent back for the same as before is not seen. */
  noHeadway: { ends: 2, stuck: 'short', marked: 'short', causeOf: (_line, times) => `${times}` },
  /** A line is sent back however often. */
  noGivingUp: { ends: 2, failing: 'short', limits: { giveUpAfter: 99 } },
} as const satisfies Record<string, TurnsPlan>
