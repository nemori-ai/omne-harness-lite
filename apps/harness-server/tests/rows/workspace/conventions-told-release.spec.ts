// @module-tag slow
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import { savedTenant } from '../../r9/support.ts'
import { uploadPlugin } from '../../support/plugin-packages.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import {
  EVERY_TOOL,
  historyOf,
  onReleaseTree,
  pollUntil,
  toolCallsByRequest,
  type ReleaseTree,
} from '../../support/release-tree.ts'

const KEY = 'session.workspace-conventions'
const SAYS = 'One dish a file.'
const plugin = {
  schema: 1,
  name: 'recipe-box',
  summary: '按菜谱看一个目录',
  server: {
    members: [
      {
        point: 'workspace.conventions',
        key: 'recipe-box',
        data: { title: '菜谱', says: SAYS, skill: 'cooking' },
      },
    ],
  },
}

let root = ''
beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'conventions-told-')))
  mkdirSync(join(root, '.omne'))
  mkdirSync(join(root, 'docs'))
})
afterAll(() => rmSync(root, { recursive: true, force: true }))
const settings = (text: string) => writeFileSync(join(root, '.omne/workspace.json'), text)

/** What each reminder of a request says of the block, the oldest first. */
const told = (asked: Asked | undefined): readonly string[] =>
  (asked?.by('reminder') ?? [])
    .flatMap(({ texts }) => texts)
    .flatMap(text => new RegExp(`<block key="${KEY}"[^>]*>\\n(.*)\\n`, 'u').exec(text)?.[1] ?? [])

it(
  'an agent is told of a declaration without a new session, once until it changes, and goes on when it cannot be read',
  { tags: ['slow'], timeout: 420_000 },
  async () => {
    const requests: Asked[] = []
    const script = toolCallsByRequest(asked => (requests.push(asked), []))
    const exitCode = await onReleaseTree({ script }, async (tree: ReleaseTree) => {
      const registered = await tree.cli(['workspace', 'register', root])
      const { workspace, instance } = (
        JSON.parse(registered.stdout) as { body: Record<string, string> }
      ).body
      const at = ['--workspace', String(workspace), '--instance', String(instance)]
      const made = await tree.cli(['create-session', ...EVERY_TOOL, ...at])
      const { session } = (JSON.parse(made.stdout) as { body: { session: string } }).body
      let ended = 0
      const say = async (text: string) => {
        const sent = await tree.cli(['send-input', '--session', session, '--text', text])
        expect(sent.status, sent.stderr).toBe(0)
        ended += 1
        await pollUntil(
          `run ${ended} to end`,
          () => historyOf(tree, session),
          entries => entries.filter(({ kind }) => kind === 'run.terminal').length >= ended,
        )
        return told(requests.at(-1))
      }

      expect(await say('nothing is declared')).toEqual([])
      const plain = requests.at(-1)!

      settings('{ "conventions": { "docs": "recipe-box" } }\n')
      const [absent] = await say('now docs is')
      expect(JSON.parse(absent!)).toEqual({
        value: {
          directories: [{ path: 'docs', convention: 'recipe-box' }],
          conventions: [{ name: 'recipe-box', state: 'not-installed' }],
        },
      })
      expect(requests.at(-1)!.said.slice(0, 2)).toEqual(plain.said.slice(0, 2))
      expect(await say('nothing changed')).toEqual([absent])

      const files = { 'plugin.json': JSON.stringify(plugin) }
      const tenant = tenantOf(savedTenant(tree.home))
      const held = await uploadPlugin(tree.clients.assets, tenant, 'recipe-box', files)
      expect(held.outcome, JSON.stringify(held)).toBe('succeeded')
      let now: readonly string[] = []
      for (let turn = 0; turn < 20 && now.length < 2; turn += 1) now = await say('and installed')
      expect(now[0]).toBe(absent)
      expect(JSON.parse(now[1]!)).toEqual({
        value: {
          note: expect.any(String),
          directories: [{ path: 'docs', convention: 'recipe-box' }],
          conventions: [
            {
              name: 'recipe-box',
              state: 'in-effect',
              says: SAYS,
              skill: 'cooking',
              lacks: ['Skill cooking'],
            },
          ],
        },
      })

      settings('{ "conventions": ')
      const broken = await say('it is broken')
      expect(broken.at(-1)).toContain('"unread":[{"file":".omne/workspace.json"')

      settings('{}\n')
      expect((await say('taken back')).at(-1)).toBe('(no value)')
    })
    expect(exitCode).toBe(0)
  },
)
