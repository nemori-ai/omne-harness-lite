import {
  landingModel,
  pathOf,
  RULES,
  squeezed,
  START,
  type Plan,
  type Rules,
  type World,
} from './landing-world.ts'

const settles = { a1: 'a1x', b1: 'b1x', a2: 'a2x' }

/** One copy and a person who touch the same place: it clashes, is written over, stops and is undone in every order. */
export const ONE_CLASHES: Plan = {
  edits: [
    { id: 'a1', by: 'a', path: 'p' },
    { id: 'a2', by: 'a', path: 'q' },
    { id: 'm1', by: 'person', path: 'p' },
  ],
  clashes: [['a1', 'm1']],
  again: settles,
  undoings: 1,
  races: 1,
  stops: 1,
  landings: 2,
}

/** Two copies that touch the same place: the later one is settled again, and either can be undone. */
export const TWO_CLASH: Plan = {
  edits: [
    { id: 'a1', by: 'a', path: 'p' },
    { id: 'b1', by: 'b', path: 'p' },
    { id: 'b2', by: 'b', path: 'q' },
    { id: 'm1', by: 'person', path: 'q' },
  ],
  clashes: [['a1', 'b1']],
  again: settles,
  undoings: 1,
  races: 0,
  stops: 1,
  landings: 3,
}

/** Two copies that touch different places and do not work together: what fails the check never comes to the source. */
export const TWO_BREAK: Plan = {
  edits: [
    { id: 'a1', by: 'a', path: 'p' },
    { id: 'b1', by: 'b', path: 'q' },
    { id: 'm1', by: 'person', path: 'p' },
  ],
  breaks: [['a1', 'b1']],
  again: settles,
  undoings: 1,
  races: 1,
  stops: 0,
  landings: 3,
}

/** One landing writes the same file twice, with an edit of a person between: undone, it takes only its own. */
export const TWICE_IN_ONE: Plan = {
  edits: [
    { id: 'a1', by: 'a', path: 'p' },
    { id: 'a2', by: 'a', path: 'q' },
    { id: 'a3', by: 'a', path: 'p' },
    { id: 'm1', by: 'person', path: 'q' },
    { id: 'm2', by: 'person', path: 'p' },
  ],
  clashes: [['a2', 'm1']],
  again: settles,
  undoings: 1,
  races: 0,
  stops: 0,
  landings: 1,
}

/** A person writes twice in the very instant the system writes the same file: neither writing is lost. */
export const RACED_TWICE: Plan = {
  edits: [
    { id: 'a1', by: 'a', path: 'p' },
    { id: 'm1', by: 'person', path: 'p' },
    { id: 'm2', by: 'person', path: 'p' },
  ],
  again: {},
  undoings: 1,
  races: 2,
  stops: 1,
  landings: 2,
}

/** A person writes in the very instant the system does, and then at the same place once more: no merge has both, and the agent is told of what is not in the file. */
export const SET_APART: Plan = {
  edits: [
    { id: 'a1', by: 'a', path: 'p' },
    { id: 'm1', by: 'person', path: 'p' },
    { id: 'm2', by: 'person', path: 'p' },
  ],
  clashes: [['m1', 'm2']],
  again: {},
  undoings: 0,
  races: 1,
  stops: 1,
  landings: 2,
}

/** The source goes away while it goes into the copy: what is out of the copy by then was not taken out by its agent, and what is brought in again in the source stays there. */
export const HALF_TAKEN: Plan = {
  edits: [
    { id: 'a1', by: 'a', path: 'p' },
    { id: 'a2', by: 'a', path: 'q' },
  ],
  again: {},
  undoings: 2,
  races: 0,
  stops: 0,
  landings: 4,
  redoes: true,
  goesAway: 1,
}

/** The same where the copy is discarded with half of it, and brought back. */
export const HALF_CLOSED: Plan = { ...HALF_TAKEN, goesAway: 0, discards: true }
/** The same where the round is called away, and the copy goes back to a checkpoint and on that again. */
export const HALF_GONE_BACK: Plan = { ...HALF_TAKEN, goesBack: true, goings: 2 }

/** Its agent has done all it does, and that is where the copy may go back to. */
export function madeFirst(plan: Plan): World {
  const { edit, markCopy } = landingModel(plan)
  const own = plan.edits.flatMap(({ by }, index) => (by === 'a' ? [index] : []))
  return markCopy(own.reduce(edit, START))
}

