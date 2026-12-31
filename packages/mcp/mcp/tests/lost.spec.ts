import { describe, expect, it } from 'vitest'
import type { PeerAnswer } from '@omne-harness/mcp-contract'
import type { TransportFailure } from '@omne-harness/mcp-contract/provider'
import { endpointRefOf, jsonOf, peerIdentityOf } from '@omne-harness/mcp-contract/testing'
import { admit } from '../src/internal/gate.ts'
import { connectionFailureOf, loseIfLost, lostOf } from '../src/internal/lost.ts'
import { startTimeout } from '../src/internal/port.ts'
import { createConnectionTable } from '../src/internal/table.ts'
import { alice } from './doubles/identities.ts'
import { adoptHttp, world } from './doubles/world.ts'

const files = endpointRefOf('files')

const DISCOVERY = {
  resourceMetadataUrl: 'https://peer.test/.well-known/oauth-protected-resource',
  metadata: 'unavailable',
  issuers: [],
  scopes: [],
} as const

describe('lostOf: what one answer of the transport means for a ready connection', () => {
  it.each([
    [
      { kind: 'not-sent', cause: 'connection-unavailable', unusable: 'stream-broken' },
      'stream-broken',
    ],
    [{ kind: 'not-sent', cause: 'session-ended', unusable: 'session-ended' }, 'session-ended'],
    [{ kind: 'no-answer', cause: 'abandoned', unusable: 'stream-broken' }, 'stream-broken'],
  ] as const)(
    'rule 1: an answer with the mark (%o) loses the connection for the mark, not the cause (%s), and marks the catalog connection-unavailable',
    (answer, reason) => {
      expect(lostOf(answer)).toEqual({ reason, mark: 'connection-unavailable' })
    },
  )

  it('rule 1b: a credential the peer rejected loses the connection for credential-rejected and marks the catalog with it (C101)', () => {
    expect(
      lostOf({
        kind: 'not-sent',
        cause: 'connection-unavailable',
        unusable: 'credential-rejected',
      }),
    ).toEqual({ reason: 'credential-rejected', mark: 'credential-rejected' })
  })

  it('a call refused for its credential tells the caller the credential was rejected (C101)', () => {
    expect(
      connectionFailureOf({
        kind: 'not-sent',
        cause: 'connection-unavailable',
        unusable: 'credential-rejected',
      }),
    ).toEqual({ kind: 'credential-unavailable', cause: 'rejected' })
    expect(
      connectionFailureOf({
        kind: 'not-sent',
        cause: 'connection-unavailable',
        unusable: 'stream-broken',
      }),
    ).toEqual({ kind: 'connection-unavailable' })
  })

  it('rule 2: not-sent (authorization-required) loses the connection for it and marks the catalog with it', () => {
    expect(
      lostOf({ kind: 'not-sent', cause: 'authorization-required', discovery: DISCOVERY }),
    ).toEqual({ reason: 'authorization-required', mark: 'authorization-required' })
  })

  it.each<TransportFailure | PeerAnswer>([
    { kind: 'not-sent', cause: 'connection-unavailable' },
    { kind: 'not-sent', cause: 'session-ended' },
    { kind: 'no-answer', cause: 'stream-broken' },
    { kind: 'no-answer', cause: 'abandoned' },
    { kind: 'error-answer', code: -32603, message: 'internal' },
    { kind: 'answer-malformed', what: 'tools-missing' },
    { kind: 'result', result: jsonOf({}) },
    { kind: 'error', error: jsonOf({ code: -32603, message: 'internal' }) },
  ])('rule 3: %o without the mark leaves the connection as it is', answer => {
    expect(lostOf(answer)).toBeUndefined()
  })
})

