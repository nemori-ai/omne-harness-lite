// @module-tag slow
// Starts the release tree with a plugin in stock that reads directories of recipes: one press installs and declares.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pluginProtocol } from '@omne-harness/plugin-protocol'
import type { WorkspaceProtocol } from '@omne-harness/workspace-protocol'
import { createClient, type ClientOf } from '@omne-harness/sdk/core'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { savedTenant } from '../../r9/support.ts'
import {
  originOf,
  protocolTransport,
  savedClients,
  savedCredentials,
  tenantOf,
} from '../../support/protocol-clients.ts'
import { onReleaseTree, toolCallsThenText, type ReleaseTree } from '../../support/release-tree.ts'
import { watchedFiles } from '../../support/watched-files.ts'

const NAME = 'recipe-box'
const SHARED = '.omne/workspace.json'
const BEFORE = '{\n  // how a copy is checked\n  "copies": { "check": "true" }\n}\n'
const AFTER =
  '{\n  // how a copy is checked\n  "copies": { "check": "true" },\n  "conventions": {\n    "docs": "recipe-box"\n  }\n}\n'
const TAKEN_BACK = AFTER.replace('\n    "docs": "recipe-box"', '')
const plugin = {
  schema: 1,
  name: NAME,
  summary: '按菜谱看一个目录',
  server: {
    members: [
      {
        point: 'workspace.conventions',
        key: NAME,
        data: {
          title: '菜谱',
          says: 'One dish a file.',
          signs: ['.recipe-box'],
          offer: '按菜谱看',
        },
      },
    ],
  },
  client: {
    members: [{ point: 'workspace.convention-view', key: NAME, module: 'view.js', export: 'view' }],
  },
}

let base = ''
const root = () => join(base, 'shop')
const git = (...args: string[]) =>
  execFileSync('git', ['-C', root(), ...args], { encoding: 'utf8' })
beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'conventions-release-')))
  const stocked = join(base, 'stock', NAME)
  mkdirSync(stocked, { recursive: true })
  writeFileSync(join(stocked, 'plugin.json'), JSON.stringify(plugin))
  writeFileSync(join(stocked, 'view.js'), 'export const view = () => () => null\n')
  for (const directory of ['docs/.recipe-box', 'src', '.omne'])
    mkdirSync(join(root(), directory), { recursive: true })
  writeFileSync(join(root(), 'docs/.recipe-box/box.json'), '{}')
  writeFileSync(join(root(), 'docs/soup.md'), '# Soup\n')
  writeFileSync(join(root(), 'src/cart.ts'), 'x\n')
  writeFileSync(join(root(), SHARED), BEFORE)
  git('init', '-q')
  git('add', '-A')
  git('-c', 'user.name=t', '-c', 'user.email=t@example.org', 'commit', '-qm', 'first')
})
afterAll(() => rmSync(base, { recursive: true, force: true }))

type Client = ClientOf<WorkspaceProtocol>
type At = Readonly<{
  tenant: ReturnType<typeof tenantOf>
  workspace: string
  instance: string
}>

async function shopOn(tree: ReleaseTree) {
  const clients = savedClients(tree.port, tree.home)
  const ran = await tree.cli(['workspace', 'register', root()])
  expect(ran.status, ran.stderr).toBe(0)
  const { workspace, instance } = (JSON.parse(ran.stdout) as { body: Record<string, string> }).body
  const at: At = {
    tenant: tenantOf(savedTenant(tree.home)),
    workspace: String(workspace),
    instance: String(instance),
  }
  const plugin = createClient(
    pluginProtocol,
    protocolTransport(originOf(tree.port), savedCredentials(tree.home)),
  )
  return { ...clients, plugin, at }
}

async function reading(client: Client, at: At) {
  const read = await client['read-conventions']({ ...at, lookedAt: ['.', 'docs', 'src'] })
  if (read.outcome !== 'succeeded') throw new Error(read.outcome)
  return read.body
}

/** The plugin is loaded by each process a little after it is installed or removed. */
async function untilStanding(client: Client, at: At, kind: string) {
  for (let turn = 0; turn < 60; turn += 1) {
    const { declared } = await reading(client, at)
    const here = declared.kind === 'read' ? declared.directories[0] : undefined
    if (here?.standing.kind === kind) return here
    await new Promise(resolve => setTimeout(resolve, 250))
  }
  throw new Error(`docs never came to be ${kind}: ${JSON.stringify(await reading(client, at))}`)
}

let names = 0
const operation = () => ({ id: `c-${++names}`, atMs: Date.now() })
const script = toolCallsThenText(() => [])

