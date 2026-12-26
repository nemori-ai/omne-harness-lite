import type { Isolation, LandingNow } from './copies.ts'
import type { WorkEnded } from './transition.ts'
import type { Dispatch } from './values.ts'

/** Where the work of a dispatched session is. `between`: its last run completed, and a call in the background can open another. */
export type WorkNow =
  | Readonly<{ kind: 'going' }>
  | Readonly<{ kind: 'between' }>
  | Readonly<{ kind: 'ended'; reply: string }>
  | Readonly<{ kind: 'failed'; detail: string }>
  | Readonly<{ kind: 'cancelled'; detail: string }>

export function workEnd(work: WorkNow): WorkEnded | null {
  switch (work.kind) {
    case 'going':
    case 'between':
      return null
    case 'ended':
      return { kind: 'run-ended', reply: work.reply }
    case 'failed':
      return { kind: 'run-failed', detail: work.detail }
    case 'cancelled':
      return { kind: 'run-cancelled', detail: work.detail }
  }
}

/** Whether work in copies can have ended, so that how it stands to the source is to be asked. A report kept waits for its run, not for what is left in the background. */
export function mayHaveLanded(work: WorkNow, { kept }: Pick<Isolation, 'kept'>): boolean {
  return work.kind !== 'going' && (work.kind !== 'between' || kept !== null)
}

/** What the end of work in copies is, now that it may have ended: null while a landing goes on, for that one is always carried through. */
export function landedEnd(work: WorkNow, landing: LandingNow): WorkEnded | null {
  if (work.kind === 'going' || landing.kind === 'landing') return null
  const ended = workEnd(work.kind === 'between' ? { kind: 'ended', reply: '' } : work)
  return ended === null ? null : { ...ended, landing }
}

/** A dispatch as it is read. `now`: how its changes stand to the source at this moment, where it works in copies; the dispatch itself keeps how they stood when it ended. */
export type DispatchShown = Dispatch & Readonly<{ now?: LandingNow | Readonly<{ kind: 'unread' }> }>
