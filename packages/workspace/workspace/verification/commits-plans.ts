import { COPY_SCRIPTS } from '../src/transactions/copy-scripts.ts'
import type { CopyRecord } from '../src/copy-txn.ts'
import type { WorkspaceTxn } from '../src/txn.ts'
import type { Plan } from './commits-world.ts'

const NONE = { passes: 1, early: 0, undoings: 0, stops: 0 } as const

/** One line that lands again and again, with what comes in before its steps, and a stop. */
export const ONE_LINE: Plan = { ...NONE, lines: ['a'], passes: 2, early: 1, stops: 1 }
export const TWO_LINES: Plan = { ...NONE, lines: ['a', 'b'], stops: 1 }
export const TAKES_OUT: Plan = { ...NONE, lines: ['a', 'b'], undoings: 1 }
export const OUT_AND_IN: Plan = { ...NONE, lines: ['a'], undoings: 2, stops: 1 }
export const ENDS_EARLY: Plan = { ...ONE_LINE, closes: true, goesBack: true }

/** One line that is sent back until it is given up. */
export const GIVES_UP: Plan = { ...NONE, lines: ['a'], passes: 3 }

/** What comes in clashes, and its landing may end before that is told. */
export const CLASHES: Plan = { ...NONE, lines: ['a'], passes: 2, early: 1, stops: 1, clashes: true }
/** Discarded at whatever moment, and brought back. */
export const COMES_BACK: Plan = {
  ...NONE,
  lines: ['a'],
  passes: 2,
  early: 1,
  stops: 1,
  closes: true,
  backs: 1,
}

const { 'call-away': callAway, 'close-copy': closeCopy, 'took-in': tookIn } = COPY_SCRIPTS
const { 'end-landing': endLanding, 'end-undoing': endUndoing } = COPY_SCRIPTS
const { 'next-turn': nextTurn, 'go-back': goBack, 'send-back': sendBack } = COPY_SCRIPTS

const whole = (record: CopyRecord): CopyRecord => ({
  ...record,
  more: { ...record.more, taking: null },
})
/** Nothing of what came in halfway is kept by what it does to a copy. */
const forgetting = (txn: WorkspaceTxn): WorkspaceTxn => ({
  ...txn,
  updateCopy: record => txn.updateCopy(whole(record)),
})

/** The same, small enough for a model checker that reads the source itself. */
export const STOPS: Plan = { ...NONE, lines: ['a'], stops: 1 }
export const UNDOES: Plan = { ...NONE, lines: ['a'], undoings: 1 }
export const TAKES_IN: Plan = { ...NONE, lines: ['a'], early: 1 }

/** Each leaves out one thing a commit has to do with the rest of it. */
export const BROKEN = {
  /** The landing it came in with has its end, and with it goes what is known of the half. */
  halfForgotten: {
    ...STOPS,
    scripts: { 'end-landing': (txn, command) => endLanding(forgetting(txn), command) },
  },
  /** The same where the copy is discarded, for whoever brings it back. */
  halfForgottenClosed: {
    ...STOPS,
    closes: true,
    scripts: { 'close-copy': (txn, command) => closeCopy(forgetting(txn), command) },
  },
  /** It goes back from half of what came in as though that were a state of its own. */
  wentBackFromHalf: {
    ...ENDS_EARLY,
    scripts: {
      'go-back': (txn, command) => {
        const copy = (name: typeof command.copy) => {
          const record = txn.copy(name)
          return record === null ? null : whole(record)
        }
        return goBack({ ...txn, copy }, command)
      },
    },
  },
  /** Whoever is through with one half says so of whichever is there by then. */
  anothersHalf: {
    ...ONE_LINE,
    scripts: {
      'took-in': (txn, command) => {
        const { taking } = txn.copy(command.copy)!.more
        return tookIn(txn, { ...command, taking: taking ?? command.taking })
      },
    },
  },
  /** What came in clashed, and whoever brought in the rest of it says nothing of that. */
  clashUntold: {
    ...CLASHES,
    scripts: { 'took-in': (txn, command) => tookIn(txn, { ...command, clash: null }) },
  },
  /** What was sent back is whole in the copy, and on record as half where that gives it up. */
  givenUpHalf: {
    ...GIVES_UP,
    scripts: {
      'send-back': (txn, command) => {
        const [known] = txn.standing(command.source)!.asks
        const { taking } = txn.copy(known!.copy)!.more
        const answer = sendBack(txn, command)
        const now = txn.copy(known!.copy)!
        if (answer.kind === 'sent-back' && answer.end.kind === 'stopped')
          txn.updateCopy({ ...now, more: { ...now.more, taking } })
        return answer
      },
    },
  },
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
        return origin.base === more.taking?.base ? { kind: 'stale' } : tookIn(txn, command)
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
