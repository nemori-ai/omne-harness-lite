import {
  endingControl,
  endOf,
  isStopAsked,
  isWaking,
  leavingOf,
  outcomeRequest,
  savingOf,
  type AskerEnd,
  type Place,
} from '../src/late-outcome-judgments.ts'

/** `at-its-limit`: it came to the longest time it may run in front; `stopped-at-its-limit`: and a stop was under way by then. */
type ByControl = 'stopped' | 'at-its-limit' | 'stopped-at-its-limit'
/** `done-though-stopped`: a stop was taken, and it did its work to the end all the same. */
export type TargetEnd = 'answered' | 'on-its-own' | 'done-though-stopped' | ByControl

/** One rule left out, for the models that must fail. */
type Slip =
  | 'none'
  | 'saves-over-a-mark'
  | 'names-each-try'
  | 'saves-before-it-tells'
  | 'nobody-leaves-for-a-broken-asker'
  | 'wakes-for-what-was-stopped'
  | 'takes-a-cut-in-for-a-stop'
  | 'takes-a-limit-for-a-stop'
  | 'forgets-the-stop-before-the-limit'
  | 'asks-only-how-the-target-ended'
  | 'denies-without-a-seal'
  | 'nobody-leaves-for-an-unsure-asker'
  | 'tells-what-an-archive-took-in'
  | 'releases-before-the-last-step'
  | 'tells-what-another-process-saw-saved'

/**
 * One call forwarded by Tools and the thread that asked. The target is registered, the mark and the outcome are saved,
 * and the seal is put in one place; whoever writes there read it before, and writes nothing when it moved since.
 * A process may go between any two steps.
 */
export type World = Readonly<{
  slip: Slip
  /** How often each may still happen. */
  restarts: number
  lostAnswers: number
  place: Place
  /** The registration is under way since the asker started, and does not stop with it. */
  entry: 'to-come' | 'writing' | 'overtaken' | 'over'
  asker: AskerEnd
  /** A stop or a withdrawal ended the asker, and not a person who cut in. */
  askedToStop: boolean
  /** The asker said the target did not run and never will. */
  denied: boolean
  marked: boolean
  saved: boolean
  target: 'open' | TargetEnd
  leaver: 'idle' | 'marking' | 'sealing' | 'overtaken'
  /** The last step of the delivery of an asker, before that delivery is released: it stays owed until it is done, for whichever process. */
  farewell: 'none' | 'owed' | 'marking' | 'sealing' | 'overtaken' | 'done'
  /** The process that heard what the asker answered is gone. */
  unheard: boolean
  /** The outcome waits to be read by the reference the asker answered with. */
  leftToRead: boolean
  saver: 'idle' | 'telling' | 'saving'
  saverAsker: AskerEnd
  saverOvertaken: boolean
  broughtBack: boolean
  inputs: readonly string[]
  wakeOwed: boolean
  running: boolean
  archived: boolean
  /** The archive reached the target and withdrew it with everything. */
  dismissed: boolean
  toldOnceDismissed: boolean
  /** It came while the thread was archived, or after the archive took it in: it is no input, also later. */
  onlyKept: boolean
  segment: 1 | 2
  readByAgent: boolean
  wokenAfterRead: boolean
  wokenByStopped: boolean
  /** Told without waking, though nobody had stopped anything. */
  quietThoughNotStopped: boolean
}>

export const worldOf = (slip: Slip, restarts: number, lostAnswers: number): World => ({
  slip,
  restarts,
  lostAnswers,
  place: 'open',
  entry: 'to-come',
  asker: 'runs',
  askedToStop: false,
  denied: false,
  marked: false,
  saved: false,
  target: 'open',
  leaver: 'idle',
  farewell: 'none',
  unheard: false,
  leftToRead: false,
  saver: 'idle',
  saverAsker: 'runs',
  saverOvertaken: false,
  broughtBack: false,
  inputs: [],
  wakeOwed: false,
  running: true,
  archived: false,
  dismissed: false,
  toldOnceDismissed: false,
  onlyKept: false,
  segment: 1,
  readByAgent: false,
  wokenAfterRead: false,
  wokenByStopped: false,
  quietThoughNotStopped: false,
})

