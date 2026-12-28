import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import type { AgentExecutionId } from '@omne-harness/agent-contract'
import type { SessionCommand } from '@omne-harness/session-contract'
import {
  adoptedInitializationFixture,
  creation,
  evidence,
  initializationFixtureFacts,
  initializationFixtureGuard,
  operationId,
  sessionId,
  testingTenant,
} from '@omne-harness/session-contract/testing'
import { executionLoopGraphs } from '../src/cordis/agent-journal-provider.ts'
import { sessionLoopGraphs } from '../src/cordis/loop-graphs.ts'
import { sqlScene } from './fixtures/sql-scene.ts'

// Agent reads a graph a session was created with by its digest, from the tenant that keeps it (C304).

const scenes: Awaited<ReturnType<typeof sqlScene>>[] = []
afterEach(async () => {
  for (const scene of scenes.splice(0)) await scene.close()
})

const text = '{"nodes":{"take":{"kind":"take"}},"start":"take","vars":{}}'
const digest = `sha256:${createHash('sha256').update(text).digest('hex')}`
const OWNER = '@omne-harness/session-adapters/loop-graphs'
const EXECUTION = 'execution-1' as AgentExecutionId
const reader = { principal: 'reader', execution: EXECUTION }

async function handedIn() {
  const scene = await sqlScene('graph-handed')
  scenes.push(scene)
  const access = { ...scene.access, session: sessionId('graph-session') }
  const command: SessionCommand = {
    kind: 'create',
    input: {
      tenant: access.tenant,
      session: access.session,
      operation: operationId('create-graph-session'),
      creation: creation({ initialLoop: { digest, basis: evidence('loop') } }),
      loopGraph: JSON.parse(text),
    },
  }
  const fixture = initializationFixtureFacts(command, null, adoptedInitializationFixture(command))
  const created = await scene.port.commit({
    access,
    command,
    guards: [initializationFixtureGuard(fixture)],
  })
  expect(created).toHaveProperty('ok')
  const graphs = sessionLoopGraphs({
    storage: scene.storage,
    tenantDomainLookup: { lookup: async () => ({ kind: 'ready', domain: scene.domain }) },
  })
  return { scene, graphs }
}

it('reads back the very graph the session was created with', async () => {
  const { scene, graphs } = await handedIn()
  const read = await graphs.read({ ...reader, tenant: scene.access.tenant, digest })
  expect(read).toEqual({ ok: JSON.parse(text) })
})

it('answers another tenant that it keeps no graph by that digest', async () => {
  const { graphs } = await handedIn()
  const other = testingTenant('org_an0th3rt3nant0000000000000', 'acc_an0th3rt3nant0000000000000')
  expect(await graphs.read({ ...reader, tenant: other, digest })).toEqual({
    failure: { kind: 'unavailable', owner: OWNER, diagnostic: `no graph is kept as ${digest}` },
  })
})

const reading = (
  lookup: () => Promise<unknown>,
  read: () => Promise<unknown> = async () => ({ kind: 'read', output: null }),
) =>
  sessionLoopGraphs({
    storage: { read } as never,
    tenantDomainLookup: { lookup } as never,
  })
const ready = async () => ({ kind: 'ready', domain: { domain: 'd' } })
const away = (diagnostic: string) => ({
  failure: { kind: 'unavailable', owner: OWNER, diagnostic },
})

it('answers each way it cannot read the graph, and a graph whose bytes are not its digest', async () => {
  const tenant = testingTenant('org_an0th3rt3nant0000000000000', 'acc_an0th3rt3nant0000000000000')
  const ask = (graphs: ReturnType<typeof reading>, of: unknown = tenant) =>
    graphs.read({ ...reader, tenant: of as never, digest })
  expect(await ask(reading(ready), 'no tenant')).toEqual({
    failure: { kind: 'denied', action: 'read-loop-graph' },
  })
  expect(await ask(reading(async () => ({ kind: 'unregistered' })))).toEqual(
    away('the tenant has no transaction domain'),
  )
  expect(
    await ask(reading(async () => ({ kind: 'unavailable', diagnostic: 'the domains are away' }))),
  ).toEqual(away('the domains are away'))
  expect(
    await ask(
      reading(async () => {
        throw new Error('boom')
      }),
    ),
  ).toEqual(away('tenant domain lookup threw: Error: boom'))
  const unread = reading(ready, async () => ({ kind: 'unavailable', reason: 'the reader is away' }))
  expect(await ask(unread)).toEqual(away('the reader is away'))
  const tampered = { kind: 'blob', digest, media: 'application/json', size: '2', payload: '{}' }
  expect(await ask(reading(ready, async () => ({ kind: 'read', output: tampered })))).toEqual(
    away(`the graph kept as ${digest} differs from its digest`),
  )
})