it(
  'a directory that looks like it is offered to a new tenant, one press installs and declares, and it goes and comes back with the plugin',
  { tags: ['slow'], timeout: 420_000 },
  async () => {
    const options = {
      script,
      rowConfig: { 'plugin-host': { stockDirectory: join(base, 'stock') } },
    }
    const exitCode = await onReleaseTree(options, async tree => {
      const { workspace: client, plugin: plugins, assets, at } = await shopOn(tree)
      const watch = watchedFiles(client, at)
      const opened = await watch.after(0, 'the opening')

      const offered = await reading(client, at)
      expect(offered).toEqual({
        declared: { kind: 'read', directories: [], total: 0 },
        proposed: [
          {
            path: 'docs',
            convention: NAME,
            title: '菜谱',
            offer: '按菜谱看',
            from: { plugin: NAME, version: expect.stringMatching(/^sha256:/u) },
          },
        ],
      })
      expect(git('status', '--porcelain')).toBe('')

      const [proposal] = offered.proposed
      const press = {
        ...at,
        path: 'docs',
        operation: operation(),
        act: 'follow',
        convention: NAME,
        into: 'shared',
        install: proposal!.from,
      } as const
      const declared = await client['declare-convention'](press)
      expect(declared).toEqual({ outcome: 'succeeded', body: { changed: true, aside: [] } })
      expect(readFileSync(join(root(), SHARED), 'utf8')).toBe(AFTER)
      expect(git('status', '--porcelain').trim()).toBe(`M ${SHARED}`)
      await watch.after(opened, 'the declaration')
      expect(await untilStanding(client, at, 'in-effect')).toEqual({
        path: 'docs',
        convention: NAME,
        writtenIn: 'shared',
        standing: { kind: 'in-effect', isThere: true, title: '菜谱' },
      })
      expect((await reading(client, at)).proposed).toEqual([])
      expect(await client['declare-convention'](press)).toMatchObject({ outcome: 'succeeded' })
      expect(await client['query-declare-convention'](press)).toEqual({
        outcome: 'succeeded',
        body: { kind: 'declared', aside: [] },
      })
      const wanted = async () => {
        const listed = await plugins['list-wanted']({ tenant: at.tenant, side: 'client' })
        return listed.outcome === 'succeeded' ? listed.body.plugins.map(({ name }) => name) : []
      }
      expect(await wanted()).toContain(NAME)

      const asked = { tenant: at.tenant, category: 'plugin', after: null, limit: 20 }
      const listed = await assets['list-assets'](asked)
      if (listed.outcome !== 'succeeded') throw new Error(listed.outcome)
      const { holding } = listed.body.items.find(({ name }) => name === NAME)!
      const heard = watch.frames.length
      const removal = { tenant: at.tenant, operation: 'r-1', holding }
      expect((await assets['remove-asset'](removal)).outcome).toBe('succeeded')
      await watch.after(heard, 'the removal')
      const gone = await untilStanding(client, at, 'not-installed')
      expect(gone.standing).toMatchObject({
        isThere: true,
        stocked: { plugin: NAME, title: '菜谱', standing: 'absent' },
      })
      expect(readFileSync(join(root(), SHARED), 'utf8')).toBe(AFTER)

      const again = { ...press, operation: operation() }
      expect(await client['declare-convention'](again)).toEqual({
        outcome: 'succeeded',
        body: { changed: false, aside: [] },
      })
      await untilStanding(client, at, 'in-effect')
      expect(await wanted()).toContain(NAME)
      expect(readFileSync(join(root(), SHARED), 'utf8')).toBe(AFTER)

      const undo = async (
        how: Readonly<{ act: 'withdraw' | 'not-here'; into: 'shared' | 'local' }>,
      ) => client['declare-convention']({ ...press, ...how, install: null, operation: operation() })
      const changed = { outcome: 'succeeded', body: { changed: true, aside: [] } }
      expect(await undo({ act: 'not-here', into: 'local' })).toEqual(changed)
      expect(readFileSync(join(root(), SHARED), 'utf8')).toBe(AFTER)
      expect(await reading(client, at)).toMatchObject({
        declared: { directories: [] },
        proposed: [{ path: 'docs', from: null }],
      })
      expect(await undo({ act: 'withdraw', into: 'shared' })).toEqual(changed)
      expect(readFileSync(join(root(), SHARED), 'utf8')).toBe(TAKEN_BACK)
      expect(await wanted()).toContain(NAME)
    })
    expect(exitCode).toBe(0)
  },
)
