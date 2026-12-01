// @module-tag slow
// A condition the peer filters on: the adapter asks the peer with the arguments, and the inbox keeps what meets it.
import { tenantCodec } from '@omne-harness/legal-identity'
import { tenantIdSchema } from '@omne-harness/notification-contract'
import {
  notificationCatalogKey,
  notificationInboxKey,
  notificationSubscriptionsKey,
} from '@omne-harness/notification-cordis-contract/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import {
  onReleaseTreeRuns,
  pollUntil,
  toolCallsThenText,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { modernPeer, type ModernPeer } from '../mcp/peer.ts'

const PERSON = { kind: 'person' } as const
const peers: ModernPeer[] = []
afterEach(async () => {
  await Promise.all(peers.splice(0).map(peer => peer.close()))
})

function owner(tree: ReleaseTree) {
  const tenant = tenantCodec.encode(tree.registrar().tenant)
  if (!tenant.ok) throw new Error('fixture: the tenant')
  return {
    tenant: tenantIdSchema.parse(tenant.value),
    subject: null,
    actor: { kind: 'owner' },
  } as const
}

async function ran(tree: ReleaseTree, args: readonly string[]): Promise<string> {
  const done = await tree.cli(args)
  expect(done.status, `${args.join(' ')}: ${done.stdout}${done.stderr}`).toBe(0)
  return done.stdout
}

async function sourceOfLive(tree: ReleaseTree) {
  const listed = await tree.scope.get(notificationCatalogKey)?.sources(owner(tree))
  return listed?.kind === 'done' ? listed.value.find(each => each.label === 'live') : undefined
}

async function inbox(tree: ReleaseTree, source: string) {
  const asOwner = owner(tree)
  const inboxOf = tree.scope.get(notificationInboxKey)
  const page = await inboxOf?.list(asOwner, {
    recipient: PERSON,
    filter: 'all',
    after: null,
    limit: 50,
  })
  if (page?.kind !== 'done') return page?.kind ?? 'absent'
  const seen = []
  for (const entry of page.value.entries.filter(each => each.source === source)) {
    const read = await inboxOf?.read(asOwner, { recipient: PERSON, identity: entry.identity })
    seen.push({
      eventId: entry.identity.eventId,
      body: read?.kind === 'done' ? read.value.body : null,
    })
  }
  return seen.sort((a, b) => a.eventId.localeCompare(b.eventId))
}

describe('a condition the peer of an MCP endpoint filters on, on the release tree', () => {
  it(
    'subscribes to the peer with the arguments of the condition, and the inbox keeps only what meets it',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const peer = await modernPeer(
        [{ name: 'echo', description: 'Says it back.', answer: 'echo' }],
        {
          events: [
            {
              name: 'incident.created',
              description: 'an incident was opened',
              delivery: ['poll', 'push'],
              inputSchema: { type: 'object', properties: { service: { type: 'string' } } },
              payloadSchema: { type: 'object' },
            },
          ],
        },
      )
      peers.push(peer)
      const exits = await onReleaseTreeRuns({ script: toolCallsThenText(() => []) }, [
        async tree => {
          await ran(tree, [
            'asset',
            'create',
            'mcp:live',
            '--data',
            '{"name":"live","transport":"streamable-http","auth":"none"}',
          ])
          await ran(tree, [
            'setting',
            'set',
            'mcp:live',
            'target',
            '--value',
            JSON.stringify(peer.target),
          ])
          await ran(tree, ['mcp', 'refresh', 'live'])
          const source = await pollUntil(
            'the endpoint to be a source',
            () => sourceOfLive(tree),
            found => found !== undefined,
          )
          const name = source!.name

          const subscriptions = tree.scope.get(notificationSubscriptionsKey)
          // The type reaches a person weak by default: only billing means the rest of the type is not received.
          const off = await subscriptions?.set(owner(tree), {
            recipient: PERSON,
            source: name,
            type: 'incident.created',
            scope: { kind: 'all' },
            level: 'off',
            note: null,
            term: { kind: 'standing' },
          } as never)
          expect(off?.kind).toBe('done')
          const set = await subscriptions?.set(owner(tree), {
            recipient: PERSON,
            source: name,
            type: 'incident.created',
            scope: { kind: 'all' },
            filter: { service: { equals: 'billing' } },
            level: 'weak',
            note: null,
            term: { kind: 'standing' },
          } as never)
          expect(set?.kind).toBe('done')
          await pollUntil(
            'the stream to be open',
            async () => peer.log.open(),
            open => open === 1,
          )
          const tail = (args: string) =>
            ran(tree, ['mcp', 'tail', 'live', 'incident.created', '--args', args]).catch(
              () => 'none',
            )
          expect(await tail('{"service":"billing"}')).toMatch(/receiving/u)
          expect(await tail('{}')).not.toMatch(/receiving|waiting|terminated/u)

          const billing = peer.log.emit('incident.created', { service: 'billing', id: 1 })
          peer.log.emit('incident.created', { service: 'search', id: 2 })
          const again = peer.log.emit('incident.created', { service: 'billing', id: 3 })
          const seen = await pollUntil(
            'the two events about billing in the inbox',
            () => inbox(tree, name),
            all => Array.isArray(all) && all.length >= 2,
          )
          expect(seen).toEqual([
            { eventId: billing, body: '{"service":"billing","id":1}' },
            { eventId: again, body: '{"service":"billing","id":3}' },
          ])
        },
      ])
      expect(exits).toEqual([0])
    },
  )
})