const IDLE = { saver: 'idle', saverAsker: 'runs', saverOvertaken: false } as const

/** The place was written: whoever read it before and has not written yet is overtaken. */
const written = (w: World): World => ({
  ...w,
  entry: w.entry === 'writing' ? 'overtaken' : w.entry,
  leaver: w.leaver === 'marking' || w.leaver === 'sealing' ? 'overtaken' : w.leaver,
  farewell: w.farewell === 'marking' || w.farewell === 'sealing' ? 'overtaken' : w.farewell,
  saverOvertaken: w.saver !== 'idle',
})

type Controls = Parameters<typeof endingControl>[1]
const control = (operation: string, intent: object) =>
  ({ operation, intent, progress: { kind: 'accepted' } }) as unknown as Controls[number]
const STOP = control('stop', { kind: 'stop' })
const LIMIT = control('limit', { kind: 'background', otherwise: 'stop', by: 'limit' })
const WAY = control('way', { kind: 'background', otherwise: 'withdraw', by: 'new-input' })

/** What ended a call by a control of its record, as the source judges it. */
function endedBy(slip: Slip, how: ByControl | 'gave-way'): Controls[number] | undefined {
  const settling = how === 'stopped' ? STOP : how === 'gave-way' ? WAY : LIMIT
  const isLimit = settling === LIMIT && slip !== 'takes-a-limit-for-a-stop'
  const cause = isLimit
    ? ({ kind: 'foreground-limit' } as const)
    : ({ kind: 'control', operation: settling.operation, withdrawn: false } as const)
  const isStoppedBefore =
    how === 'stopped-at-its-limit' && slip !== 'forgets-the-stop-before-the-limit'
  return endingControl(cause, isStoppedBefore ? [STOP, settling] : [settling])
}
function isTargetStopped({ target, slip }: World): boolean {
  if (target === 'open' || target === 'answered' || target === 'on-its-own') return false
  if (target === 'done-though-stopped')
    return slip !== 'asks-only-how-the-target-ended' && isStopAsked([STOP])
  return endedBy(slip, target) !== undefined
}
const wasStopAsked = ({ target }: World): boolean =>
  target === 'stopped' || target === 'stopped-at-its-limit' || target === 'done-though-stopped'

/** The thread takes one input per request, whichever of its sessions is the present one; archived, it takes none and says so. */
function arrived(w: World, asker: AskerEnd): World {
  const result = w.slip === 'names-each-try' ? String(w.inputs.length) : 'result'
  const request = outcomeRequest('call', result)
  if (w.dismissed && w.slip !== 'tells-what-an-archive-took-in') return { ...w, onlyKept: true }
  if (w.archived) return { ...w, onlyKept: true }
  if (w.inputs.includes(request)) return w
  const answered = w.target === 'answered'
  const targetStopped = isTargetStopped(w)
  const wakes =
    w.slip === 'wakes-for-what-was-stopped' || isWaking({ asker, answered, targetStopped })
  const opens = wakes && !w.running
  const byStopped = wasStopAsked(w) || (w.askedToStop && !answered)
  return {
    ...w,
    inputs: [...w.inputs, request],
    toldOnceDismissed: w.toldOnceDismissed || w.dismissed,
    wakeOwed: w.wakeOwed || opens,
    wokenByStopped: w.wokenByStopped || (opens && byStopped),
    quietThoughNotStopped:
      w.quietThoughNotStopped || (!wakes && !w.askedToStop && !wasStopAsked(w)),
  }
}

function ended(w: World, asker: AskerEnd): World {
  const farewell = w.slip === 'nobody-leaves-for-a-broken-asker' ? 'done' : 'owed'
  return { ...w, asker, leaver: 'idle', farewell: asker === 'answered' ? 'none' : farewell }
}

export function entryReads(w: World): World {
  if (w.entry !== 'to-come') return w
  return { ...w, entry: w.place === 'open' ? 'writing' : 'over' }
}

