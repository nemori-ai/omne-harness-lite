// @module-tag slow
// C23, C24: a plugin's notification source and input source reach a person of its tenant alone; Web gives bytes uncut.
import { createHash } from 'node:crypto'
import { createServer, request, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { dirname, join } from 'node:path'
import {
  notificationSourcesKey,
  type NotificationSourcesService,
} from '@omne-harness/notification-cordis-contract/cordis'
import { inputSourceName } from '@omne-harness/session-contract'
import {
  sessionInputSourcesKey,
  type SessionInputSourcesService,
} from '@omne-harness/session-cordis-contract/cordis'
import { afterAll, beforeAll, expect, it } from 'vitest'
import {
  pluginServerKey,
  type PluginServerService,
} from '../../../src/rows/plugin-server/service.ts'
import { settledSession } from '../../governance/tenant-settings-support.ts'
import { runOmne, savedLoginProof, savedTenant } from '../../r9/support.ts'
import { uploadPlugin } from '../../support/plugin-packages.ts'
import { originOf, tenantOf } from '../../support/protocol-clients.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  toolCallsThenText,
  type ReleaseTree,
} from '../../support/release-tree.ts'

/** Six MB that differ from place to place: far past what the Web tool reads of a page. */
const ARCHIVE = Buffer.alloc(6 * 1024 * 1024 + 3)
for (let index = 0, state = 5; index < ARCHIVE.length; index += 1) {
  state = (Math.imul(state, 1_103_515_245) + 12_345) | 0
  ARCHIVE[index] = (state >>> 16) & 0xff
}
let files: Server
let archiveUrl = ''
beforeAll(async () => {
  files = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'application/zip' })
    response.end(ARCHIVE)
  })
  await new Promise<void>(resolve => files.listen(0, '127.0.0.1', resolve))
  archiveUrl = `http://127.0.0.1:${String((files.address() as AddressInfo).port)}/parcels.zip`
})
afterAll(() => new Promise<void>(resolve => files.close(() => resolve())))

const sourceOf = (name: string) => ({
  name,
  label: 'Parcels',
  accepts: { subject: 'member' },
  wake: 'as-requested',
})
const manifest = (name: string, input: Readonly<Record<string, unknown>>) =>
  JSON.stringify({
    schema: 1,
    name,
    summary: 'Tells of parcels.',
    server: {
      needs: ['web', 'notifications', 'sessions'],
      members: [
        {
          point: 'notification.sources',
          key: `${name}.parcels`,
          data: { name: `${name}.parcels`, label: 'Parcels', types: [ARRIVED] },
        },
        { point: 'session.input-sources', key: String(input['name']), data: input },
        { point: 'access.protocols', key: `${name}/v1`, module: 'protocol.js', export: 'make' },
      ],
    },
  })

const ARRIVED = {
  name: 'arrived',
  label: 'A parcel arrived',
  description: 'A parcel arrived for the person.',
  kind: { kind: 'event' },
  subject: { presence: 'optional', hint: 'the parcel' },
  subscribable: ['person'],
  nameable: [],
  defaults: { person: 'strong', agent: 'off' },
  external: false,
}

const PROTOCOL = `const text = { kind: 'text' }
const said = answer => ({ outcome: 'succeeded', body: JSON.stringify(answer) })
const op = (effect, fields) => ({
  effect, limit: 'small', result: text,
  body: { kind: 'object', fields: Object.fromEntries(fields.map(field => [field, { rule: text }])) },
})
export function make() {
  return {
    contract: {
      name: NAME, major: 1,
      operations: {
        fetch: op('read', ['url']),
        notify: op('commit', ['tenant', 'source', 'event']),
        send: op('commit', ['session', 'text', 'request']),
      },
    },
    handlers: {
      async fetch({ url }, { ports }) {
        const got = await ports.web['fetch-bytes']({ url })
        if (got.outcome !== 'done') return said(got)
        const binary = atob(got.value.data)
        const bytes = new Uint8Array(binary.length)
        for (let at = 0; at < binary.length; at += 1) bytes[at] = binary.charCodeAt(at)
        const { finalUrl, mediaType } = got.value
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
        const sha256 = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('')
        return said({ finalUrl, mediaType, said: got.value.bytes, decoded: bytes.length, sha256 })
      },
      async notify({ tenant, source, event }, { ports }) {
        return said(await ports.notifications.send({
          identity: { tenant, source, eventId: event },
          event: {
            type: 'arrived', subject: event, at: new Date().toISOString(),
            content: { title: 'parcel ' + event + ' arrived', body: '', locator: null },
            replaceKey: null, renotify: false, named: [], origin: null,
          },
        }))
      },
      async send({ session, text, request }, { ports }) {
        return said(await ports.sessions.send({ source: NAME + '.parcels', session, text, request }))
      },
    },
  }
}
`
const withName = (code: string, name: string) => `const NAME = '${name}'\n${code}`

