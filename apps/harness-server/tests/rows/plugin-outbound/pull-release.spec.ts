// @module-tag slow
// C602: a plugin's source pulls through the port outbound: only to the host it declares, with a secret the host puts in.
import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tenantCodec } from '@omne-harness/legal-identity'
import { tenantIdSchema } from '@omne-harness/notification-contract'
import {
  notificationInboxKey,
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
  onReleaseTreeRuns,
  pollUntil,
  toolCallsThenText,
  type ReleaseTree,
} from '../../support/release-tree.ts'

const SECRET = 'tk-5f0c2a91e7'
const PERSON = { kind: 'person' } as const

/** The service the plugin is allowed to ask: events after a position, for the right token only; it echoes what it got. */
type Asked = Readonly<{ path: string; authorization: string | undefined }>
const asked: Asked[] = []
const elsewhere: string[] = []
const ticks: { n: number; at: string }[] = []
let service: Server
let other: Server
let host = ''
let otherHost = ''
const listen = async (server: Server) => {
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  return `127.0.0.1:${String((server.address() as AddressInfo).port)}`
}
beforeAll(async () => {
  service = createServer((request: IncomingMessage, response) => {
    const url = new URL(request.url ?? '/', 'http://x')
    asked.push({
      path: `${url.pathname}${url.search}`,
      authorization: request.headers.authorization,
    })
    if (request.headers.authorization !== `Bearer ${SECRET}`) {
      response.writeHead(401).end()
      return
    }
    const after = Number(url.searchParams.get('after') ?? '0')
    const events = ticks.filter(tick => tick.n > after)
    response.writeHead(200, {
      'content-type': 'application/json',
      'x-echo': String(request.headers.authorization),
    })
    response.end(JSON.stringify({ events, last: ticks.at(-1)?.n ?? after }))
  })
  other = createServer((request, response) => {
    elsewhere.push(request.url ?? '/')
    response.writeHead(200).end('{}')
  })
  host = await listen(service)
  otherHost = await listen(other)
})
afterAll(async () => {
  await new Promise<void>(resolve => service.close(() => resolve()))
  await new Promise<void>(resolve => other.close(() => resolve()))
})

const TICK = {
  name: 'tick',
  label: 'A tick',
  description: 'The ticker ticked.',
  kind: { kind: 'event' },
  subject: { presence: 'none', hint: '' },
  subscribable: ['person', 'agent'],
  nameable: [],
  defaults: { person: 'off', agent: 'off' },
  external: true,
}

const manifest = () =>
  JSON.stringify({
    schema: 1,
    name: 'ticker',
    summary: 'Tells of ticks.',
    server: {
      needs: ['outbound'],
      outbound: {
        hosts: [host],
        credentials: [
          { name: 'token', title: 'Ticker token', header: 'authorization', format: 'Bearer {}' },
        ],
      },
      members: [
        {
          point: 'notification.sources',
          key: 'ticker.feed',
          module: 'source.js',
          export: 'source',
        },
      ],
    },
  })

