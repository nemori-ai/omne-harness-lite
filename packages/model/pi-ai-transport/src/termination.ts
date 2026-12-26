import type { ModelFault } from '@omne-harness/model-contract'
import type { TransportTermination } from '@omne-harness/model-contract/provider'
import type { FrameFailure } from './frames.ts'
import type { SseFailureReason } from './sse.ts'
import { saysExhausted, withWords } from './upstream-words.ts'

export type SendEnd =
  | Readonly<{ kind: 'decoded'; termination: TransportTermination | null }>
  /** The submission segment ended with a job handle: nothing follows it, and it is its own ending fact. */
  | Readonly<{ kind: 'submitted' }>
  | Readonly<{ kind: 'decoder-fault'; fault: ModelFault }>
  /** `words` is what the upstream said in the error body, when it said anything. */
  | Readonly<{
      kind: 'http-error'
      status: number
      fault: ModelFault | null
      words: string | null
      retryAfterMs?: string | null
    }>
  /** `sent`: the request may have been written before the connection went. */
  | Readonly<{ kind: 'connect-failed'; timeout: boolean; sent: boolean }>
  | Readonly<{ kind: 'body-lost' }>
  | Readonly<{ kind: 'sse-failed'; reason: SseFailureReason }>
  | Readonly<{ kind: 'frame-failed'; reason: FrameFailure }>
  | Readonly<{ kind: 'stopped' }>
  | Readonly<{ kind: 'credential-missing' }>
  | Readonly<{ kind: 'credential-unusable' }>
  /** A medium did not reach the provider's store, or the deadline passed first: nothing was submitted. */
  | Readonly<{ kind: 'upload-failed'; fault: ModelFault }>

export function terminationOf(end: SendEnd): TransportTermination {
  switch (end.kind) {
    case 'decoded':
      return end.termination ?? failed('upstream-protocol', 'no-termination', null)
    case 'submitted':
      return failed('upstream-protocol', 'submitted-without-job', null)
    case 'decoder-fault':
      return { kind: 'failed', fault: end.fault }
    case 'upload-failed':
      return { kind: 'failed', fault: { ...end.fault, unsent: true } }
    case 'http-error': {
      const fault = end.fault ?? statusFault(end.status, `http-${end.status}`)
      return { kind: 'failed', fault: askedToWait(said(fault, end.words), end.retryAfterMs) }
    }
    case 'connect-failed': {
      const diagnostic = end.timeout ? 'connect-timeout' : 'connect-failed'
      return end.sent
        ? failed('upstream-unavailable', diagnostic, null)
        : unsent('upstream-unavailable', diagnostic)
    }
    case 'body-lost':
      return failed('stream-lost', 'response-body-lost', null)
    case 'sse-failed': {
      // A stream that ends inside an event was cut, as a body that ends early is: the upstream broke no rule.
      const cause = end.reason === 'unterminated' ? 'stream-lost' : 'upstream-protocol'
      return failed(cause, `sse-${end.reason}`, null)
    }
    case 'frame-failed':
      return failed('upstream-protocol', `frame-${end.reason}`, null)
    case 'stopped':
      return { kind: 'interrupted', stop: 'confirmed' }
    case 'credential-missing':
      return unsent('credential', 'credential-not-provided')
    case 'credential-unusable':
      return unsent('credential', 'credential-not-a-header-value')
    default: {
      const _exhaustive: never = end
      return _exhaustive
    }
  }
}

const PASSING_STATUS: ReadonlySet<number> = new Set([408, 425, 429])

export type StatusCause =
  | 'credential'
  | 'upstream-unavailable'
  | 'input-rejected'
  | 'upstream-protocol'

export function causeOfStatus(status: number): StatusCause {
  if (status === 401 || status === 403) return 'credential'
  if (PASSING_STATUS.has(status) || (status >= 500 && status <= 599)) return 'upstream-unavailable'
  if (status >= 400 && status <= 499) return 'input-rejected'
  return 'upstream-protocol'
}

const THROTTLED_STATUS = 429
const UNPAID_STATUS = 402

export function statusFault(status: number, diagnostic: string): ModelFault {
  const upstreamStatus = status >= 100 && status <= 599 ? String(status) : null
  const fault: ModelFault = { cause: causeOfStatus(status), diagnostic, upstreamStatus }
  if (status === THROTTLED_STATUS) return { ...fault, throttled: true }
  return status === UNPAID_STATUS ? { ...fault, exhausted: true } : fault
}

/** A fault with the words of the upstream after its code, and the mark of an empty account when they say so. */
export function said(fault: ModelFault, words: string | null): ModelFault {
  const diagnostic = withWords(fault.diagnostic, words)
  return saysExhausted(words) ? { ...fault, diagnostic, exhausted: true } : { ...fault, diagnostic }
}

function askedToWait(fault: ModelFault, wait: string | null | undefined): ModelFault {
  return typeof wait === 'string' && fault.cause === 'upstream-unavailable'
    ? { ...fault, retryAfterMs: wait }
    : fault
}

function unsent(cause: StatusCause, diagnostic: string): TransportTermination {
  return { kind: 'failed', fault: { cause, diagnostic, upstreamStatus: null, unsent: true } }
}

function failed(
  cause: StatusCause | 'stream-lost',
  diagnostic: string,
  upstreamStatus: string | null,
): TransportTermination {
  return { kind: 'failed', fault: { cause, diagnostic, upstreamStatus } }
}
