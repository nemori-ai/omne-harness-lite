// @module-tag slow
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { savedTenant } from '../../r9/support.ts'
import { command, extensions, plannedFollowing, planner } from '../../support/planned-model.ts'
import { uploadPlugin } from '../../support/plugin-packages.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import { EVERY_TOOL, onReleaseTree } from '../../support/release-tree.ts'

const manifest = (name: string, says: string) =>
  JSON.stringify({
    schema: 1,
    name,
    summary: '按菜谱看一个目录',
    server: {
      members: [
        { point: 'workspace.conventions', key: 'recipe-box', data: { title: '菜谱', says } },
      ],
    },
  })

let base = ''
let root = ''
beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'conventions-declared-')))
  root = join(base, 'project')
  mkdirSync(join(root, 'docs'), { recursive: true })
  mkdirSync(join(base, 'stock/recipe-box'), { recursive: true })
  writeFileSync(join(base, 'stock/recipe-box/plugin.json'), manifest('recipe-box', 'One dish.'))
})
afterAll(() => rmSync(base, { recursive: true, force: true }))

const workspace = (name: string, params: Record<string, unknown>) =>
  command('Workspace', name, params)
const set = workspace('convention set', { directory: 'docs', convention: 'recipe-box' })
const settings = () => JSON.parse(readFileSync(join(root, '.omne/workspace.json'), 'utf8'))

it(
  'an agent declares a convention, installs what it is told came along, and what stands for it changes with the plugins alone',
  { tags: ['slow'], timeout: 420_000 },
  async () => {
    const rowConfig = { 'plugin-host': { stockDirectory: join(base, 'stock') } }
    const exitCode = await onReleaseTree({ script: plannedFollowing, rowConfig }, async tree => {
      const body = async (args: readonly string[]) => {
        const ran = await tree.cli(args)
        expect(ran.status, ran.stderr).toBe(0)
        return (JSON.parse(ran.stdout) as { body: Record<string, string> }).body
      }
      const at = await body(['workspace', 'register', root])
      const place = ['--workspace', String(at['workspace']), '--instance', String(at['instance'])]
      const { session } = await body(['create-session', ...EVERY_TOOL, ...place])
      const ask = planner(tree)
      const said = (...calls: Parameters<typeof ask>[1][number][]) =>
        ask(session!, ...calls.map(each => [each]))
      const held = (id: string, act: string, name: string) =>
        extensions(act, { id, category: 'plugin', name })

      const declared = await said(set)
      expect(declared).toContain('done Workspace convention set')
      expect(declared).toContain('install it by the name recipe-box with OmneExtensions install')
      expect(settings()).toEqual({ conventions: { docs: 'recipe-box' } })

      const installed = await said(extensions('install', { id: 'i-1', name: 'recipe-box' }), set)
      expect(installed).toContain('no-change Workspace convention set')
      expect(installed).toContain('It is in effect: One dish.')

      const tenant = tenantOf(savedTenant(tree.home))
      const files = { 'plugin.json': manifest('other-recipes', 'Another way.') }
      const second = await uploadPlugin(tree.clients.assets, tenant, 'other-recipes', files)
      expect(second.outcome, JSON.stringify(second)).toBe('succeeded')
      expect(await said(set)).toMatch(/not in effect: .*(other-recipes|recipe-box) interpret it/u)
      expect(await said(held('r-1', 'remove', 'other-recipes'), set)).toContain('It is in effect')

      expect(await said(held('r-2', 'remove', 'recipe-box'), set)).toContain('came with this')
      expect(await said(extensions('install', { id: 'i-2', name: 'recipe-box' }), set)).toContain(
        'It is in effect',
      )

      const local = { directory: 'docs', into: 'local' }
      expect(await said(workspace('convention clear', local))).toContain(
        'does not count as recipe-box on this machine',
      )
      expect(settings()).toEqual({ conventions: { docs: 'recipe-box' } })
      expect(await said(set)).toContain('done Workspace convention set')
      const cleared = await said(workspace('convention clear', { directory: 'docs' }))
      expect(cleared).toContain('not declared as recipe-box in .omne/workspace.json any more')
      expect(settings().conventions ?? {}).toEqual({})

      const outside = workspace('convention set', { directory: base, convention: 'recipe-box' })
      expect(await said(outside)).toContain('attached to this session')
      expect(existsSync(join(base, '.omne'))).toBe(false)
    })
    expect(exitCode).toBe(0)
  },
)