type As = Readonly<{ proof?: string; tenant?: string }>
type Reply = Readonly<{ status: number; text: string }>

function post(tree: ReleaseTree, path: string, body: unknown, as: As): Promise<Reply> {
  const text = JSON.stringify(body)
  const headers: Record<string, string> = {
    host: `127.0.0.1:${tree.port}`,
    'content-type': 'application/json',
    'content-length': String(Buffer.byteLength(text)),
    'omne-message-id': `m-${Math.random()}`,
  }
  if (as.proof !== undefined) headers['authorization'] = `Bearer ${as.proof}`
  if (as.tenant !== undefined) headers['omne-acting-tenant'] = as.tenant
  return new Promise((resolve, reject) => {
    const req = request(
      { host: '127.0.0.1', port: tree.port, method: 'POST', path, headers },
      res => {
        let reply = ''
        res.setEncoding('utf8')
        res.on('data', (chunk: string) => (reply += chunk))
        res.on('end', () => resolve({ status: res.statusCode ?? 0, text: reply }))
      },
    )
    req.on('error', reject)
    req.end(text)
  })
}

/** What the plugin's own operation answered, as its handler said it. */
async function courier(tree: ReleaseTree, operation: string, body: unknown, as: As) {
  const reply = await post(tree, `/api/courier/v1/${operation}`, body, as)
  if (reply.status !== 200) throw new Error(`${operation}: ${reply.status} ${reply.text}`)
  return JSON.parse((JSON.parse(reply.text) as { body: string }).body) as unknown
}

async function another(tree: ReleaseTree, name: string): Promise<string> {
  const base = dirname(tree.home)
  const home = join(base, name)
  const server = originOf(tree.port)
  for (const command of ['register', 'login']) {
    const args = [command, '--login-identifier', name]
    const done = await runOmne({ args, home, server, cwd: base, credential: `${name}-pw-5c1e77a2` })
    expect(done.status, done.stderr).toBe(0)
  }
  return home
}

async function inbox(tree: ReleaseTree, as: Required<As>): Promise<readonly string[]> {
  const body = {
    tenant: as.tenant,
    recipient: { kind: 'person' },
    filter: 'all',
    after: null,
    limit: 50,
  }
  const read = await post(tree, '/api/notification/v2/list-inbox', body, as)
  const entries = (JSON.parse(read.text) as { body?: { entries?: unknown[] } }).body?.entries ?? []
  return entries.map(entry => JSON.stringify(entry)).filter(entry => entry.includes('parcels'))
}

