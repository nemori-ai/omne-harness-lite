import { describe, expect, it } from 'vitest'
import { pageBundlesProtocol } from '@omne-harness/page-bundle-protocol'
import { expectRoundTrip, readSample } from './fixtures/samples.ts'

const operations = pageBundlesProtocol.operations
const version = {
  version: '0.2.0',
  digest: 'a'.repeat(64),
  note: '侧栏能放到右边',
  publisher: 'omne release',
  time: '2026-11-29T12:00:00.000Z',
  commit: 'b016c19dccb1ccb620f235b8e6e38141249be189',
}
const at = { version: '0.2.0', path: 'index.html', offset: 0, limit: 65536 }

describe('the bodies of page-bundles/v1 go to the wire and back unchanged', () => {
  it.each([
    ['list', {}],
    ['read-file', at],
    ['read-file', { ...at, path: 'assets/app.js', offset: 65536 }],
  ] as const)('%s %j', (name, body) => {
    expectRoundTrip(operations[name].body, body)
  })

  it.each([
    ['list', { tenant: 'x' }],
    ['read-file', { ...at, offset: -1 }],
    ['read-file', { ...at, limit: '10' }],
    ['read-file', { version: '0.2.0', path: 'index.html', offset: 0 }],
  ] as const)('%s refuses %j', (name, body) => {
    expect(readSample(operations[name].body, body).ok).toBe(false)
  })
})

describe('the outcomes of page-bundles/v1 go to the wire and back unchanged', () => {
  it.each([
    ['list', 'succeeded', { versions: [] }],
    ['list', 'succeeded', { versions: [version, { ...version, version: '0.3.0' }] }],
    ['read-file', 'succeeded', { part: 'aGVsbG8=', next: 5, bytes: 120, digest: 'c'.repeat(64) }],
    ['read-file', 'succeeded', { part: '', next: null, bytes: 0, digest: 'c'.repeat(64) }],
    ['read-file', 'not-found', { reason: 'version' }],
    ['read-file', 'not-found', { reason: 'file' }],
    ['read-file', 'limited', {}],
  ] as const)('%s %s %j', (name, outcome, body) => {
    const outcomes = operations[name].outcomes as Record<string, unknown>
    expectRoundTrip(outcomes[outcome] as never, body)
  })

  it.each([
    ['list', 'succeeded', { versions: [{ ...version, time: 'yesterday' }] }],
    ['list', 'succeeded', { versions: [{ ...version, commit: undefined }] }],
    ['read-file', 'succeeded', { part: 'aGVsbG8=', next: null, bytes: 5 }],
    ['read-file', 'not-found', { reason: 'plugin' }],
  ] as const)('%s %s refuses %j', (name, outcome, body) => {
    const outcomes = operations[name].outcomes as Record<string, unknown>
    expect(readSample(outcomes[outcome] as never, body).ok).toBe(false)
  })

  it('a part is bytes in the process and base64 on the wire', () => {
    const body = expectRoundTrip(operations['read-file'].outcomes.succeeded, {
      part: 'aGVsbG8=',
      next: null,
      bytes: 5,
      digest: 'c'.repeat(64),
    }) as { part: Uint8Array }
    expect(new TextDecoder().decode(body.part)).toBe('hello')
  })
})
