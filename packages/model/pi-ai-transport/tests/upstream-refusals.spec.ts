import { describe, expect, it } from 'vitest'
import type { ModelFault } from '@omne-harness/model-contract'
import { factsOfSend } from '../src/fact-stream.ts'
import type { ErrorBody, ResponseHeaders } from '../src/http.ts'
import { OPENROUTER_ACCOUNTING } from '../src/testing/fixtures.ts'
import { FRAMES } from './support/test-family.ts'

const bodyOf = (value: unknown): ErrorBody => ({
  kind: 'complete',
  bytes: new TextEncoder().encode(JSON.stringify(value)),
})

async function faultOf(
  status: number,
  body: unknown = null,
  headers: ResponseHeaders = {},
): Promise<ModelFault> {
  const facts = factsOfSend({
    exchange: {
      result: Promise.resolve({ kind: 'http-error', status, headers, errorBody: bodyOf(body) }),
      stop: () => {},
      stopped: Promise.resolve(),
      requestMaySent: () => true,
    },
    decoder: { accept: () => ({ ok: [] }), end: () => ({ ok: [] }) },
    route: {
      url: new URL('https://gateway.test/'),
      endMarker: null,
      requestEncoding: null,
      framing: 'events',
      accounting: OPENROUTER_ACCOUNTING,
      auth: null,
    },
    limits: FRAMES,
    diagnostics: [],
    carried: [],
    requestBytes: 9000,
  })
  for await (const fact of facts)
    if (fact.kind === 'ended' && fact.termination.kind === 'failed') return fact.termination.fault
  throw new Error('expected a failure')
}

const named = (error_type: string) => ({ error: { message: 'm', metadata: { error_type } } })

describe('what an upstream refusal means', () => {
  it.each([
    [408, null, 'upstream-unavailable'],
    [429, null, 'upstream-unavailable'],
    [503, null, 'upstream-unavailable'],
    [401, null, 'credential'],
    [401, { error: { type: 'invalid_request_error', code: 'invalid_api_key' } }, 'credential'],
    [403, null, 'credential'],
    [403, named('content_policy_violation'), 'input-rejected'],
    [403, named('refusal'), 'input-rejected'],
    [403, { error: { type: 'permission_error' } }, 'credential'],
    [400, named('context_length_exceeded'), 'input-rejected'],
    [404, null, 'input-rejected'],
  ])('%i with %j is %s', async (status, body, cause) => {
    expect(await faultOf(status, body)).toMatchObject({ cause, upstreamStatus: String(status) })
  })

  it('an account with nothing left is not a limit that passes', async () => {
    const fault = await faultOf(429, { error: { code: 'insufficient_quota', message: 'm' } })
    expect(fault).toMatchObject({ cause: 'input-rejected', exhausted: true })
    expect(fault).not.toHaveProperty('throttled')
  })
})

describe('a request refused for its size', () => {
  it.each([
    [413, null],
    [413, named('payload_too_large')],
    [400, { error: { type: 'request_too_large' } }],
  ])('%i with %j says how large it was', async (status, body) => {
    expect(await faultOf(status, body)).toMatchObject({
      cause: 'input-over-limit',
      upstreamStatus: String(status),
      reported: { metric: 'request-bytes', limit: null, actual: '9000' },
    })
  })
})

describe('how long the upstream asks to wait', () => {
  it.each([
    [429, '7', '7000'],
    [503, '0.5', '500'],
    [429, ' 12 ', '12000'],
  ])('%i with Retry-After %j', async (status, header, wait) => {
    expect(await faultOf(status, null, { 'retry-after': header })).toMatchObject({
      retryAfterMs: wait,
    })
  })

  it.each([
    ['a date', 429, 'Wed, 21 Oct 2026 07:28:00 GMT'],
    ['nothing readable', 429, 'soon'],
    ['a refusal that does not pass', 400, '7'],
  ])('%s gives none', async (_name, status, header) => {
    expect(await faultOf(status, null, { 'retry-after': header })).not.toHaveProperty(
      'retryAfterMs',
    )
  })
})
