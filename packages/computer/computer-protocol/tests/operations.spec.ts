import { describe, expect, it } from 'vitest'
import { computerProtocol } from '@omne-harness/computer-protocol'
import { expectRoundTrip, readSample, tenant } from './fixtures/samples.ts'

const { operations, observations } = computerProtocol
const read = operations['read-keep-out']

describe('computer/v1', () => {
  it('is computer major 1: one read by login, counted as access, and no observation', () => {
    expect([computerProtocol.name, computerProtocol.major]).toEqual(['computer', 1])
    expect(Object.keys(operations)).toEqual(['read-keep-out'])
    expect(Object.keys(observations)).toEqual([])
    expect([read.identity, read.effect, read.limit, read.countsAsAccess]).toEqual([
      'login',
      'read',
      'small',
      true,
    ])
    expect(Object.keys(read.outcomes).sort()).toEqual([
      'basis-unavailable',
      'conflict',
      'denied',
      'protocol-rejected',
      'succeeded',
    ])
  })

  it('reads back what is asked, and nothing it does not name', () => {
    expectRoundTrip(read.body, { tenant })
    for (const wrong of [{}, { tenant: 'nobody' }, { tenant, app: 'Notes' }])
      expect(readSample(read.body, wrong).ok).toBe(false)
  })

  it('tells applications by key and name, whose entries they are not told by, and no title of a window', () => {
    const { succeeded, conflict } = read.outcomes
    expectRoundTrip(succeeded, { apps: [], given: [], denied: [] })
    const lookOnly = [{ key: 'b', name: 'Bank' }]
    expectRoundTrip(succeeded, { apps: [], given: [], denied: [], lookOnly })
    expectRoundTrip(succeeded, {
      apps: [{ key: 'k', name: 'Notes', running: true }],
      given: [
        { key: 'opens:web-addresses', kind: 'web-addresses' },
        { key: 'k', kind: 'app', name: 'N' },
      ],
      denied: [
        { key: 'k', name: 'Notes' },
        { key: 's', name: 'Surf', site: 'https://a.example' },
      ],
    })
    const titled = { key: 'k', name: 'Notes', running: true, title: 'Diary' }
    expect(readSample(succeeded, { apps: [titled], given: [], denied: [] }).ok).toBe(false)
    expectRoundTrip(conflict, { reason: 'another-tenant' })
    expect(readSample(conflict, { reason: 'because' }).ok).toBe(false)
  })
})
