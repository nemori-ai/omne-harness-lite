import { COPY_SCRIPTS } from '../src/transactions/copy-scripts.ts'
import type { Plan } from './commits-world.ts'

const NONE = { passes: 1, early: 0, undoings: 0, stops: 0 } as const

/** One line that lands again and again, with what comes in before its steps, and a stop. */
export const ONE_LINE: Plan = { ...NONE, lines: ['a'], passes: 2, early: 1, stops: 1 }
export const TWO_LINES: Plan = { ...NONE, lines: ['a', 'b'], stops: 1 }
export const TAKES_OUT: Plan = { ...NONE, lines: ['a', 'b'], undoings: 1 }
export const OUT_AND_IN: Plan = { ...NONE, lines: ['a'], undoings: 2, stops: 1 }
export const ENDS_EARLY: Plan = { ...ONE_LINE, closes: true, goesBack: true }

const { 'call-away': callAway, 'close-copy': closeCopy, 'took-in': tookIn } = COPY_SCRIPTS
const { 'end-landing': endLanding, 'end-undoing': endUndoing } = COPY_SCRIPTS
const { 'next-turn': nextTurn } = COPY_SCRIPTS

/** The same, small enough for a model checker that reads the source itself. */
export const STOPS: Plan = { ...NONE, lines: ['a'], stops: 1 }
export const UNDOES: Plan = { ...NONE, lines: ['a'], undoings: 1 }
export const TAKES_IN: Plan = { ...NONE, lines: ['a'], early: 1 }

/** Each leaves out one thing a commit has to do with the rest of it. */
export const BROKEN = {
  /** Whoever waits for the attempt that was called away is never told. */
  calledAwayUnsaid: {
    ...STOPS,
    scripts: {
      'call-away': (txn, command) =>
        callAway({ ...txn, insertOperation: () => undefined }, command),
    },
  },
  /** The one that has the place is discarded and keeps it: all after it wait. */
  closedInPlace: {
    ...STOPS,
    closes: true,
    scripts: {
      'close-copy': (txn, command) => closeCopy({ ...txn, putStanding: () => undefined }, command),
    },
  },
  /** What came in before a step is taken for finished only where the copy is as it was. */
  takingLeft: {
    ...ENDS_EARLY,
    scripts: {
      'took-in': (txn, command) => {
        const { more, origin } = txn.copy(command.copy)!
        return more.taking !== null && origin.base === more.taking.base
          ? { kind: 'stale' }
          : tookIn(txn, command)
      },
    },
  },
  /** A landing that was stopped with a part in the source says nothing of that. */
  halfUntold: {
    ...STOPS,
    scripts: {
      'end-landing': (txn, command) =>
        endLanding({ ...txn, insertTelling: () => undefined }, command),
    },
  },
  /** One is told of an undoing twice, by whoever goes on after a stop. */
  toldTwice: {
    ...OUT_AND_IN,
    scripts: {
      'end-undoing': (txn, command) =>
        endUndoing(
          {
            ...txn,
            insertTelling: telling =>
              txn.insertTelling({ ...telling, telling: `${telling.landing}:undone` }),
          },
          command,
        ),
    },
  },
  /** The place is handed on and nothing says that it is due: nobody looks before the next one asks. */
  notDue: {
    ...TWO_LINES,
    scripts: {
      'next-turn': (txn, command) =>
        nextTurn({ ...txn, putStanding: standing => txn.putStanding(standing, null) }, command),
    },
  },
} satisfies Readonly<Record<string, Plan>>