it(
  "a plugin's notification source tells a person of its tenant, fetch-bytes reads six MB whole, its input source takes a person's input once; another tenant has none of it, and a plugin whose source is not under its name does not load",
  { tags: ['slow'], timeout: 420_000 },
  async () => {
    const exitCode = await onReleaseTree(
      { script: toolCallsThenText(() => []), extraHistoryKinds: ['intake.routed'] },
      async tree => {
        const session = await settledSession(tree, 'hello')
        const alice = { proof: savedLoginProof(tree.home), tenant: savedTenant(tree.home) }
        const frankHome = await another(tree, 'frank')
        const frank = { proof: savedLoginProof(frankHome), tenant: savedTenant(frankHome) }
        const tenant = tenantOf(alice.tenant)
        const upload = (name: string, input: Readonly<Record<string, unknown>>) =>
          uploadPlugin(tree.clients.assets, tenant, name, {
            'plugin.json': manifest(name, input),
            'protocol.js': withName(PROTOCOL, name),
          })
        const made = await upload('courier', sourceOf('courier.parcels'))
        expect(made.outcome, JSON.stringify(made)).toBe('succeeded')
        const states = () =>
          (tree.scope.get(pluginServerKey) as PluginServerService).states(alice.tenant)
        await pollUntil(
          'courier to load for its tenant',
          () => states()?.get('courier'),
          state => state?.kind === 'loaded',
        )

        // C23: Web through the port gives the whole body; a send as its own source reaches the person.
        expect(await courier(tree, 'fetch', { url: archiveUrl }, alice)).toEqual({
          finalUrl: archiveUrl,
          mediaType: 'application/zip',
          said: ARCHIVE.length,
          decoded: ARCHIVE.length,
          sha256: createHash('sha256').update(ARCHIVE).digest('hex'),
        })
        const notify = (source: string, event: string) =>
          courier(tree, 'notify', { tenant: alice.tenant, source, event }, alice)
        expect(await notify('courier.parcels', 'p-1')).toEqual({
          outcome: 'done',
          value: { recalled: false },
        })
        expect(await notify('courier.parcels', 'p-1')).toEqual({
          outcome: 'done',
          value: { recalled: true },
        })
        expect(await notify('extensions.changes', 'p-2')).toEqual({
          outcome: 'refused',
          reason: 'not-permitted',
        })
        const told = await pollUntil(
          'the parcel to be in the inbox of the person',
          () => inbox(tree, alice),
          entries => entries.length > 0,
        )
        expect(told).toHaveLength(1)
        expect(told[0]).toContain('parcel p-1 arrived')

        // C24: the same request is the one input, accepted as a person's under the plugin's source.
        const words = { session, text: 'parcel p-1 is at the door', request: 'req-1' }
        const sent = await courier(tree, 'send', words, alice)
        expect(sent).toMatchObject({ outcome: 'done', value: { input: expect.any(String) } })
        expect(await courier(tree, 'send', words, alice)).toEqual(sent)
        const entries = await pollUntil(
          'the input to be in the session',
          () => historyOf(tree, session),
          read =>
            read.some(
              entry =>
                entry.kind === 'intake.routed' && JSON.stringify(entry).includes('courier.parcels'),
            ),
        )
        const routed = entries.filter(
          entry =>
            entry.kind === 'intake.routed' && JSON.stringify(entry).includes('courier.parcels'),
        )
        expect(routed.map(entry => entry.payload)).toMatchObject([
          {
            input: (sent as { value: { input: string } }).value.input,
            source: {
              name: 'courier.parcels',
              role: 'user',
              entry: 'login',
              countsTowardCapacity: true,
            },
            origin: { owner: 'plugin:courier', record: 'req-1' },
          },
        ])
        const messages = entries.filter(
          entry => entry.kind === 'message.user' && JSON.stringify(entry).includes('at the door'),
        )
        expect(messages).toHaveLength(1)

        // Another tenant: no source of either kind, no notification, no protocol.
        const frankTenant = tenantOf(frank.tenant)
        const inputs = tree.scope.get(sessionInputSourcesKey) as SessionInputSourcesService
        const parcels = inputSourceName('courier.parcels')
        expect(inputs.lookup(parcels, tenant).kind).toBe('registered')
        expect(inputs.lookup(parcels, frankTenant)).toEqual({ kind: 'absent' })
        const notes = tree.scope.get(notificationSourcesKey) as NotificationSourcesService
        expect(notes.lookup('courier.parcels' as never, alice.tenant as never).kind).toBe(
          'registered',
        )
        expect(notes.lookup('courier.parcels' as never, frank.tenant as never)).toEqual({
          kind: 'absent',
        })
        expect(await inbox(tree, frank)).toEqual([])
        const theirs = await post(tree, '/api/courier/v1/send', words, frank)
        expect([theirs.status, theirs.text]).toEqual([
          404,
          '{"kind":"not-executed","reason":"not-mounted"}',
        ])

        // A plugin whose input source is not under its name, or takes a system subject, loads nothing.
        const strays = [
          [
            'stray',
            sourceOf('courier.stray'),
            'the source courier.stray is not named under the plugin: it begins with stray.',
          ],
          [
            'loud',
            { ...sourceOf('loud.parcels'), accepts: { subject: 'system', component: 'goal' } },
            'a plugin has no system subject',
          ],
        ] as const
        for (const [name, input] of strays)
          expect((await upload(name, input)).outcome).toBe('succeeded')
        for (const [name, , reason] of strays) {
          const failed = await pollUntil(
            `${name} to fail to load`,
            () => states()?.get(name),
            state => state?.kind === 'failed',
          )
          expect(failed).toMatchObject({
            kind: 'failed',
            reason: expect.stringContaining(`member 2 (session.input-sources`),
          })
          expect(failed?.kind === 'failed' ? failed.reason : '').toContain(reason)
          const there = await post(tree, `/api/${name}/v1/send`, words, alice)
          expect(there.status).toBe(404)
          expect(notes.lookup(`${name}.parcels` as never, alice.tenant as never)).toEqual({
            kind: 'absent',
          })
        }
        expect(inputs.lookup(inputSourceName('courier.stray'), tenant)).toEqual({ kind: 'absent' })
      },
    )
    expect(exitCode).toBe(0)
  },
)
