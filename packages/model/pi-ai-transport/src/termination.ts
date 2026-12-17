import type { ModelFault } from '@omne-harness/model-contract'
import type { TransportTermination } from '@omne-harness/model-contract/provider'
import type { FrameFailure } from './frames.ts'
import type { SseFailureReason } from './sse.ts'
import { withWords } from './upstream-words.ts'

export type SendEnd =
  | Readonly<{ kind: 'decoded'; termination: TransportTermination | null }>
  /** The submission segment ended with a job handle: nothing follows it, and it is its own ending fact. */
  | Readonly<{ kind: 'submitted' }>
  | Readonly<{ kind: 'decoder-fault'; fault: ModelFault }>
  /** `words` is what the upstream said in the error body, when it said anything. */
  | Readonly<{ kind: 'http-error'; status: number; fault: ModelFault | null; words: string | null }>
  | Readonly<{ kind: 'connect-failed'; timeout: boolean }>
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
    case 'upload-failed':
      return { kind: 'failed', fault: end.fault }
    case 'http-error': {
      const fault = end.fault ?? statusFault(end.status, `http-${end.status}`)
      return {
        kind: 'failed',
        fault: { ...fault, diagnostic: withWords(fault.diagnostic, end.words) },
      }
    }
    case 'connect-failed':
      return failed(
        'upstream-unavailable',
        end.timeout ? 'connect-timeout' : 'connect-failed',
        null,
      )
    case 'body-lost':
      return failed('stream-lost', 'response-body-lost', null)
    case 'sse-failed':
      return failed('upstream-protocol', `sse-${end.reason}`, null)
    case 'frame-failed':
      return failed('upstream-protocol', `frame-${end.reason}`, null)
    case 'stopped':
      return { kind: 'interrupted', stop: 'confirmed' }
    case 'credential-missing':
      return failed('credential', 'credential-not-provided', null)
    case 'credential-unusable':
      return failed('credential', 'credential-not-a-header-value', null)
    default: {
      const _exhaustive: never = end
      return _exhaustive
    }
  }
}

export type StatusCause =
  | 'credential'
  | 'upstream-unavailable'
  | 'input-rejected'
  | 'upstream-protocol'

export function causeOfStatus(status: number): StatusCause {
  if (status === 401 || status === 403) return 'credential'
  if (status === 429 || (status >= 500 && status <= 599)) return 'upstream-unavailable'
  if (status >= 400 && status <= 499) return 'input-rejected'
  return 'upstream-protocol'
}

const THROTTLED_STATUS = 429

export function statusFault(status: number, diagnostic: string): ModelFault {
  const upstreamStatus = status >= 100 && status <= 599 ? String(status) : null
  const fault = { cause: causeOfStatus(status), diagnostic, upstreamStatus }
  return status === THROTTLED_STATUS ? { ...fault, throttled: true } : fault
}

function failed(
  cause: StatusCause | 'stream-lost',
  diagnostic: string,
  upstreamStatus: string | null,
): TransportTermination {
  return { kind: 'failed', fault: { cause, diagnostic, upstreamStatus } }
}
