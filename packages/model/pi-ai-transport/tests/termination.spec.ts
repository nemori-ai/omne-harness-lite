import type { ModelFault } from '@omne-harness/model-contract'
import type { TransportTermination } from '@omne-harness/model-contract/provider'
import { describe, expect, it } from 'vitest'
import { terminationOf, type SendEnd } from '../src/termination.ts'

type PlainCause = Exclude<ModelFault['cause'], 'input-over-limit' | 'replay-rejected'>

function failed(
  cause: PlainCause,
  diagnostic: string,
  upstreamStatus: string | null,
): TransportTermination {
  return { kind: 'failed', fault: { cause, diagnostic, upstreamStatus } }
}

const unsent = (end: TransportTermination): TransportTermination =>
  end.kind === 'failed' ? { ...end, fault: { ...end.fault, unsent: true } } : end

describe('the termination of a send', () => {
  it('marks an account with nothing left, by the status or by the words, and not a limit that passes', () => {
    const exhausted = (status: number, words: string | null) => {
      const end = terminationOf({ kind: 'http-error', status, fault: null, words })
      return end.kind === 'failed' ? (end.fault.exhausted ?? false) : null
    }
    expect(exhausted(402, null)).toBe(true)
    for (const words of [
      'You exceeded your current quota, please check your plan and billing details.',
      'Insufficient Balance',
      'User is locked. Reason: Exhausted balance.',
      'Your credit balance is too low to access the API',
      'This request requires more credits, or fewer max_tokens',
    ])
      expect(exhausted(429, words), words).toBe(true)
    for (const words of [
      null,
      'Rate limit reached for requests per minute',
      'You exceeded your current quota. Please retry in 35s.',
      'insufficient permissions',
    ])
      expect(exhausted(429, words), String(words)).toBe(false)
  })

  it('a decoded body ends with the termination of the decoder', () => {
    const termination: TransportTermination = { kind: 'completed', reason: 'stop' }
    expect(terminationOf({ kind: 'decoded', termination })).toBe(termination)
  })

  it('a decoded body without a termination of the decoder fails as upstream-protocol', () => {
    expect(terminationOf({ kind: 'decoded', termination: null })).toEqual(
      failed('upstream-protocol', 'no-termination', null),
    )
  })

  it('a fault of the decoder is the fault of the termination', () => {
    const fault: ModelFault = { cause: 'input-rejected', diagnostic: 'x', upstreamStatus: null }
    expect(terminationOf({ kind: 'decoder-fault', fault })).toEqual({ kind: 'failed', fault })
  })

  it.each([
    [401, 'credential'],
    [403, 'credential'],
    [429, 'upstream-unavailable'],
    [500, 'upstream-unavailable'],
    [503, 'upstream-unavailable'],
    [599, 'upstream-unavailable'],
    [400, 'input-rejected'],
    [404, 'input-rejected'],
    [413, 'input-rejected'],
    [499, 'input-rejected'],
    [301, 'upstream-protocol'],
    [302, 'upstream-protocol'],
    [308, 'upstream-protocol'],
    [101, 'upstream-protocol'],
  ] satisfies readonly (readonly [number, PlainCause])[])(
    'HTTP %i fails as %s with the status, and the code alone when the upstream said nothing',
    (status, cause) => {
      const plain = failed(cause, `http-${status}`, String(status))
      expect(terminationOf({ kind: 'http-error', status, fault: null, words: null })).toEqual(
        status === 429 && plain.kind === 'failed'
          ? { ...plain, fault: { ...plain.fault, throttled: true } }
          : plain,
      )
    },
  )

  it('marks a 429 as throttled, and no other status that fails as upstream-unavailable', () => {
    const throttled = (status: number) => {
      const end = terminationOf({ kind: 'http-error', status, fault: null, words: null })
      return end.kind === 'failed' ? end.fault.throttled : undefined
    }
    expect([429, 500, 502, 503, 529].map(throttled)).toEqual([
      true,
      undefined,
      undefined,
      undefined,
      undefined,
    ])
  })

  it('an HTTP error the engine recognized fails with the fault the engine gave', () => {
    const fault = {
      cause: 'replay-rejected',
      replayCarried: true,
      diagnostic: 'replay-signature',
      upstreamStatus: '400',
    } as const
    expect(terminationOf({ kind: 'http-error', status: 400, fault, words: null })).toEqual({
      kind: 'failed',
      fault,
    })
  })

  it('an HTTP error carries what the upstream said after the code, recognized or not', () => {
    const words = 'messages.0: image exceeds 2000 pixels'
    const fault = {
      cause: 'replay-rejected',
      replayCarried: true,
      diagnostic: 'replay-signature',
      upstreamStatus: '400',
    } as const
    expect(terminationOf({ kind: 'http-error', status: 400, fault: null, words })).toEqual(
      failed('input-rejected', `http-400: ${words}`, '400'),
    )
    expect(terminationOf({ kind: 'http-error', status: 400, fault, words })).toEqual({
      kind: 'failed',
      fault: { ...fault, diagnostic: `replay-signature: ${words}` },
    })
  })

  it.each([
    [false, 'connect-failed'],
    [true, 'connect-timeout'],
  ])(
    'a connection failure (timeout %s) fails as upstream-unavailable without a status',
    (timeout, diagnostic) => {
      const lost = failed('upstream-unavailable', diagnostic, null)
      expect(terminationOf({ kind: 'connect-failed', timeout, sent: true })).toEqual(lost)
      expect(terminationOf({ kind: 'connect-failed', timeout, sent: false })).toEqual(unsent(lost))
    },
  )

  it('a body lost before its end fails as stream-lost, also when it ends inside an event', () => {
    expect(terminationOf({ kind: 'body-lost' })).toEqual(
      failed('stream-lost', 'response-body-lost', null),
    )
    expect(terminationOf({ kind: 'sse-failed', reason: 'unterminated' })).toEqual(
      failed('stream-lost', 'sse-unterminated', null),
    )
  })

  it.each([
    [{ kind: 'sse-failed', reason: 'event-too-large' }, 'sse-event-too-large'],
    [{ kind: 'frame-failed', reason: 'invalid-json' }, 'frame-invalid-json'],
    [{ kind: 'frame-failed', reason: 'event-after-end' }, 'frame-event-after-end'],
  ] satisfies readonly (readonly [SendEnd, string])[])(
    'a framing failure %o fails as upstream-protocol',
    (end, diagnostic) => {
      expect(terminationOf(end)).toEqual(failed('upstream-protocol', diagnostic, null))
    },
  )

  it('a stop is a confirmed interruption', () => {
    expect(terminationOf({ kind: 'stopped' })).toEqual({ kind: 'interrupted', stop: 'confirmed' })
  })

  it('a missing or unusable credential fails as credential without a status', () => {
    expect(terminationOf({ kind: 'credential-missing' })).toEqual(
      unsent(failed('credential', 'credential-not-provided', null)),
    )
    expect(terminationOf({ kind: 'credential-unusable' })).toEqual(
      unsent(failed('credential', 'credential-not-a-header-value', null)),
    )
  })
})
