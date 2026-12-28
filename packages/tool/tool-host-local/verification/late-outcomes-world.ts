import {
  isWaking,
  leavingOf,
  outcomeRequest,
  savingOf,
  type AskerEnd,
} from '../src/late-outcome-judgments.ts'

/** One rule left out, for the models that must fail. */
type Slip =
  | 'none'
  | 'saves-over-a-mark'
  | 'names-each-try'
  | 'saves-before-it-tells'
  | 'nobody-leaves-for-a-broken-asker'
  | 'wakes-for-what-was-stopped'

/**
 * One call forwarded by Tools and the thread that asked. The mark and the outcome are saved in one place;
 * whoever writes there read it before, and writes nothing when it moved since. A process may go between any two steps.
 */
export type World = Readonly<{
  slip: Slip
  /** How often each may still happen. */
  restarts: number
  lostAnswers: number
  asker: AskerEnd
  marked: boolean
  saved: boolean
  target: 'open' | 'answered' | 'on-its-own' | 'stopped'
  leaver: 'idle' | 'marking' | 'overtaken'
  /** The last step of the delivery of an asker that ended without its answer; it stays owed until it is done. */
  farewell: 'none' | 'owed' | 'marking' | 'overtaken' | 'done'
  saver: 'idle' | 'telling' | 'saving'
  saverAsker: AskerEnd
  saverOvertaken: boolean
  broughtBack: boolean
  inputs: readonly string[]
  wakeOwed: boolean
  running: boolean
  archived: boolean
  segment: 1 | 2
  readByAgent: boolean
  wokenAfterRead: boolean
  wokenByStopped: boolean
}>

export const worldOf = (slip: Slip, restarts: number, lostAnswers: number): World => ({
  slip,
  restarts,
  lostAnswers,
  asker: 'runs',
  marked: false,
  saved: false,
  target: 'open',
  leaver: 'idle',
  farewell: 'none',
  saver: 'idle',
  saverAsker: 'runs',
  saverOvertaken: false,
  broughtBack: false,
  inputs: [],
  wakeOwed: false,
  running: true,
  archived: false,
  segment: 1,
  readByAgent: false,
  wokenAfterRead: false,
  wokenByStopped: false,
})

const IDLE = { saver: 'idle', saverAsker: 'runs', saverOvertaken: false } as const

/** The place was written: whoever read it before and has not written yet is overtaken. */
const written = (w: World): World => ({
  ...w,
  leaver: w.leaver === 'marking' ? 'overtaken' : w.leaver,
  farewell: w.farewell === 'marking' ? 'overtaken' : w.farewell,
  saverOvertaken: w.saver !== 'idle',
})

/** The thread takes one input per request, whichever of its sessions is the present one; archived, it takes none and says so. */
function arrived(w: World, asker: AskerEnd): World {
  const result = w.slip === 'names-each-try' ? String(w.inputs.length) : 'result'
  const request = outcomeRequest('call', result)
  if (w.archived || w.inputs.includes(request)) return w
  const answered = w.target === 'answered'
  const targetStopped = w.target === 'stopped'
  const wakes =
    w.slip === 'wakes-for-what-was-stopped' || isWaking({ asker, answered, targetStopped })
  const opens = wakes && !w.running
  const byStopped = targetStopped || (asker === 'stopped' && !answered)
  return {
    ...w,
    inputs: [...w.inputs, request],
    wakeOwed: w.wakeOwed || opens,
    wokenByStopped: w.wokenByStopped || (opens && byStopped),
  }
}

function ended(w: World, asker: AskerEnd): World {
  const farewell = w.slip === 'nobody-leaves-for-a-broken-asker' ? 'done' : 'owed'
  return { ...w, asker, leaver: 'idle', farewell: asker === 'answered' ? 'none' : farewell }
}

export const targetEnds = (w: World, how: 'answered' | 'on-its-own' | 'stopped'): World =>
  w.target === 'open' ? { ...w, target: how } : w

/** The asker sees the saved outcome while it still waits. */
export const bringsBack = (w: World): World =>
  w.asker === 'runs' && w.leaver === 'idle' && w.saved
    ? ended({ ...w, broughtBack: true }, 'answered')
    : w

export function leaverReads(w: World): World {
  if (w.asker !== 'runs' || w.leaver !== 'idle') return w
  const leaving = leavingOf(w)
  if (leaving === 'mark') return { ...w, leaver: 'marking' }
  return ended({ ...w, broughtBack: leaving === 'bring-it-back' }, 'answered')
}

export function leaverWrites(w: World): World {
  if (w.leaver === 'overtaken') return { ...w, leaver: 'idle' }
  if (w.leaver !== 'marking') return w
  return ended(written({ ...w, leaver: 'idle', marked: true }), 'answered')
}

export const askerIsStopped = (w: World): World => (w.asker === 'runs' ? ended(w, 'stopped') : w)

export function farewellReads(w: World): World {
  if (w.farewell !== 'owed') return w
  const leaving = leavingOf(w)
  if (leaving === 'mark') return { ...w, farewell: 'marking' }
  return { ...(leaving === 'bring-it-back' ? arrived(w, w.asker) : w), farewell: 'done' }
}

export function farewellWrites(w: World): World {
  if (w.farewell === 'overtaken') return { ...w, farewell: 'owed' }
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

/** An asker still waiting is lost with its process, and what was under way starts over. */
export function restarted(w: World): World {
  if (w.restarts === 0) return w
  const isUnderWay = w.farewell === 'marking' || w.farewell === 'overtaken'
  const over: World = {
    ...w,
    ...IDLE,
    restarts: w.restarts - 1,
    farewell: isUnderWay ? 'owed' : w.farewell,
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

/** Only a pending answer gives the reference to read by, and only what is saved can be read. */
export const agentReads = (w: World): World =>
  w.running && w.saved && w.asker === 'answered' && !w.broughtBack ? { ...w, readByAgent: true } : w

export const changedSession = (w: World): World => (w.running ? w : { ...w, segment: 2 })
export const archived = (w: World): World => (w.running ? w : { ...w, archived: true })

export const isThere = (w: World): boolean => w.broughtBack || w.inputs.length > 0 || w.archived
export const isHeard = (w: World): boolean => isThere(w) && (!w.wakeOwed || w.archived)
/** Saved, and nobody has anything left to do about it. */
export const isAtRest = (w: World): boolean =>
  w.saved && w.asker !== 'runs' && (w.farewell === 'none' || w.farewell === 'done')
