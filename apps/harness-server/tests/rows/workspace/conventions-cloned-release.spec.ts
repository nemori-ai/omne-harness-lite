// @module-tag slow
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { savedTenant } from '../../r9/support.ts'
import { command, plannedFollowing, planner } from '../../support/planned-model.ts'
import { uploadPlugin } from '../../support/plugin-packages.ts'
import { savedClients, tenantOf } from '../../support/protocol-clients.ts'
import { EVERY_TOOL, onReleaseTree } from '../../support/release-tree.ts'
import { omne, person } from '../external-rows/support.ts'

const PLUGIN = JSON.stringify({
  schema: 1,
  name: 'recipe-box',
  summary: '按菜谱看一个目录',
  server: {
    members: [
      {
        point: 'workspace.conventions',
        key: 'recipe-box',
        data: { title: '菜谱', says: 'One dish.' },
      },
    ],
  },
})
const docs = { directory: 'docs', convention: 'recipe-box' }
const set = command('Workspace', 'convention set', docs)

let base = ''
beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'conventions-cloned-')))
})
afterAll(() => rmSync(base, { recursive: true, force: true }))
const git = (at: string, ...args: string[]) =>
  execFileSync('git', ['-C', at, '-c', 'user.name=t', '-c', 'user.email=t@example.org', ...args], {
    encoding: 'utf8',
  })

it(
  'what one declared is known at once in the clone of another, by the plugin that one has, and nothing is written there',
  { tags: ['slow'], timeout: 420_000 },
  async () => {
    const exitCode = await onReleaseTree({ script: plannedFollowing }, async tree => {
      const shop = join(base, 'shop')
      mkdirSync(join(shop, 'docs'), { recursive: true })
      writeFileSync(join(shop, 'docs/soup.md'), 'leek\n')
      git(shop, 'init', '-q')
      git(shop, 'add', '-A')
      git(shop, 'commit', '-qm', 'first')

      const bob = await person(tree, 'bob')
      type Acting = Parameters<typeof planner>[0]
      const bobActs: Acting = {
        port: tree.port,
        home: bob.home,
        cli: args => omne(tree, bob.home, [...args]),
      }
      const working = async (acting: Acting, directory: string) => {
        const body = async (args: readonly string[]) => {
          const ran = await acting.cli(args)
          expect(ran.status, ran.stderr).toBe(0)
          return (JSON.parse(ran.stdout) as { body: Record<string, string> }).body
        }
        const at = await body(['workspace', 'register', directory])
        const place = ['--workspace', at['workspace']!, '--instance', at['instance']!]
        const { session } = await body(['create-session', ...EVERY_TOOL, ...place])
        const ask = planner(acting)
        return () => ask(session!, [set])
      }

      expect(await (await working(tree, shop))()).toContain('done Workspace convention set')
      git(shop, 'add', '-A')
      git(shop, 'commit', '-qm', 'docs is a box of recipes')
      const clone = join(base, 'clone')
      git(base, 'clone', '-q', shop, clone)

      const declares = await working(bobActs, clone)
      expect(await declares()).toMatch(/no-change .*No plugin that interprets recipe-box is/su)
      const tenant = tenantOf(savedTenant(bob.home))
      const { assets } = savedClients(tree.port, bob.home)
      const held = await uploadPlugin(assets, tenant, 'recipe-box', { 'plugin.json': PLUGIN })
      expect(held.outcome, JSON.stringify(held)).toBe('succeeded')
      expect(await declares()).toMatch(/no-change .*It is in effect: One dish\./su)
      expect(git(clone, 'status', '--porcelain')).toBe('')
    })
    expect(exitCode).toBe(0)
  },
)