export function entryWrites(w: World): World {
  if (w.entry === 'overtaken') return { ...w, entry: 'to-come' }
  return w.entry === 'writing' ? written({ ...w, entry: 'over', place: 'taken' }) : w
}

export const targetEnds = (w: World, how: TargetEnd): World =>
  w.place === 'taken' && w.target === 'open' ? { ...w, target: how } : w

/** The asker sees the saved outcome while it still waits. */
export const bringsBack = (w: World): World =>
  w.asker === 'runs' && w.leaver === 'idle' && w.saved
    ? ended({ ...w, broughtBack: true }, 'answered')
    : w

export function leaverReads(w: World): World {
  if (w.asker !== 'runs' || w.leaver !== 'idle') return w
  const leaving = leavingOf(w)
  if (leaving === 'mark') return { ...w, leaver: 'marking' }
  if (leaving === 'seal' && w.slip !== 'denies-without-a-seal') return { ...w, leaver: 'sealing' }
  const denied = leaving === 'seal' || leaving === 'sealed'
  return ended({ ...w, denied, broughtBack: leaving === 'bring-it-back' }, 'answered')
}

export function leaverWrites(w: World): World {
  if (w.leaver === 'overtaken') return { ...w, leaver: 'idle' }
  if (w.leaver === 'sealing')
    return ended(written({ ...w, leaver: 'idle', place: 'sealed', denied: true }), 'answered')
  if (w.leaver !== 'marking') return w
  return ended(written({ ...w, leaver: 'idle', marked: true }), 'answered')
}

/** The place answers the asker nothing: it says that it is not sure, and its last step is owed. */
export function leaverIsUnsure(w: World): World {
  if (w.asker !== 'runs' || w.lostAnswers === 0) return w
  const farewell = w.slip === 'nobody-leaves-for-an-unsure-asker' ? 'done' : 'owed'
  return { ...ended({ ...w, lostAnswers: w.lostAnswers - 1 }, 'answered'), farewell }
}

const askerEnds = (w: World, how: ByControl | 'gave-way', askedToStop: boolean): World => {
  if (w.asker !== 'runs') return w
  const taken = w.slip === 'takes-a-cut-in-for-a-stop' ? 'stopped' : how
  return ended({ ...w, askedToStop }, endOf('interrupted', endedBy(w.slip, taken)?.intent.kind))
}
export const askerIsStopped = (w: World): World => askerEnds(w, 'stopped', true)
/** A person cuts in: what the asker waits for goes on in the background, or is withdrawn as `targetEnds` has it. */
export const askerGivesWay = (w: World): World => askerEnds(w, 'gave-way', false)
/** The asker comes to its longest time, with a stop of it under way or not. */
export const askerIsAtItsLimit = (w: World, isStopped: boolean): World =>
  askerEnds(w, isStopped ? 'stopped-at-its-limit' : 'at-its-limit', isStopped)

/** An answer nobody here heard may have been the outcome itself: it is not told again. */
function leftBehind(w: World): World {
  if (!w.unheard || w.slip === 'tells-what-another-process-saw-saved') return arrived(w, w.asker)
  return { ...w, leftToRead: true }
}

export function farewellReads(w: World): World {
  if (w.farewell !== 'owed') return w
  const leaving = leavingOf(w)
  if (leaving === 'mark') return { ...w, farewell: 'marking' }
  if (leaving === 'seal') return { ...w, farewell: 'sealing' }
  return { ...(leaving === 'bring-it-back' ? leftBehind(w) : w), farewell: 'done' }
}

export function farewellWrites(w: World): World {
  if (w.farewell === 'overtaken') return { ...w, farewell: 'owed' }
  if (w.farewell === 'sealing') return written({ ...w, farewell: 'done', place: 'sealed' })
  if (w.farewell !== 'marking') return w
  return written({ ...w, farewell: 'done', marked: true })
}

export function saverReads(w: World): World {
  if (w.target === 'open' || w.saved || w.saver !== 'idle') return w
  const { marked, asker } = w
  const isTelling = savingOf({ marked, asker, teller: true }) === 'tell-first'
  return {
    ...w,
    saver: isTelling ? 'telling' : 'saving',
    saverAsker: asker,
    saved: isTelling && w.slip === 'saves-before-it-tells',
  }
}

