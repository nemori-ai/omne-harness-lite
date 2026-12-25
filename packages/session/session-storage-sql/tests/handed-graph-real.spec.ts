// @module-tag slow
import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, expect, it } from 'vitest'
import type { SessionCommand } from '@omne-harness/session-contract'
import {
  adoptedInitializationFixture,
  creation,
  evidence,
  initializationFixtureFacts,
  initializationFixtureGuard,
  operationId,
  ordinaryInput,
  sessionId,
} from '@omne-harness/session-contract/testing'
import { blobDigest, canonicalText } from '../src/codec.ts'
import { packed } from '../src/worker/support.ts'
import {
  openRealApp,
  ownerDomainOf,
  TENANT_A,
  TENANT_B,
  textOf,
  type RealApp,
} from './fixtures/real-provider.ts'

// A graph handed in with a create, on the real provider: kept once by its digest, beside the log (C304).

const apps: RealApp[] = []
afterEach(async () => {
  for (const app of apps.splice(0)) await app.dispose()
})

const text = '{"nodes":{"take":{"kind":"take"}},"start":"take","vars":{}}'
const digestOf = (graph: string) => `sha256:${createHash('sha256').update(graph).digest('hex')}`
const digest = digestOf(text)

function creating(
  a: RealApp,
  tenant: typeof TENANT_A,
  session: string,
  graph = text,
  operation = `create-${session}`,
  extra: Parameters<typeof creation>[0] = {},
) {
  const command: SessionCommand = {
    kind: 'create',
    input: {
      tenant,
      session: sessionId(session),
      operation: operationId(operation),
      creation: creation({
        initialLoop: { digest: digestOf(graph), basis: evidence('loop') },
        ...extra,
      }),
      loopGraph: JSON.parse(graph),
    },
  }
  const fixture = initializationFixtureFacts(command, null, adoptedInitializationFixture(command))
  const guards = [initializationFixtureGuard(fixture)]
  return a.port.commit({ access: a.access(tenant, session), command, guards })
}

function blobs(a: RealApp, tenant: typeof TENANT_A, of = digest, domain = a.domainOf(tenant)) {
  const db = new DatabaseSync(a.domainFile(domain))
  try {
    return db
      .prepare('SELECT digest, media, payload FROM sl_blob WHERE tenant = ? AND digest = ?')
      .all(textOf(tenant), of)
  } finally {
    db.close()
  }
}

it('keeps the graph once by its digest, in the commit that creates the session, and only for its tenant', async () => {
  const a = await openRealApp()
  apps.push(a)
  expect(await creating(a, TENANT_A, 'session-1')).toHaveProperty('ok')
  expect(await creating(a, TENANT_A, 'session-2')).toHaveProperty('ok')
  const kept = blobs(a, TENANT_A)
  expect(kept).toHaveLength(1)
  expect(kept[0]).toMatchObject({ digest, media: 'application/json' })
  expect(packed(kept[0]!['payload'] as never)).toBe(text)
  expect(blobs(a, TENANT_B)).toEqual([])
})

it('keeps the graph and the first message of one create, both in its commit', async () => {
  const a = await openRealApp()
  apps.push(a)
  const initial = ordinaryInput('in-1', 'the words')
  const made = await creating(a, TENANT_A, 'session-1', text, 'create-both', { initial })
  expect(made).toHaveProperty('ok')
  const message = canonicalText(initial.message)
  for (const [of, payload] of [
    [digest, text],
    [blobDigest(message), message],
  ] as const) {
    const [kept, ...more] = blobs(a, TENANT_A, of)
    expect(more).toEqual([])
    expect(packed(kept!['payload'] as never)).toBe(payload)
  }
})

it('keeps nothing when the creation is refused', async () => {
  const a = await openRealApp()
  apps.push(a)
  expect(await creating(a, TENANT_A, 'session-1')).toHaveProperty('ok')
  const other = text.replace('"start":"take"', '"start":"other"')
  const again = await creating(a, TENANT_A, 'session-1', other, 'create-again')
  expect(again).toMatchObject({
    failure: { kind: 'invalid', reason: 'the session already exists' },
  })
  expect(blobs(a, TENANT_A, digestOf(other))).toEqual([])
})

it('keeps the graph in the domain of the session when the session keeps a domain of its own', async () => {
  const a = await openRealApp({ owners: true })
  apps.push(a)
  expect(await creating(a, TENANT_A, 'session-1')).toHaveProperty('ok')
  const own = ownerDomainOf('session-1')
  const kept = blobs(a, TENANT_A, digest, own)
  expect(kept).toHaveLength(1)
  expect(packed(kept[0]!['payload'] as never)).toBe(text)
  expect(blobs(a, TENANT_A)).toEqual([])
})