const SOURCE = (tick: unknown) => `export function source() {
  return {
    name: 'ticker.feed',
    label: 'Ticker',
    types: [${JSON.stringify(tick)}],
    pullEveryMs: 1000,
    async pull({ cursor, ports }) {
      const astray = await ports.outbound.request({ method: 'GET', host: '${otherHost}', path: '/x' })
      const got = await ports.outbound.request({
        method: 'GET', host: '${host}', path: '/events?after=' + (cursor ?? '0'), credential: 'token',
        headers: { authorization: 'Bearer mine' },
      })
      if (got.outcome !== 'done') throw new Error('outbound ' + got.outcome)
      if (got.value.status !== 200) throw new Error('status ' + got.value.status)
      const read = JSON.parse(got.value.body)
      const seen = JSON.stringify({ astray: astray.outcome + ':' + (astray.reason ?? ''), headers: got.value.headers })
      return {
        events: read.events.map(each => ({
          id: 'tick-' + each.n, type: 'tick', subject: null, at: each.at,
          title: 'tick ' + each.n, body: seen, locator: null,
        })),
        cursor: String(read.last),
      }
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

async function ticked(tree: ReleaseTree) {
  const asOwner = owner(tree)
  const inbox = tree.scope.get(notificationInboxKey)
  const page = await inbox?.list(asOwner, {
    recipient: PERSON,
    filter: 'all',
    after: null,
    limit: 50,
  })
  if (page?.kind !== 'done') return []
  const seen = []
  for (const entry of page.value.entries.filter(each => each.source === 'ticker.feed')) {
    const read = await inbox?.read(asOwner, { recipient: PERSON, identity: entry.identity })
    seen.push({
      id: entry.identity.eventId,
      title: entry.title,
      body: read?.kind === 'done' ? read.value.body : null,
    })
  }
  return seen.sort((a, b) => a.id.localeCompare(b.id))
}

const subscribe = (tree: ReleaseTree, level: 'weak' | 'off') =>
  tree.scope.get(notificationSubscriptionsKey)?.set(owner(tree), {
    recipient: PERSON,
    source: 'ticker.feed',
    type: 'tick',
    scope: { kind: 'all' },
    level,
    note: null,
    term: { kind: 'standing' },
  } as never)

const tick = (n: number) => ticks.push({ n, at: new Date().toISOString() })
const settle = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

it(
  'C602 a plugin source pulls only while subscribed, only from its declared host, with a token the host puts in and the code never sees; the cursor outlives a restart',
  { tags: ['slow'], timeout: 600_000 },
  async () => {
    const exits = await onReleaseTreeRuns({ script: toolCallsThenText(() => []) }, [
      async tree => {
        const tenant = tenantOf(savedTenant(tree.home))
        const made = await uploadPlugin(tree.clients.assets, tenant, 'ticker', {
          'plugin.json': manifest(),
          'source.js': SOURCE(TICK),
        })
        expect(made.outcome, JSON.stringify(made)).toBe('succeeded')
        const states = () =>
          (tree.scope.get(pluginServerKey) as PluginServerService).states(savedTenant(tree.home))
        await pollUntil(
          'ticker to load',
          () => states()?.get('ticker'),
          state => state?.kind === 'loaded',
        )
        const set = await tree.cli(['setting', 'set', 'plugin:ticker', 'token'], SECRET)
        expect(set.status, `${set.stdout}${set.stderr}`).toBe(0)
        const listed = await tree.cli(['setting', 'list', 'plugin:ticker'])
        expect(listed.stdout).not.toContain(SECRET)
        tick(1)
        await settle(12_000)
        expect(asked).toEqual([])
        expect((await subscribe(tree, 'weak'))?.kind).toBe('done')
        const first = await pollUntil(
          'the first tick in the inbox',
          () => ticked(tree),
          all => all.length >= 1,
        )
        expect(first.map(each => [each.id, each.title])).toEqual([['tick-1', 'tick 1']])
        const seen = JSON.parse(first[0]!.body!) as {
          astray: string
          headers: Record<string, string>
        }
        expect(seen.astray).toBe(`refused:host-not-declared: ${otherHost}`)
        expect(JSON.stringify(seen.headers)).not.toContain(SECRET)
        expect(elsewhere).toEqual([])
        expect(asked.every(each => each.authorization === `Bearer ${SECRET}`)).toBe(true)
        expect(asked[0]?.path).toBe('/events?after=0')
        tick(2)
        await pollUntil(
          'the second tick',
          () => ticked(tree),
          all => all.length >= 2,
        )
      },
      async tree => {
        tick(3)
        const all = await pollUntil(
          'the tick that came while it was down',
          () => ticked(tree),
          each => each.length >= 3,
        )
        expect(all.map(each => each.id)).toEqual(['tick-1', 'tick-2', 'tick-3'])
        expect(asked.some(each => each.path === '/events?after=2')).toBe(true)
        expect(asked.some((each, at) => at > 2 && each.path === '/events?after=0')).toBe(false)
        expect((await subscribe(tree, 'off'))?.kind).toBe('done')
        await settle(3_000)
        const before = asked.length
        await settle(25_000)
        expect(asked.length).toBe(before)
        expect(elsewhere).toEqual([])
      },
    ])
    expect(exits).toEqual([0, 0])
  },
)
