import type { ProgramCallFailure } from '@omne-harness/tool-contract'
import type { CallFailure } from '@omne-harness/tool-contract/provider'

type Told = Pick<ProgramCallFailure, 'kind' | 'effect'>

const EFFECTS = { none: 'none', done: 'occurred', unknown: 'unknown' } as const

function toldOf(failure: CallFailure): Told {
  switch (failure.kind) {
    case 'invalid':
      return { kind: 'invalid', effect: 'none' }
    case 'denied':
      return { kind: 'denied', effect: 'none' }
    case 'busy':
      return { kind: 'unavailable', effect: 'none' }
    case 'needs':
    case 'closed':
    case 'stale':
      return { kind: 'failed', effect: 'none' }
    case 'refused':
      return { kind: 'failed', effect: failure.effect ?? 'unknown' }
    case 'reported':
      return { kind: 'failed', effect: 'unknown' }
    case 'unknown':
    case 'resend':
      return { kind: 'unknown', effect: 'unknown' }
    case 'ungiven':
      return { kind: 'limit', effect: 'occurred' }
    case 'fault':
      return { kind: 'failed', effect: EFFECTS[failure.effect] }
    default: {
      const exhaustive: never = failure
      return exhaustive
    }
  }
}

/** What a program catches of a failed call: the kind and effect it can act on, and the words any caller reads. */
export const programFailureOf = (failure: CallFailure, message: string): ProgramCallFailure => ({
  ...toldOf(failure),
  message,
})
/** The record of the call carries the message whole beside its text, so it is one bounded text. */
const MESSAGE_MAX = 8192
export const programFailureBounded = (failure: ProgramCallFailure): ProgramCallFailure => ({
  ...failure,
  message: failure.message.slice(0, MESSAGE_MAX).toWellFormed(),
})
export const argumentsFailure = (message: string): ProgramCallFailure => ({
  kind: 'invalid',
  effect: 'none',
  message,
})

/** An executor that is asked to stop may throw, or return and lose its result: the caller reads the same of both. */
export const stopped = (subject: string): CallFailure => ({
  kind: 'reported',
  text: `${subject} was asked to stop, and has no result. What it did until then stands.`,
})
