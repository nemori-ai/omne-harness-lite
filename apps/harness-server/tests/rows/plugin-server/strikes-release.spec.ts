// @module-tag slow
// Starts the release tree twice on one state: a tenant plugin whose calls fail ten times in a row is stopped, the
// tenant is told why, it stays stopped after a restart, and a new version of it is loaded (C302, PL-I36). A plugin that
// throws for what its storage does not give is not stopped.
import { request } from 'node:http'
import { runtimeContextTenantScopeKey } from '@omne-harness/runtime-context-cordis-contract/cordis'
import { describe, expect, it } from 'vitest'
import { tenantScopeIssuerOf } from '../../../src/entry/principals.ts'
import { savedLoginProof, savedTenant } from '../../r9/support.ts'
import { uploadPlugin } from '../../support/plugin-packages.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import {
  onReleaseTree,
  onReleaseTreeRuns,
  toolCallsThenText,
  type ReleaseTree,
} from '../../support/release-tree.ts'

const MANIFEST = JSON.stringify({
  schema: 1,
  name: 'tidy',
  summary: 'A protocol of its own.',
  server: {
    members: [{ point: 'access.protocols', key: 'tidy/v1', module: 'protocol.js', export: 'make' }],
  },
})
const READING = MANIFEST.replace('"server":{', '"server":{"needs":["storage"],')
const protocol = (ping: string) => `export const make = () => ({
  contract: { name: 'tidy', major: 1, operations: { ping: { effect: 'read', limit: 'small', body: { kind: 'object', fields: {} }, result: { kind: 'text' } } } },
  handlers: { ping: ${ping} },
})
`
const BROKEN = protocol("async () => { throw new Error('broken') }")
// Answers twice, and throws from then on; throws too for what its storage does not give.
const READS = `let answered = 0
${protocol(`async (input, { ports }) => {
    const kept = await ports.storage.get({ key: 'note' })
    if (kept.outcome !== 'done') throw new Error('the storage did not answer')
    if (answered === 2) throw new Error('broken')
    answered += 1
    return { outcome: 'succeeded', body: 'pong' }
  }`)}`
const WORKS = protocol("async () => ({ outcome: 'succeeded', body: 'pong' })")

type Reads = { read: (input: { handler: string }) => Promise<unknown> }

/** While the answer is set, the reads of what plugins keep are given it. */
async function pluginReads(tree: ReleaseTree) {
  const storage = await new Promise<Reads>(resolve => {
    tree.env
      .readTrusted('storage')
      .inject(['storage'], ctx => resolve(ctx.get('storage') as unknown as Reads))
  })
  const read = storage.read.bind(storage)
  const reads = { failing: false }
  Object.assign(storage, {
    read: (input: { handler: string }) =>
      reads.failing && input.handler === 'plugin.store.read'
        ? Promise.resolve({ kind: 'unavailable', reason: 'read_queue_full' })
        : read(input),
  })
  return reads
}

function ping(tree: ReleaseTree): Promise<number> {
  const text = '{}'
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: '127.0.0.1',
        port: tree.port,
        method: 'POST',
        path: '/api/tidy/v1/ping',
        headers: {
          host: `127.0.0.1:${tree.port}`,
          authorization: `Bearer ${savedLoginProof(tree.home)}`,
          'omne-acting-tenant': savedTenant(tree.home),
          'content-type': 'application/json',
          'content-length': String(Buffer.byteLength(text)),
          'omne-message-id': `m-${Math.random()}`,
        },
      },
      res => {
        res.resume()
        res.on('end', () => resolve(res.statusCode ?? 0))
      },
    )
    req.on('error', reject)
    req.end(text)
  })
}

