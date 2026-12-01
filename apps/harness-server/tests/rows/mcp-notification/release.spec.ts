// @module-tag slow
// An MCP endpoint that offers events, as a source of notification on the release tree.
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

/** The source the endpoint `live` is in the owner's catalog, or undefined while it is not there. */
async function sourceOfLive(tree: ReleaseTree) {
  const listed = await tree.scope.get(notificationCatalogKey)?.sources(owner(tree))
  return listed?.kind === 'done' ? listed.value.find(each => each.label === 'live') : undefined
}

/** What the owner's inbox holds from the source, oldest first, each read in full. */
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
    const view = read?.kind === 'done' ? read.value : null
    seen.push({
      eventId: entry.identity.eventId,
      type: entry.type,
      title: entry.title,
      level: entry.level,
      body: view?.body ?? null,
      locator: view?.locator ?? null,
    })
  }
  return seen.sort((a, b) => a.eventId.localeCompare(b.eventId))
}

async function standing(tree: ReleaseTree, source: string) {
  const read = await tree.scope.get(notificationInboxKey)?.standing(owner(tree), PERSON)
  if (read?.kind !== 'done') return read?.kind ?? 'absent'
  return read.value
    .filter(each => each.source === source)
    .map(({ type, subject, title, level }) => ({ type, subject, title, level }))
}

const subscription = (source: string, level: 'weak' | 'off') =>
  ({
    recipient: PERSON,
    source,
    type: 'incident.created',
    scope: { kind: 'all' },
    level,
    note: null,
    term: { kind: 'standing' },
  }) as never

const incident = (eventId: string, id: number) => ({
  eventId,
  type: 'incident.created',
  title: 'live：incident.created',
  level: 'weak',
  body: `{"id":${String(id)}}`,
  locator: { kind: 'extension', ref: 'mcp:live' },
})

describe('an MCP endpoint that offers events, as a source of notification on the release tree', () => {
  it(
    'asks the peer only while the owner subscribes, takes each event once across a restart, says when the peer ended it, and stops with the last subscription',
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
              inputSchema: { type: 'object', properties: {} },
              payloadSchema: { type: 'object' },
            },
            {
              name: 'deploy.done',
              description: 'a deploy finished',
              delivery: ['webhook'],
              inputSchema: { type: 'object', properties: {} },
              payloadSchema: { type: 'object' },
            },
          ],
        },
      )
      peers.push(peer)
      let name = ''
      const exits = await onReleaseTreeRuns(
        {
          script: toolCallsThenText(() => []),
          beforeRun: async run => {
            if (run === 1) for (const id of [2, 3]) peer.log.emit('incident.created', { id })
          },
        },
        [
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
            name = source!.name
            expect(name).toMatch(/^mcp\.live-[0-9a-f]{8}$/u)
            expect(
              source!.types.map(({ name: type, kind, external, defaults }) => ({
                type,
                kind,
                external,
                defaults,
              })),
            ).toEqual([
              {
                type: 'incident.created',
                kind: 'event',
                external: true,
                defaults: { person: 'weak', agent: 'off' },
              },
              {
                type: 'omne.source-down',
                kind: 'standing',
                external: false,
                defaults: { person: 'strong', agent: 'off' },
              },
              {
                type: 'omne.gap',
                kind: 'standing',
                external: false,
                defaults: { person: 'weak', agent: 'off' },
              },
            ])
            expect(peer.log.open()).toBe(0)
            expect(peer.asked.get('events/stream') ?? 0).toBe(0)
            expect(peer.asked.get('events/poll') ?? 0).toBe(0)

            const subscriptions = tree.scope.get(notificationSubscriptionsKey)
            expect((await subscriptions?.set(owner(tree), subscription(name, 'weak')))?.kind).toBe(
              'done',
            )
            await pollUntil(
              'the stream to be open',
              async () => peer.log.open(),
              open => open === 1,
            )
            expect(await standing(tree, name)).toEqual([])
            const first = peer.log.emit('incident.created', { id: 1 })
            const seen = await pollUntil(
              'the first event in the inbox',
              () => inbox(tree, name),
              all => Array.isArray(all) && all.length >= 1,
            )
            expect(seen).toEqual([incident(first, 1)])
          },
          async tree => {
            const seen = await pollUntil(
              'the events that came while it was down',
              () => inbox(tree, name),
              all => Array.isArray(all) && all.length >= 3,
            )
            expect(seen).toEqual([incident('ev-1', 1), incident('ev-2', 2), incident('ev-3', 3)])
            await pollUntil(
              'the stream to be open again',
              async () => peer.log.open(),
              open => open === 1,
            )

            peer.log.terminate(-32024)
            const down = await pollUntil(
              'the ended subscription to stand as an item',
              () => standing(tree, name),
              items => Array.isArray(items) && items.length >= 1,
            )
            expect(down).toEqual([
              {
                type: 'omne.source-down',
                subject: 'incident.created',
                title: 'live 的「incident.created」断了：对端终止了订阅（refused）',
                level: 'strong',
              },
            ])

            const subscriptions = tree.scope.get(notificationSubscriptionsKey)
            expect((await subscriptions?.set(owner(tree), subscription(name, 'off')))?.kind).toBe(
              'done',
            )
            await pollUntil(
              'the item to go with the last subscription',
              () => standing(tree, name),
              items => Array.isArray(items) && items.length === 0,
            )
            const listed = await ran(tree, ['mcp', 'tail', 'live', 'incident.created']).catch(
              () => 'gone',
            )
            expect(listed).not.toMatch(/receiving|terminated/u)
            expect(peer.log.open()).toBe(0)
            expect(await inbox(tree, name)).toEqual([
              incident('ev-1', 1),
              incident('ev-2', 2),
              incident('ev-3', 3),
            ])
          },
        ],
      )
      expect(exits).toEqual([0, 0])
    },
  )
})