/** What its agent did is in the source, and nothing else happened. */
export function landedOnce(plan: Plan): World {
  const { inCopy, inSource, write } = landingModel(plan)
  return [
    (world: World) => inCopy(world, 'a', 'finish'),
    (world: World) => inCopy(world, 'a', 'begin'),
    (world: World) => inSource(world, 'settle'),
    (world: World) => write(world, 'p', 'alone'),
    (world: World) => write(world, 'q', 'alone'),
    (world: World) => inSource(world, 'close'),
  ].reduce((world, take) => take(world), madeFirst(plan))
}

/** One landed and was taken out again: that is half in its copy when it lands the next. */
export function halfThere(plan: Plan): World {
  const { edit, inCopy, inSource, undo, write } = landingModel(plan)
  return [
    (world: World) => edit(world, 0),
    (world: World) => inCopy(world, 'a', 'finish'),
    (world: World) => inCopy(world, 'a', 'begin'),
    (world: World) => inSource(world, 'settle'),
    (world: World) => write(world, 'p', 'alone'),
    (world: World) => inSource(world, 'close'),
    (world: World) => undo(world, 0),
    (world: World) => inSource(world, 'settle'),
    (world: World) => write(world, 'p', 'alone'),
    (world: World) => inSource(world, 'close'),
    (world: World) => edit(world, 1),
    (world: World) => inCopy(world, 'a', 'finish'),
    (world: World) => inCopy(world, 'a', 'begin'),
    (world: World) => inSource(world, 'settle'),
    (world: World) => inSource(world, 'bring p'),
  ].reduce((world, take) => take(world), START)
}

/** A copy taken back to a checkpoint takes its base back too, so that what it lands next takes nothing of others. */
export const GOES_BACK: Plan = {
  edits: [
    { id: 'a1', by: 'a', path: 'p' },
    { id: 'm1', by: 'person', path: 'q' },
  ],
  again: {},
  undoings: 1,
  races: 0,
  stops: 1,
  landings: 2,
  goesBack: true,
}

/** An undoing took one file out when a person changes the other, and writes the first in the very instant it is written: what is out is on record, and what the person wrote is in the source. */
export const UNDONE_HALF: Plan = {
  edits: [
    { id: 'a1', by: 'a', path: 'p' },
    { id: 'a2', by: 'a', path: 'q' },
    { id: 'm1', by: 'person', path: 'p' },
    { id: 'm2', by: 'person', path: 'q' },
  ],
  clashes: [['a2', 'm2']],
  again: settles,
  undoings: 1,
  races: 1,
  stops: 1,
  landings: 1,
}

/** What was undone is brought in again beside what a person wrote since, and undone once more. */
export const REDONE: Plan = {
  edits: [
    { id: 'a1', by: 'a', path: 'p' },
    { id: 'a2', by: 'a', path: 'q' },
    { id: 'm1', by: 'person', path: 'p' },
  ],
  again: {},
  undoings: 3,
  races: 1,
  stops: 1,
  landings: 1,
  redoes: true,
}

/** A file a person wrote gets another name in a copy, and a person writes at that name in between: what they wrote is in the source at every instant, in the one file or in the other. */
export const RENAMED: Plan = {
  edits: [
    { id: 'm1', by: 'person', path: 'p' },
    { id: 'a1', by: 'a', path: 'q' },
    { id: 'm2', by: 'person', path: 'q' },
  ],
  again: {},
  undoings: 2,
  races: 1,
  stops: 1,
  landings: 2,
  renames: true,
  redoes: true,
}

/** The new name is in the source when it can be written no more, and that is taken out again and brought in again: out, the file keeps the first one. */
export const RENAMED_HALF: Plan = { ...RENAMED, races: 0, stops: 0, landings: 3, cannot: 1 }

/** The same with a file that is removed, and a person writes there. */
export const REMOVED_HALF: Plan = {
  edits: [
    { id: 'm1', by: 'person', path: 'p' },
    { id: 'a1', by: 'a', path: 'q' },
    { id: 'm2', by: 'person', path: 'p' },
  ],
  again: {},
  undoings: 2,
  races: 0,
  stops: 0,
  landings: 5,
  removes: true,
  redoes: true,
  cannot: 1,
}

/** The same where the disk takes both names for one, and a person goes on under the one it has. */
export const RESPELLED: Plan = { ...RENAMED, clashes: [['m1', 'm2']], folds: true }

/** It has its other spelling, and what is new in it cannot be written. */
export const RESPELLED_HALF: Plan = { ...RESPELLED, races: 0, stops: 0, landings: 3, cannot: 1 }

const goneFirst = ({ into }: Readonly<{ into: string | null }>) => Number(into !== null)
const GOES_FIRST: Partial<Rules> = {
  start: (work, now, people, into) => {
    const { files, ...rest } = RULES.start(work, now, people, into)
    return { ...rest, files: files.toSorted((one, other) => goneFirst(one) - goneFirst(other)) }
  },
}