describe('loseIfLost: the one place a request hands what lostOf found to the table', () => {
  async function readyTable() {
    const w = world({ script: [{ discover: peerIdentityOf() }] })
    adoptHttp(w, files, { auth: 'none' })
    const table = createConnectionTable(w.ports, w.config)
    const decision = await admit(w.ports, alice, files)
    if (decision.kind !== 'admitted') throw new Error(`not admitted: ${decision.kind}`)
    const ensured = await table.ensure(decision.endpoint, alice)
    if (!('ok' in ensured)) throw new Error('ensure failed')
    return { table, ensured: ensured.ok, holding: decision.endpoint.ref.holding }
  }

  it.each<[TransportFailure | PeerAnswer, string]>([
    [{ kind: 'no-answer', cause: 'abandoned', unusable: 'stream-broken' }, 'stream-broken'],
    [
      { kind: 'not-sent', cause: 'authorization-required', discovery: DISCOVERY },
      'authorization-required',
    ],
    [
      { kind: 'not-sent', cause: 'connection-unavailable', unusable: 'credential-rejected' },
      'credential-rejected',
    ],
  ])('%o loses the ready connection for %s', async (answer, reason) => {
    const { table, ensured, holding } = await readyTable()
    loseIfLost(table, ensured, answer)
    expect(table.stateOf(alice.tenant, holding)).toMatchObject({ kind: 'lost', reason })
  })

  it.each<TransportFailure | PeerAnswer>([
    { kind: 'no-answer', cause: 'stream-broken' },
    { kind: 'not-sent', cause: 'connection-unavailable' },
    { kind: 'error', error: jsonOf({ code: -32603, message: 'internal' }) },
  ])('%o leaves the ready connection ready', async answer => {
    const { table, ensured, holding } = await readyTable()
    loseIfLost(table, ensured, answer)
    expect(table.stateOf(alice.tenant, holding)).toMatchObject({ kind: 'ready' })
  })
})

describe('a status page hears when a connection is lost', () => {
  it('a connection that could not be made tells it too, once the endpoint stands as lost, and each time it was tried: who read it meanwhile read it as preparing', async () => {
    const out = { discover: { kind: 'not-sent', cause: 'connection-unavailable' } } as const
    const w = world({ script: [out, out, out, { discover: peerIdentityOf() }] })
    adoptHttp(w, files, { auth: 'none' })
    const stood: string[] = []
    const decision = await admit(w.ports, alice, files)
    if (decision.kind !== 'admitted') throw new Error(`not admitted: ${decision.kind}`)
    const { holding } = decision.endpoint.ref
    const table = createConnectionTable(w.ports, w.config, {
      startBound: startTimeout,
      changed: tenant => stood.push(table.stateOf(tenant, holding).kind),
    })
    for (let tries = 0; tries < 3; tries += 1)
      expect(await table.ensure(decision.endpoint, alice)).toHaveProperty('failure')
    expect(stood).toEqual(['lost', 'lost', 'lost'])
    expect(await table.ensure(decision.endpoint, alice)).toHaveProperty('ok')
    expect(stood).toEqual(['lost', 'lost', 'lost', 'ready'])
  })

  it('losing a ready connection tells the change for its tenant once; an answer that leaves it ready tells nothing', async () => {
    const told: string[] = []
    const w = world({ script: [{ discover: peerIdentityOf() }] })
    adoptHttp(w, files, { auth: 'none' })
    const table = createConnectionTable(w.ports, w.config, {
      startBound: startTimeout,
      changed: tenant => told.push(JSON.stringify(tenant)),
    })
    const decision = await admit(w.ports, alice, files)
    if (decision.kind !== 'admitted') throw new Error(`not admitted: ${decision.kind}`)
    const ensured = await table.ensure(decision.endpoint, alice)
    if (!('ok' in ensured)) throw new Error('ensure failed')
    expect(told.splice(0)).toEqual([JSON.stringify(alice.tenant)])
    loseIfLost(table, ensured.ok, { kind: 'not-sent', cause: 'connection-unavailable' })
    expect(told).toEqual([])
    loseIfLost(table, ensured.ok, {
      kind: 'not-sent',
      cause: 'connection-unavailable',
      unusable: 'credential-rejected',
    })
    expect(told).toEqual([JSON.stringify(alice.tenant)])
  })
})
