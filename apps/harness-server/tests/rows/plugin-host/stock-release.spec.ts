// @module-tag slow
// Starts the release tree with one plugin in stock: an agent finds it by the ending of a file and installs it.
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pluginProtocol } from '@omne-harness/plugin-protocol'
import { createClient } from '@omne-harness/sdk/core'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { savedTenant } from '../../r9/support.ts'
import { uploadPlugin } from '../../support/plugin-packages.ts'
import { extensions, plannedModel, planner, type PlannedCall } from '../../support/planned-model.ts'
import {
  originOf,
  protocolTransport,
  savedCredentials,
  tenantOf,
} from '../../support/protocol-clients.ts'
import { onReleaseTree, type ReleaseTree } from '../../support/release-tree.ts'

const NAME = 'excalidraw-view'
const manifest = (summary = '看 Excalidraw 的图') =>
  JSON.stringify({
    schema: 1,
    name: NAME,
    summary,
    client: {
      members: [
        {
          point: 'file-view.views',
          key: '.excalidraw',
          id: 'excalidraw',
          title: 'Excalidraw 画布',
          module: 'view.js',
          export: 'view',
        },
      ],
    },
  })
const VIEW = 'export const view = () => ({ id: "excalidraw", render: () => null })\n'

let base = ''
beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'stock-release-')))
  mkdirSync(join(base, 'stock', NAME), { recursive: true })
  writeFileSync(join(base, 'stock', NAME, 'plugin.json'), manifest())
  writeFileSync(join(base, 'stock', NAME, 'view.js'), VIEW)
  mkdirSync(join(base, 'project'))
  writeFileSync(join(base, 'project', '结算流程.excalidraw'), '{}')
})
afterAll(() => rmSync(base, { recursive: true, force: true }))

const onTree = (body: (tree: ReleaseTree) => Promise<void>, directory = 'stock') =>
  onReleaseTree(
    {
      script: plannedModel,
      rowConfig: { 'plugin-host': { stockDirectory: join(base, directory) } },
    },
    body,
  )

async function person(tree: ReleaseTree) {
  const tenant = tenantOf(savedTenant(tree.home))
  const plugins = createClient(
    pluginProtocol,
    protocolTransport(originOf(tree.port), savedCredentials(tree.home)),
  )
  const wanted = async () => {
    const listed = await plugins['list-wanted']({ tenant, side: 'client' })
    if (listed.outcome !== 'succeeded') throw new Error(listed.outcome)
    return listed.body.plugins.map(({ name }) => name)
  }
  const stocked = async (key?: string) => {
    const listed = await plugins['list-stock']({ tenant, ...(key !== undefined && { key }) })
    if (listed.outcome !== 'succeeded') throw new Error(listed.outcome)
    return listed.body.plugins
  }
  return { tenant, plugins, wanted, stocked }
}

async function sessionIn(tree: ReleaseTree) {
  const ran = async (args: readonly string[]) => {
    const done = await tree.cli(args)
    expect(done.status, done.stderr).toBe(0)
    return (JSON.parse(done.stdout) as { body: Record<string, unknown> }).body
  }
  const { workspace, instance } = await ran(['workspace', 'register', join(base, 'project')])
  const { session } = await ran([
    'create-session',
    '--definition',
    'general-purpose',
    '--workspace',
    String(workspace),
    '--instance',
    String(instance),
  ])
  const inSession = planner(tree)
  return (...steps: readonly (readonly PlannedCall[])[]) => inSession(String(session), ...steps)
}

it(
  'an agent finds one by a file ending and installs it in two calls: nobody is asked, no file is written, and before that nobody loads it',
  { tags: ['slow'], timeout: 420_000 },
  async () => {
    const exitCode = await onTree(async tree => {
      const ask = await sessionIn(tree)
      const { wanted, stocked } = await person(tree)
      expect(await wanted()).not.toContain(NAME)
      const said = await ask(
        [extensions('list', { available: true, key: '.excalidraw' })],
        [extensions('install', { id: 'op-1', name: NAME })],
      )
      expect(said).toContain('This deployment carries 1 plugin for .excalidraw')
      expect(said).toContain('file-view.views .excalidraw   Excalidraw 画布')
      expect(said).toMatch(/"id":"op-1".*"name":"excalidraw-view".*"changed":true/u)
      expect(said).toContain('Before you tell the person it is done, ask OmneExtensions show')
      expect(await wanted()).toContain(NAME)
      expect((await stocked('.excalidraw'))[0]?.standing).toBe('held')
      expect(readdirSync(join(base, 'project'))).toEqual(['结算流程.excalidraw'])
      const none = await ask([extensions('list', { available: true, key: '.drawio' })])
      expect(none).toContain('Nothing this deployment carries is listed for exactly .drawio')
      expect(none).toContain('file-view.views .excalidraw   Excalidraw 画布')
    })
    expect(exitCode).toBe(0)
  },
)

