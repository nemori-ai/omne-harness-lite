// @module-tag slow
// One row of each group swapped on the release tree while it serves (C504): the swap of each decides its group.
import { request } from 'node:http'
import { describe, expect, it } from 'vitest'
import { askControl } from '../src/control-port.ts'
import { savedLoginProof, savedTenant } from './r9/support.ts'
import { uploadPlugin } from './support/plugin-packages.ts'
import { tenantOf } from './support/protocol-clients.ts'
import { onReleaseTree, toolCallsThenText, type ReleaseTree } from './support/release-tree.ts'
import { publisher, versionDirectory } from './support/version-directory.ts'

const SHIPPED = (row: string) => `export const row = kit => kit.shipped('${row}')\n`

const MANIFEST = JSON.stringify({
  schema: 1,
  name: 'tidy',
  summary: 'A protocol of its own.',
  server: {
    members: [{ point: 'access.protocols', key: 'tidy/v1', module: 'protocol.js', export: 'make' }],
  },
})
const PROTOCOL = `export const make = () => ({
  contract: { name: 'tidy', major: 1, operations: { ping: { effect: 'read', limit: 'small', body: { kind: 'object', fields: {} }, result: { kind: 'text' } } } },
  handlers: { ping: async () => ({ outcome: 'succeeded', body: 'pong' }) },
})
`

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

async function until(what: string, ready: () => Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 60_000
  while (!(await ready())) {
    if (Date.now() > deadline) throw new Error(`still waiting for ${what}`)
    await new Promise(resolve => setTimeout(resolve, 200))
  }
}

describe('发行树：每组真换一行（C504）', () => {
  it('订阅、带句柄、受信键与 plugin-server 各换一次：照重跑换上，服务不停，实际重跑的等于预演', async () => {
    const key = publisher()
    const versions = Object.fromEntries(
      ['notification', 'schedule', 'settings', 'plugin-server'].map(row => [
        row,
        versionDirectory(SHIPPED(row), key),
      ]),
    )
    await onReleaseTree(
      { script: toolCallsThenText(() => []), publisherKeys: [key.publicKey] },
      async tree => {
        await tree.startSession('hello')
        const swap = async (row: string, reruns: readonly string[]) => {
          const answer = await askControl(tree.env.stateRoot, {
            op: 'swap',
            row,
            directory: versions[row] ?? '',
          })
          console.log(`swap ${row}: ${JSON.stringify(answer)}`)
          expect(answer[0], row).toMatchObject({ kind: 'impact', way: 'rerun', reruns })
          expect(answer.at(-1), row).toMatchObject({ outcome: 'swapped', row })
        }
        const ok = async (args: readonly string[]) => {
          const run = await tree.cli([...args])
          expect(run.status, `${args.join(' ')}: ${run.stderr}`).toBe(0)
          return run.stdout
        }

        // A subscription: what was sent before is still there, and a send after goes through.
        await ok(['notification', 'send', '--title', 'before the swap'])
        await swap('notification', ['notification'])
        expect(await ok(['notification', 'list'])).toContain('before the swap')
        await ok(['notification', 'send', '--title', 'after the swap'])

        // Handles: the scheduler and the row that runs its sessions both run again and serve.
        await ok(['schedule', 'list'])
        await swap('schedule', ['schedule', 'schedule-session'])
        await ok(['schedule', 'list'])

        // A trusted key: the rows that read it get the new generation through the same scope.
        await ok(['setting', 'list'])
        await swap('settings', ['settings'])
        await ok(['setting', 'list'])

        // plugin-server: the tenant's plugin is loaded again from what is stored, and answers.
        const tenant = tenantOf(savedTenant(tree.home))
        const made = await uploadPlugin(tree.clients.assets, tenant, 'tidy', {
          'plugin.json': MANIFEST,
          'protocol.js': PROTOCOL,
        })
        expect(made.outcome).toBe('succeeded')
        await until('the plugin to answer', async () => (await ping(tree)) === 200)
        await swap('plugin-server', ['plugin-server'])
        await until('the plugin to answer again', async () => (await ping(tree)) === 200)

        const standings = tree.records
          .filter(r => r.kind === 'row-supervision')
          .map(r => `${String(r['row'])}:${String(r['standing'])}`)
        expect(standings).toEqual([
          'schedule-session:waiting',
          'schedule-session:starting',
          'schedule-session:serving',
        ])
        await new Promise(resolve => setTimeout(resolve, 300))
        const stray = ['swap-mismatch', 'supervision-exit']
        expect(tree.records.filter(r => stray.includes(r.kind))).toEqual([])
      },
    )
  }, 300_000)
})