/** Each lacks one thing the design asks for. */
export const BROKEN = {
  /** A file is written whatever it holds. */
  uncompared: { ...ONE_CLASHES, isCompared: false },
  /** What will be written is not recorded before the first file. */
  unrecorded: { ...ONE_CLASHES, isRecorded: false },
  /** What the copy holds is written without the check. */
  unchecked: { ...TWO_BREAK, isChecked: false },
  /** A file that clashes counts as taken in although it was not. */
  clashTakenIn: { ...ONE_CLASHES, clashIsTakenIn: true },
  /** A copy goes back to a checkpoint and its base does not. */
  baseStays: { ...GOES_BACK, baseStays: true },
  /** A landing that ends takes with it what was known of what is half in the copy. */
  halfForgottenInCopy: { ...HALF_TAKEN, forgetsHalf: 'is gone' },
  /** The same with the copy that is discarded. */
  halfForgottenClosed: { ...HALF_CLOSED, forgetsHalf: 'discard' },
  /** Half of what came in counts as a state the copy can go back from, and to. */
  stoodAtHalf: { ...HALF_GONE_BACK, standsAtHalf: true },
  /** What is in the source counts as seen by a copy, also what the landing of that copy put over the words of a person. */
  takenInMidway: { ...ONE_CLASHES, takesInMidway: true },
  /** It is let go in one commit, and in the next one somebody is told of it. */
  letGoFirst: { ...SET_APART, letsGoFirst: true },
  /** What another wrote in the same instant is let go. */
  asideForgotten: {
    ...ONE_CLASHES,
    rules: {
      came: (work, at, theirs) => RULES.came(work, at, theirs === 'elsewhere' ? theirs : null),
    },
  },
  /** Of two that wrote in the same instant only one is kept. */
  otherAsideForgotten: { ...RACED_TWICE, rules: { also: work => work } },
  /** What was set aside is taken for all that people have. */
  asideForAll: {
    ...RACED_TWICE,
    races: 1,
    rules: { people: (work, _at, now) => work.aside[0]?.theirs ?? now },
  },
  /** What people wrote meanwhile counts as brought by the landing. */
  peopleAfter: {
    ...ONE_CLASHES,
    rules: { start: (work, now, _people, into) => RULES.start(work, now, now, into) },
  },
  /** A landing that looked again keeps only where it began and where it ended. */
  oneRound: { ...TWICE_IN_ONE, rules: { end: work => squeezed(RULES.end(work)) } },
  /** What an undoing took out before it met what it cannot take out is told to nobody. */
  halfForgotten: { ...UNDONE_HALF, isHalfRecorded: false },
  /** What was undone is brought in again as the files were, over what was written since. */
  redoneOver: { ...REDONE, redoWritesOver: true },
  /** A file that goes is taken away before the one that comes is there. */
  takenAwayFirst: {
    ...RENAMED,
    rules: GOES_FIRST,
  },
  /** Of a landing that is out, what it had not removed yet is removed by the next. */
  losesBothNames: { ...RENAMED_HALF, removal: 'done although it is out' },
  removedAfterAll: { ...REMOVED_HALF, removal: 'done although it is out' },
  /** Where somebody wrote at the new name since, it is not seen to have been taken out. */
  newNameTakenForOld: { ...RENAMED_HALF, removal: 'done where somebody writes at the new name' },
  /** In again, it is removed whoever wrote there meanwhile. */
  removedAgainBlindly: { ...REMOVED_HALF, removal: 'done again blindly' },
  /** What only gets another name is taken away under the first one and written anew under the other. */
  respelledLate: { ...RESPELLED, respellsLate: true, rules: GOES_FIRST },
  /** Of one that has its other spelling already, only the first one is on record as gone. */
  respellingUnsaid: {
    ...RESPELLED_HALF,
    rules: {
      rounds: ({ files, ...work }) =>
        RULES.rounds({
          ...work,
          files: files.map(({ peopleHadBefore: _known, ...file }) => file),
        }),
    },
  },
  /** It is taken away though the other one could not be written yet. */
  waitsForNone: {
    ...RENAMED,
    rules: {
      came: (work, at, theirs) => {
        const next = RULES.came(work, at, theirs)
        const files = next.files.map(file =>
          file.path === pathOf(at) ? file : work.files.find(({ path }) => path === file.path)!,
        )
        return { ...next, files }
      },
    },
  },
  /** After a stop it writes on without looking how far it came. */
  blindAfterStop: { ...ONE_CLASHES, rules: { stopped: work => work } },
  /** What the system had there under the first name counts as written by somebody else. */
  ownTakenForTheirs: { ...RESPELLED, asksFirst: true },
} as const satisfies Record<string, Plan>