it(
  'a person installs one through plugin/v1: once however often it is sent, again after removing it, and never over one they changed',
  { tags: ['slow'], timeout: 420_000 },
  async () => {
    const exitCode = await onTree(async tree => {
      await sessionIn(tree)
      const { tenant, plugins, wanted, stocked } = await person(tree)
      const [offered] = await stocked('.excalidraw')
      if (offered === undefined) throw new Error('nothing in stock')
      expect(offered).toMatchObject({ name: NAME, standing: 'absent' })
      const { version } = offered
      const install = (operation: string, over: object = {}) =>
        plugins['install-stock']({ tenant, operation, name: NAME, version, ...over })
      const done = { outcome: 'succeeded', body: { version, changed: true, now: 'enabled' } }
      expect(await install('p-1')).toEqual(done)
      expect(await install('p-1')).toMatchObject({ body: { changed: false } })
      expect(await install('p-2')).toMatchObject({ body: { changed: false, now: 'enabled' } })
      expect(await install('p-3', { version: 'sha256:older' })).toMatchObject({
        outcome: 'conflict',
        body: { reason: 'stock-other', stocked: version },
      })
      expect(await install('p-4', { name: 'nobody' })).toMatchObject({ outcome: 'not-found' })

      const { assets } = tree.clients
      const holding = async () => {
        const listed = await assets['list-assets']({
          tenant,
          category: 'plugin',
          after: null,
          limit: 20,
        })
        if (listed.outcome !== 'succeeded') throw new Error(listed.outcome)
        return listed.body.items.find(({ name }) => name === NAME)
      }
      const held = await holding()
      expect(held).toMatchObject({ version, enabled: true })
      const removed = await assets['remove-asset']({
        tenant,
        operation: 'p-remove',
        holding: held!.holding,
      })
      expect(removed.outcome).toBe('succeeded')
      expect(await wanted()).not.toContain(NAME)
      expect(await install('p-1')).toEqual({
        outcome: 'succeeded',
        body: { version, changed: false, now: 'removed' },
      })
      expect(await wanted()).not.toContain(NAME)
      expect(await install('p-5')).toEqual(done)
      expect(await wanted()).toContain(NAME)

      const changed = await uploadPlugin(assets, tenant, NAME, {
        'plugin.json': manifest('我改过的'),
        'view.js': VIEW,
      })
      if (changed.outcome !== 'succeeded') throw new Error(JSON.stringify(changed))
      expect((await stocked())[0]?.standing).toBe('other')
      expect(await install('p-6')).toEqual({
        outcome: 'conflict',
        body: { reason: 'held-other', held: changed.body.version, stocked: version },
      })
      expect((await holding())?.version).toBe(changed.body.version)
      expect(await install('p-5')).toMatchObject({ body: { changed: false, now: 'replaced' } })
      expect(await install('p-7', { replace: true })).toEqual(done)
      expect((await holding())?.version).toBe(version)
    })
    expect(exitCode).toBe(0)
  },
)

it(
  'a tenant that nothing was ever written for finds what is in stock, and the first thing it does is install it',
  { tags: ['slow'], timeout: 420_000 },
  async () => {
    const exitCode = await onTree(async tree => {
      const { tenant, plugins, wanted, stocked } = await person(tree)
      const [offered] = await stocked('.excalidraw')
      expect(offered).toMatchObject({ name: NAME, standing: 'absent' })
      const install = { tenant, operation: 'n-1', name: NAME, version: offered!.version }
      expect(await plugins['install-stock'](install)).toMatchObject({
        outcome: 'succeeded',
        body: { changed: true, now: 'enabled' },
      })
      expect(await wanted()).toContain(NAME)
    })
    expect(exitCode).toBe(0)
  },
)

it.skipIf(process.getuid?.() === 0 || process.platform === 'win32')(
  'a stock that cannot be read is told as that, to the agent and to the person, and never as none',
  { tags: ['slow'], timeout: 420_000 },
  async () => {
    const shut = join(base, 'shut')
    mkdirSync(shut)
    chmodSync(shut, 0o000)
    try {
      const exitCode = await onTree(async tree => {
        const ask = await sessionIn(tree)
        const said = await ask([extensions('list', { available: true, key: '.excalidraw' })])
        expect(said).toContain('what this deployment carries cannot be read now')
        expect(said).not.toContain('carries no plugin')
        const { tenant, plugins } = await person(tree)
        expect(await plugins['list-stock']({ tenant })).toEqual({ outcome: 'basis-unavailable' })
      }, 'shut')
      expect(exitCode).toBe(0)
    } finally {
      chmodSync(shut, 0o700)
    }
  },
)