/** The standing items of the extensions open now for the tenant, as Notification reads them. */
async function extensionItems(tree: ReleaseTree): Promise<readonly any[]> {
  const { tenant } = tree.registrar()
  const principal = tenantScopeIssuerOf(tree.env)(tenant)
  const scope = tree.scope.get(runtimeContextTenantScopeKey)
  if (principal === undefined || scope === undefined) return []
  const read: any = await scope.read(principal, tenant, {
    consumer: 'coordinator',
    blocks: [],
    needs: ['notification.standing-items'],
  })
  if ('failure' in read) return []
  return read.ok.entries
    .filter((entry: any) => entry.kind === 'value')
    .flatMap((entry: any) => entry.value)
    .filter((item: any) => item.source === 'extensions.changes')
}

async function until<T>(what: string, read: () => Promise<T>, done: (value: T) => boolean) {
  const deadline = Date.now() + 60_000
  for (;;) {
    const value = await read()
    if (done(value)) return value
    if (Date.now() > deadline) throw new Error(`${what}: still ${JSON.stringify(value)}`)
    await new Promise(resolve => setTimeout(resolve, 200))
  }
}

const stopped = (items: readonly any[]) =>
  items.some(item => item.subject === 'plugin:tidy' && item.title === '插件「tidy」被停掉了')

describe('a tenant plugin whose calls fail in a row (C302, PL-I36)', () => {
  it(
    'is stopped at the limit and its tenant told why; it stays stopped after a restart; a new version is loaded',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const exitCodes = await onReleaseTreeRuns({ script: toolCallsThenText(() => []) }, [
        async tree => {
          await tree.startSession('hello')
          const tenant = tenantOf(savedTenant(tree.home))
          const made = await uploadPlugin(tree.clients.assets, tenant, 'tidy', {
            'plugin.json': MANIFEST,
            'protocol.js': BROKEN,
          })
          expect(made.outcome).toBe('succeeded')
          await until(
            'the plugin to be loaded',
            () => ping(tree),
            status => status === 503,
          )
          let failed = 1
          for (;;) {
            const status = await ping(tree)
            if (status !== 503) {
              expect(status).toBe(404)
              break
            }
            failed += 1
            expect(failed).toBeLessThanOrEqual(10)
          }
          expect(failed).toBe(10)
          await until('the tenant to be told', () => extensionItems(tree), stopped)
        },
        async tree => {
          await until('the stop to be read back', () => extensionItems(tree), stopped)
          expect(await ping(tree)).toBe(404)
          const tenant = tenantOf(savedTenant(tree.home))
          const fixed = await uploadPlugin(
            tree.clients.assets,
            tenant,
            'tidy',
            { 'plugin.json': MANIFEST, 'protocol.js': WORKS },
            'up-tidy-2',
          )
          expect(fixed.outcome).toBe('succeeded')
          await until(
            'the new version to answer',
            () => ping(tree),
            status => status === 200,
          )
          expect(stopped(await extensionItems(tree))).toBe(false)
        },
      ])
      expect(exitCodes).toEqual([0, 0])
    },
  )

  it(
    'is not stopped however often its storage does not answer, and is once it fails by itself',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const exitCode = await onReleaseTree({ script: toolCallsThenText(() => []) }, async tree => {
        await tree.startSession('hello')
        const reads = await pluginReads(tree)
        const made = await uploadPlugin(
          tree.clients.assets,
          tenantOf(savedTenant(tree.home)),
          'tidy',
          { 'plugin.json': READING, 'protocol.js': READS },
        )
        expect(made.outcome).toBe('succeeded')
        await until(
          'the plugin to answer',
          () => ping(tree),
          status => status === 200,
        )
        reads.failing = true
        for (let call = 0; call < 12; call += 1) expect(await ping(tree), `call ${call}`).toBe(503)
        reads.failing = false
        expect(await ping(tree)).toBe(200)
        for (let call = 0; call < 10; call += 1) expect(await ping(tree), `call ${call}`).toBe(503)
        expect(await ping(tree)).toBe(404)
        await until('the tenant to be told', () => extensionItems(tree), stopped)
      })
      expect(exitCode).toBe(0)
    },
  )
})