export const saverTells = (w: World): World =>
  w.saver === 'telling' ? { ...arrived(w, w.saverAsker), saver: 'saving' } : w

/** The input arrives and the answer does not: nothing is saved, and it is told again. */
export const saverTellsUnheard = (w: World): World =>
  w.saver === 'telling' && w.lostAnswers > 0
    ? { ...arrived(w, w.saverAsker), ...IDLE, lostAnswers: w.lostAnswers - 1 }
    : w

export function saverSaves(w: World): World {
  if (w.saver !== 'saving') return w
  const isKept = !w.saverOvertaken || w.slip === 'saves-over-a-mark'
  return isKept ? written({ ...w, ...IDLE, saved: true }) : { ...w, ...IDLE }
}

/** The last step after a restart: owed again, also by an asker that answered, for its answer was heard by a process that is gone. */
function farewellOver(w: World): World['farewell'] {
  if (w.farewell === 'done') return 'done'
  if (w.slip === 'releases-before-the-last-step') return w.farewell === 'none' ? 'none' : 'done'
  return w.asker === 'runs' ? w.farewell : 'owed'
}

/** An asker still waiting and a registration under way are lost with their process, and what was under way starts over. */
export function restarted(w: World): World {
  if (w.restarts === 0) return w
  const over: World = {
    ...w,
    ...IDLE,
    restarts: w.restarts - 1,
    entry: 'over',
    unheard: w.asker === 'answered',
    farewell: farewellOver(w),
  }
  return over.asker === 'runs' ? ended(over, 'broke-off') : over
}

export const runEnds = (w: World): World =>
  w.running && w.asker !== 'runs' ? { ...w, running: false } : w

const opened = (w: World): World => ({ ...w, wakeOwed: false, running: true })

export const wakes = (w: World): World =>
  w.wakeOwed && !w.running && !w.archived
    ? opened({ ...w, wokenAfterRead: w.wokenAfterRead || w.readByAgent })
    : w

/** A person writes, for a reason of their own. */
export const personWrites = (w: World): World =>
  w.running || w.archived || w.asker === 'runs' ? w : opened(w)

const isFarewellOver = (w: World): boolean => w.farewell === 'none' || w.farewell === 'done'

/** Only a pending answer gives the reference to read by, and only what is saved can be read; an answer that was not sure is read after its last step. */
export const agentReads = (w: World): World =>
  w.running && w.saved && w.asker === 'answered' && !w.broughtBack && isFarewellOver(w)
    ? { ...w, readByAgent: true }
    : w

export const changedSession = (w: World): World => (w.running ? w : { ...w, segment: 2 })
export const archived = (w: World): World => (w.running ? w : { ...w, archived: true })
/** The withdrawal of an archive reaches a target that still goes on, also after the archive was undone. */
export const dismissed = (w: World): World =>
  w.archived && w.place === 'taken' && w.target === 'open' ? { ...w, dismissed: true } : w
export const unarchived = (w: World): World =>
  w.archived && (w.dismissed || w.target !== 'open')
    ? { ...w, archived: false, wakeOwed: false }
    : w

const isTakenIn = (w: World): boolean => w.archived || w.dismissed || w.onlyKept
export const isThere = (w: World): boolean =>
  w.broughtBack || w.leftToRead || w.inputs.length > 0 || isTakenIn(w)
export const isHeard = (w: World): boolean => isThere(w) && (!w.wakeOwed || isTakenIn(w))
/** Saved, and nobody has anything left to do about it. */
export const isAtRest = (w: World): boolean => w.saved && w.asker !== 'runs' && isFarewellOver(w)
/** What was denied never runs, and nothing begins once the last step was done. */
export const isDenialTrue = (w: World): boolean => !w.denied || w.place !== 'taken'
export const isClosedAfterwards = (w: World): boolean => w.farewell !== 'done' || w.place !== 'open'
