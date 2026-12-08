// @module-tag slow
import { tenantCodec } from '@omne-harness/legal-identity'
import { mcpProtocol } from '@omne-harness/mcp-protocol'
import { tenantIdSchema } from '@omne-harness/notification-contract'
import { notificationCatalogKey } from '@omne-harness/notification-cordis-contract/cordis'
import { createClient } from '@omne-harness/sdk/core'
import { afterEach, describe, expect, it } from 'vitest'
import { savedTenant } from '../../r9/support.ts'
import {
  originOf,
  protocolTransport,
  savedCredentials,
  tenantOf,
} from '../../support/protocol-clients.ts'
import { onReleaseTree, pollUntil, toolCallsThenText } from '../../support/release-tree.ts'
import type { ReleaseTree } from '../../support/release-tree.ts'
import { freePort, testAuthServer } from '../mcp/auth-server.ts'
import { modernPeer } from '../mcp/peer.ts'

const servers: { close(): Promise<void> }[] = []
afterEach(async () => {
  await Promise.all(servers.splice(0).map(server => server.close()))
})

const INCIDENT = {
  name: 'incident.created',
  description: 'an incident was opened',
  delivery: ['poll', 'push'],
  inputSchema: { type: 'object', properties: {} },
  payloadSchema: { type: 'object' },
}

const oauthConfig = (callbackPort: number) => ({
  mcp: {
    oauth: {
      callbackPort,
      pendingMs: 600_000,
      refreshLeadMs: 60_000,
      requestMs: 10_000,
      metadataDocument: null,
    },
  },
})

async function ran(tree: ReleaseTree, args: readonly string[]): Promise<void> {
  const done = await tree.cli(args)
  expect(done.status, `${args.join(' ')}: ${done.stdout}${done.stderr}`).toBe(0)
}

/** The event types of the endpoint `live` the owner's catalog lists to subscribe to. */
async function eventTypesOfLive(tree: ReleaseTree) {
  const tenant = tenantCodec.encode(tree.registrar().tenant)
  if (!tenant.ok) throw new Error('fixture: the tenant')
  const owner = {
    tenant: tenantIdSchema.parse(tenant.value),
    subject: null,
    actor: { kind: 'owner' },
  }
  const listed = await tree.scope.get(notificationCatalogKey)?.sources(owner as never)
  if (listed?.kind !== 'done') return listed?.kind ?? 'absent'
  const live = listed.value.find(each => each.label === 'live')
  return (live?.types ?? []).filter(type => type.kind === 'event').map(type => type.name)
}

describe('notifications scene 14: an MCP endpoint that wants a login, as a source of events', () => {
  it(
    'lists no event type of the endpoint before the owner logs in, and lists them once the owner has',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const authority = await testAuthServer()
      servers.push(authority)
      const peer = await modernPeer(
        [{ name: 'echo', description: 'Says it back.', answer: 'echo' }],
        {
          events: [INCIDENT],
          oauth: {
            authorizationServer: authority.base,
            check: header =>
              authority.holds(header?.replace(/^Bearer /u, '') ?? '') ? 'ok' : 'unauthorized',
          },
        },
      )
      servers.push(peer)
      const port = await freePort()
      const exit = await onReleaseTree(
        { script: toolCallsThenText(() => []), rowConfig: oauthConfig(port) },
        async tree => {
          const tenant = tenantOf(savedTenant(tree.home))
          const mcp = createClient(
            mcpProtocol,
            protocolTransport(originOf(tree.port), savedCredentials(tree.home)),
          )
          await ran(tree, [
            'asset',
            'create',
            'mcp:live',
            '--data',
            '{"name":"live","transport":"streamable-http","auth":"oauth"}',
          ])
          await ran(tree, [
            'setting',
            'set',
            'mcp:live',
            'target',
            '--value',
            JSON.stringify(peer.target),
          ])
          const refused = await mcp['refresh-endpoint']({ tenant, name: 'live' })
          expect(refused).toEqual({
            outcome: 'succeeded',
            body: {
              refreshed: 'failed',
              reason:
                'the endpoint is not connected and has no credential: a person connects it on the 资产 page, tab MCP, with 连接, or sets its credential in its settings',
            },
          })
          expect(await mcp['read-endpoint']({ tenant, name: 'live' })).toMatchObject({
            outcome: 'succeeded',
            body: { endpoint: { credentialState: 'absent' } },
          })
          expect(await eventTypesOfLive(tree)).toEqual([])
          expect(peer.asked.get('events/list') ?? 0).toBe(0)

          const begun = await mcp['begin-connect']({ tenant, name: 'live' })
          if (begun.outcome !== 'succeeded') throw new Error(JSON.stringify(begun))
          const consent = await fetch(new URL(begun.body.url), { redirect: 'manual' })
          const page = await (await fetch(consent.headers.get('location') ?? '')).text()
          expect(page).toContain('连上了')
          expect(await mcp['refresh-endpoint']({ tenant, name: 'live' })).toEqual({
            outcome: 'succeeded',
            body: { refreshed: 'published', reason: null },
          })
          const listed = await pollUntil(
            'the event types of the endpoint to be listed',
            () => eventTypesOfLive(tree),
            types => Array.isArray(types) && types.length > 0,
          )
          expect(listed).toEqual(['incident.created'])
        },
      )
      expect(exit).toBe(0)
    },
  )
})
