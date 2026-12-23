import { describe, expect, it } from 'vitest'
import { sessionProtocol } from '@omne-harness/session-protocol'
import { expectRoundTrip, readSample, session, tenant } from './fixtures/samples.ts'

const read = sessionProtocol.operations['read-resource-selection']
const always = ['succeeded', 'protocol-rejected', 'basis-unavailable', 'denied', 'unknown']
const workspace = {
  kind: 'workspace',
  workspace: 'wsp_00000000000000000000000001',
  instance: 'wsi_00000000000000000000000001',
}
const drb = { kind: 'drb', drb: 'drb_00000000000000000000000001' }
const roots = [
  { member: 'repo', directory: '/srv/blog' },
  { member: 'notes', directory: '/srv/notes' },
]

describe('read-resource-selection', () => {
  it('is a login read of the small limit that counts as access', () => {
    expect({
      identity: read.identity,
      effect: read.effect,
      limit: read.limit,
      counts: read.countsAsAccess,
    }).toEqual({ identity: 'login', effect: 'read', limit: 'small', counts: true })
    expect(
      Object.keys(read.outcomes)
        .filter(name => !always.includes(name))
        .sort(),
    ).toEqual(['not-found'])
  })

  it('names the session it reads, and nothing else', () => {
    expectRoundTrip(read.body, { tenant, session })
    for (const sample of [{ tenant }, { tenant, session, resource: workspace }])
      expect(readSample(read.body, sample).ok).toBe(false)
  })

  it('answers each of the four states of the working directory', () => {
    const at = { revision: '7', reason: null, roots: [] }
    const succeeded = read.outcomes.succeeded
    expectRoundTrip(succeeded, { ...at, resource: null, state: 'default', directory: '/srv/d' })
    expectRoundTrip(succeeded, {
      ...at,
      resource: null,
      state: 'default',
      directory: '/srv/d',
      emptied: true,
    })
    expectRoundTrip(succeeded, { ...at, resource: workspace, state: 'attached', directory: '/a' })
    expectRoundTrip(succeeded, {
      ...at,
      resource: drb,
      state: 'drb',
      directory: '/srv/blog',
      roots,
    })
    expectRoundTrip(succeeded, {
      ...at,
      resource: workspace,
      state: 'unusable',
      directory: null,
      reason: 'not-permitted',
    })
    expectRoundTrip(succeeded, {
      ...at,
      resource: drb,
      state: 'unusable',
      directory: null,
      reason: 'released',
    })
  })

  it('refuses an answer outside its rules', () => {
    const at = { revision: '7', reason: null, roots: [] }
    const directory = '/srv/blog'
    for (const sample of [
      { ...at, resource: workspace, state: 'other', directory: null },
      { ...at, resource: workspace, state: 'attached', directory: '' },
      { ...at, resource: { kind: 'workspace', workspace: workspace.workspace }, state: 'default' },
      { ...at, resource: drb, state: 'drb', directory, roots: [{ member: 'repo' }] },
      { ...at, resource: drb, state: 'drb', directory, roots: [{ member: '', directory }] },
      { revision: '7', reason: null, resource: drb, state: 'drb', directory },
      { reason: null, roots: [], resource: null, state: 'default', directory },
      { ...at, workspace: null, state: 'default', directory },
    ])
      expect(readSample(read.outcomes.succeeded, sample).ok, JSON.stringify(sample)).toBe(false)
  })
})