it('answers a digest nothing was created with as not kept', async () => {
  const { scene, graphs } = await handedIn()
  const none = `sha256:${'0'.repeat(64)}`
  expect(await graphs.read({ ...reader, tenant: scene.access.tenant, digest: none })).toEqual({
    failure: { kind: 'unavailable', owner: OWNER, diagnostic: `no graph is kept as ${none}` },
  })
})

it('reads in the domain of the session of the execution when sessions keep domains of their own', async () => {
  const { scene } = await handedIn()
  const asked: unknown[] = []
  const graphs = sessionLoopGraphs({
    storage: scene.storage,
    tenantDomainLookup: {
      lookup: async () => ({ kind: 'unavailable', diagnostic: 'the tenant domain is not asked' }),
    },
    keptDomain: async (tenant, { execution }) => {
      asked.push([tenant, execution])
      return execution === EXECUTION
        ? { kind: 'ready', domain: scene.domain }
        : { kind: 'unavailable', diagnostic: `the session of execution ${execution} is not known` }
    },
  })
  const { tenant } = scene.access
  expect(await graphs.read({ ...reader, tenant, digest })).toEqual({ ok: JSON.parse(text) })
  const other = 'execution-2' as AgentExecutionId
  expect(await graphs.read({ principal: 'reader', execution: other, tenant, digest })).toEqual(
    away('the session of execution execution-2 is not known'),
  )
  expect(asked.map(each => (each as string[])[1])).toEqual([EXECUTION, other])
})

describe('the graphs of an assembly whose sessions keep domains of their own', () => {
  const tenant = testingTenant('org_an0th3rt3nant0000000000000', 'acc_an0th3rt3nant0000000000000')
  const tenantDomain = { domain: 'of the tenant' }
  const sessionDomain = { domain: 'of the session' }
  const blob = { kind: 'blob', digest, media: 'application/json', size: '2', payload: text }

  function assembled(index: unknown, perSession = true) {
    const reads: string[] = []
    const storage = {
      database: {},
      read: async (request: { domain: { domain: string }; requestKey: string }) => {
        reads.push(request.domain.domain)
        const output = request.domain === tenantDomain && perSession ? index : blob
        return { kind: 'read', requestKey: request.requestKey, output }
      },
    }
    const graphs = executionLoopGraphs({
      storage: storage as never,
      tenantDomainLookup: {
        lookup: async () => ({ kind: 'ready', domain: tenantDomain }),
      } as never,
      ...(perSession
        ? {
            sessionDomainLookup: {
              lookup: async (asked: { session: string }) =>
                asked.session === 'session-1'
                  ? { kind: 'ready', domain: sessionDomain }
                  : { kind: 'unregistered' },
            } as never,
          }
        : {}),
    })
    return { reads, graphs }
  }

  it('finds the session of the execution in the index of the tenant, and reads the graph where that session keeps its facts', async () => {
    const { reads, graphs } = assembled({ session: 'session-1', run: 'run-1', position: '1' })
    expect(await graphs.read({ ...reader, tenant, digest })).toEqual({ ok: JSON.parse(text) })
    expect(reads).toEqual(['of the tenant', 'of the session'])
  })

  it('answers unavailable for a read without its execution, and for an execution no session is known for', async () => {
    const { reads, graphs } = assembled(null)
    expect(await graphs.read({ principal: 'reader', tenant, digest })).toEqual(
      away('the graph is asked for without its execution'),
    )
    expect(reads).toEqual([])
    expect(await graphs.read({ ...reader, tenant, digest })).toEqual(
      away(`the session of execution ${EXECUTION} is not known`),
    )
  })

  it('answers unavailable when the session of the execution has no domain', async () => {
    const { graphs } = assembled({ session: 'session-2', run: 'run-1', position: '1' })
    expect(await graphs.read({ ...reader, tenant, digest })).toEqual(
      away('the session has no transaction domain'),
    )
  })

  it('reads the domain of the tenant, and asks no index, when sessions keep no domains of their own', async () => {
    const { reads, graphs } = assembled(null, false)
    expect(await graphs.read({ principal: 'reader', tenant, digest })).toEqual({
      ok: JSON.parse(text),
    })
    expect(reads).toEqual(['of the tenant'])
  })
})
