// @module-tag slow
// C605: a channel a plugin brings is added as a destination; a strong notification goes out through the port outbound, title and locator only.
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tenantCodec } from '@omne-harness/legal-identity'
import { tenantIdSchema } from '@omne-harness/notification-contract'
import {
  notificationDestinationsKey,
  notificationInboxKey,
  notificationSendingKey,
  notificationSubscriptionsKey,
} from '@omne-harness/notification-cordis-contract/cordis'
import { afterAll, beforeAll, expect, it } from 'vitest'
import {
  pluginServerKey,
  type PluginServerService,
} from '../../../src/rows/plugin-server/service.ts'
import { savedTenant } from '../../r9/support.ts'
import { uploadPlugin } from '../../support/plugin-packages.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import {
  onReleaseTree,
  pollUntil,
  toolCallsThenText,
  type ReleaseTree,
} from '../../support/release-tree.ts'

const PERSON = { kind: 'person' } as const

/** The service the channel pushes to: it keeps each request it got. */
type Pushed = Readonly<{ method: string; path: string; body: unknown }>
const pushed: Pushed[] = []
let service: Server
let host = ''
beforeAll(async () => {
  service = createServer((request, response) => {
    let text = ''
    request.setEncoding('utf8')
    request.on('data', (chunk: string) => (text += chunk))
    request.on('end', () => {
      pushed.push({
        method: request.method ?? '',
        path: request.url ?? '',
        body: JSON.parse(text) as unknown,
      })
      response.writeHead(200).end('{}')
    })
  })
  await new Promise<void>(resolve => service.listen(0, '127.0.0.1', resolve))
  host = `127.0.0.1:${String((service.address() as AddressInfo).port)}`
})
afterAll(async () => {
  await new Promise<void>(resolve => service.close(() => resolve()))
})

const manifest = () =>
  JSON.stringify({
    schema: 1,
    name: 'pusher',
    summary: 'Pushes notifications to a test service.',
    server: {
      needs: ['outbound'],
      outbound: { hosts: [host] },
      members: [
        {
          point: 'notification.channels',
          key: 'test-push',
          module: 'channel.js',
          export: 'channel',
        },
      ],
    },
  })

const CHANNEL = () => `export function channel() {
  return {
    name: 'test-push',
    label: 'Test push',
    address: { hint: 'any name', accepts: address => address.length > 0 },
    leavesSystem: true,
    defaultMinIntervalMs: 0,
    async deliver({ unit, ports }) {
      const entries = unit.body.kind === 'single' ? [unit.body.entry] : unit.body.listed ?? []
      const body = JSON.stringify(entries.map(each => ({ title: each.title, locator: each.locator, body: each.body })))
      const sent = await ports.outbound.request({ method: 'POST', host: '${host}', path: '/push', body })
      if (sent.outcome === 'done' && sent.value.status === 200) return { kind: 'delivered' }
      return { kind: 'failed', reason: 'push ' + sent.outcome, retryable: true }
    },
  }
}
`

function owner(tree: ReleaseTree) {
  const tenant = tenantCodec.encode(tree.registrar().tenant)
  if (!tenant.ok) throw new Error('fixture: the tenant')
  return {
    tenant: tenantIdSchema.parse(tenant.value),
    subject: null,
    actor: { kind: 'owner' },
  } as const
}

const send = (tree: ReleaseTree, eventId: string, named: readonly (typeof PERSON)[]) => {
  const asOwner = owner(tree)
  return tree.scope.get(notificationSendingKey)?.send(asOwner, {
    identity: { tenant: asOwner.tenant, source: 'owner.posts', eventId },
    event: {
      type: 'post',
      subject: null,
      at: new Date().toISOString(),
      content: {
        title: `title of ${eventId}`,
        body: `the body of ${eventId}, which stays in the system`,
        locator: { kind: 'note', ref: `note-${eventId}` },
      },
      replaceKey: null,
      renotify: false,
      named,
      origin: null,
    },
  })
}

const levels = async (tree: ReleaseTree) => {
  const page = await tree.scope.get(notificationInboxKey)?.list(owner(tree), {
    recipient: PERSON,
    filter: 'all',
    after: null,
    limit: 50,
  })
  if (page?.kind !== 'done') return []
  return page.value.entries
    .filter(each => each.source === 'owner.posts')
    .map(each => [each.identity.eventId, each.level])
    .sort()
}

const settle = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

it(
  'C605 a destination on a plugin channel gets the strong notification through the port outbound, title and locator without the body, and not the weak one',
  { tags: ['slow'], timeout: 600_000 },
  async () => {
    const exit = await onReleaseTree({ script: toolCallsThenText(() => []) }, async tree => {
      const tenant = tenantOf(savedTenant(tree.home))
      const made = await uploadPlugin(tree.clients.assets, tenant, 'pusher', {
        'plugin.json': manifest(),
        'channel.js': CHANNEL(),
      })
      expect(made.outcome, JSON.stringify(made)).toBe('succeeded')
      const states = () =>
        (tree.scope.get(pluginServerKey) as PluginServerService).states(savedTenant(tree.home))
      await pollUntil(
        'pusher to load',
        () => states()?.get('pusher'),
        state => state?.kind === 'loaded',
      )
      const asOwner = owner(tree)
      const added = await tree.scope.get(notificationDestinationsKey)?.add(asOwner, {
        recipient: PERSON,
        channel: 'test-push',
        address: 'my phone',
        minLevel: 'strong',
      })
      expect(added?.kind, JSON.stringify(added)).toBe('done')

      expect((await send(tree, 'loud', [PERSON]))?.kind).toBe('done')
      await pollUntil(
        'the push of the strong one',
        () => pushed.length,
        n => n >= 1,
      )
      expect(pushed).toEqual([
        {
          method: 'POST',
          path: '/push',
          body: [{ title: 'title of loud', locator: { kind: 'note', ref: 'note-loud' }, body: '' }],
        },
      ])

      const subscribed = await tree.scope.get(notificationSubscriptionsKey)?.set(asOwner, {
        recipient: PERSON,
        source: 'owner.posts',
        type: 'post',
        scope: { kind: 'all' },
        level: 'weak',
        note: null,
        term: { kind: 'standing' },
      } as never)
      expect(subscribed?.kind).toBe('done')
      expect((await send(tree, 'quiet', []))?.kind).toBe('done')
      expect(
        await pollUntil(
          'both in the inbox',
          () => levels(tree),
          all => all.length >= 2,
        ),
      ).toEqual([
        ['loud', 'strong'],
        ['quiet', 'weak'],
      ])
      await settle(5_000)
      expect(pushed).toHaveLength(1)
    })
    expect(exit).toBe(0)
  },
)
