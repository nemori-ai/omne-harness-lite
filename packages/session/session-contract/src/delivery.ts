import type { Outcome } from '@omne-harness/operation-result'
import type { SessionFailure } from './faces.ts'
import type { UndeliveredInput } from './values.ts'

/** What a refusal means to whoever sent the input: another try does not change it. */
export type SendRefusal = Exclude<UndeliveredInput['reason'], 'unreadable'>

export type Delivery =
  | Readonly<{ kind: 'arrived' }>
  | Readonly<{ kind: 'later'; diagnostic: string }>
  /** Whether it is there is not known; the same request asked again tells. */
  | Readonly<{ kind: 'unknown' }>
  | Readonly<{ kind: 'refused'; reason: SendRefusal; detail: string }>

const ARRIVED: Delivery = Object.freeze({ kind: 'arrived' })
const UNKNOWN: Delivery = Object.freeze({ kind: 'unknown' })
const refused = (reason: SendRefusal, detail: string = reason): Delivery => ({
  kind: 'refused',
  reason,
  detail,
})

/** The one reading of Session's answer to an input: it is there, another try may bring it there, none does, or that is not known. */
export function deliveryOf(answer: Outcome<unknown, SessionFailure>): Delivery {
  if ('ok' in answer) return ARRIVED
  const { failure } = answer
  switch (failure.kind) {
    // The operation is derived from the request: it is there already, with words made at another time.
    case 'conflict':
      return ARRIVED
    case 'commit-unknown':
      return UNKNOWN
    case 'archived':
    case 'frozen':
    case 'denied':
      return refused(failure.kind)
    case 'invalid':
      return refused('invalid', `${failure.field}: ${failure.reason}`)
    case 'login-required':
    case 'not-found':
      return refused('denied', failure.kind)
    case 'limited':
      return failure.resource === 'input-bytes'
        ? refused('invalid', `more than ${failure.limit} bytes`)
        : { kind: 'later', diagnostic: `${failure.resource} is full` }
    case 'unsupported':
    case 'no-input':
    case 'nothing-pending':
    case 'todo-not-found':
    case 'cancelled':
      return refused('invalid', failure.kind)
    case 'unavailable':
      return { kind: 'later', diagnostic: `${failure.owner}: ${failure.diagnostic}` }
    case 'quarantined':
      return { kind: 'later', diagnostic: failure.diagnostic }
    case 'changed':
    case 'continued':
    case 'not-ready':
    case 'run-active':
    case 'stale-advance':
    case 'terminal':
      return { kind: 'later', diagnostic: failure.kind }
  }
}
