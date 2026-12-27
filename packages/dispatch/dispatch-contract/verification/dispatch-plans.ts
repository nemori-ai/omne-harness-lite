import { transition } from '../src/transition.ts'
import type { Plan } from './dispatch-world.ts'

export const PLAIN: Plan = { mode: 'delegate', losses: 1 }
export const IN_COPIES: Plan = { mode: 'delegate', isInCopies: true, losses: 1 }
export const WORKFLOW: Plan = { mode: 'workflow', losses: 1 }
export const TWICE_LOST: Plan = { ...IN_COPIES, losses: 2 }

/** Whatever is asked about its session, there is no answer. */
export const DEAF: Plan = { ...PLAIN, isDeaf: true }

/** Taken back while it is not known whether its session was made, it is taken for never started. */
const takenForUnstarted: typeof transition = (dispatch, event, at) => {
  const result = transition(dispatch, event, at)
  const isOpenQuestion = result.kind === 'changed' && result.next.stop === 'start-not-known'
  return isOpenQuestion
    ? transition(result.next, { kind: 'session-failed', detail: '' }, at)
    : result
}

/** Each was written so once. */
export const BROKEN = {
  takenForUnstarted: { ...PLAIN, move: takenForUnstarted },
  /** It is looked whether the session is there, and nothing keeps it from being made after that. */
  absenceTrusted: { ...PLAIN, isAbsenceTrusted: true },
  denialTrusted: { ...PLAIN, isDenialTrusted: true },
  neverSaid: { ...PLAIN, isDeaf: true, isMute: true },
  saidFirst: { ...PLAIN, losses: 2, isSaidFirst: true },
} satisfies Readonly<Record<string, Plan>>
