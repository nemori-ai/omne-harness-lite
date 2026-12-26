// @module-tag slow
// Starts the release tree with a Skill under .omne/skills of a workspace and lets a scripted model use it.
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { GatewayScript } from '../fixtures/model-gateway.ts'
import { runOmne, savedTenant } from '../r9/support.ts'
import { plan, plannedModel, skills, type PlannedCall } from '../support/planned-model.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  toolResults,
  type ReleaseTree,
} from '../support/release-tree.ts'

type Reply = { outcome: string; body: Record<string, unknown> }

const search = (query: string): PlannedCall => skills('search', { query })
const read = (skill: string): PlannedCall => skills('read', { skill })

async function ok(tree: ReleaseTree, args: readonly string[]): Promise<Reply> {
  const ran = await tree.cli(args)
  expect(ran.status, ran.stderr).toBe(0)
  return JSON.parse(ran.stdout) as Reply
}

async function sessionIn(tree: ReleaseTree, at?: { workspace: string; instance: string }) {
  const where = at === undefined ? [] : ['--workspace', at.workspace, '--instance', at.instance]
  const created = await ok(tree, [
    'create-session',
    '--definition',
    'general-purpose',
    '--model',
    'anthropic/claude-sonnet-5.6',
    ...where,
  ])
  return String(created.body['session'])
}

async function ran(tree: ReleaseTree, session: string, runs: number, text: string) {
  await ok(tree, ['send-input', '--session', session, '--text', text])
  const entries = await pollUntil(
    `${String(runs)} runs of the session end`,
    () => historyOf(tree, session),
    seen => seen.filter(entry => entry.kind === 'run.terminal').length >= runs,
  )
  return toolResults(entries)
}

/** Another account on the same tree, with its own home: the tree as that account drives it. */
async function another(tree: ReleaseTree, name: string) {
  const base = dirname(tree.home)
  const home = join(base, name)
  const server = `http://127.0.0.1:${String(tree.port)}`
  for (const command of ['register', 'login']) {
    const args = [command, '--login-identifier', name]
    const done = await runOmne({ args, home, server, cwd: base, credential: `${name}-pw-5d0a31c7` })
    expect(done.status, done.stderr).toBe(0)
  }
  const cli = (args: readonly string[]) => runOmne({ args, home, server, cwd: base })
  return { tree: { ...tree, home, cli } as ReleaseTree, tenant: savedTenant(home) }
}

const skillText = (line: string) =>
  `---\nname: blog-notes\ndescription: How the blog project writes its notes.\n---\n${line}\n`

function project() {
  const root = join(realpathSync(mkdtempSync(join(tmpdir(), 'workspace-skills-'))), 'blog')
  const file = join(root, '.omne', 'skills', 'blog-notes', 'SKILL.md')
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(join(root, 'README.md'), '# blog\n')
  writeFileSync(file, skillText('FIRST TEXT of the notes'))
  return { root, file }
}

describe('a Skill kept in the workspace (C9)', () => {
  it(
    'is found and read in the next turn, kept as adopted for the rest of a turn, and not seen by a session without the workspace',
    { timeout: 600_000 },
    async () => {
      const { root, file } = project()
      // The file changes while the first turn goes on: after its second result, before its third call.
      const script: GatewayScript = request => {
        if (request.asked.by('tool').length === 2)
          writeFileSync(file, skillText('SECOND TEXT of the notes'))
        return plannedModel(request)
      }
      const exit = await onReleaseTree({ script }, async tree => {
        const made = (await ok(tree, ['workspace', 'register', root])).body
        const at = { workspace: String(made['workspace']), instance: String(made['instance']) }
        const session = await sessionIn(tree, at)
        const first = await ran(
          tree,
          session,
          1,
          plan([search('blog notes')], [read('blog-notes')], [read('blog-notes')]),
        )
        expect(first[0]).toContain('blog-notes')
        expect(first[1]).toContain('FIRST TEXT')
        expect(first[2]).not.toContain('SECOND TEXT')
        expect(first[2]).toMatch(/^Skills read broke inside: /mu)
        const second = await ran(tree, session, 2, plan([read('blog-notes')]))
        expect(second[3]).toContain('SECOND TEXT')

        const plain = await sessionIn(tree)
        const elsewhere = await ran(
          tree,
          plain,
          1,
          plan([search('blog notes')], [read('blog-notes')]),
        )
        expect(elsewhere[0]).not.toContain('blog-notes')
        expect(elsewhere[1]).toMatch(
          /^Skills read did not run: no Skill named "blog-notes" is available to you\./mu,
        )
      })
      expect(exit).toBe(0)
    },
  )

  it(
    'is not read in the next turn of a tenant removed from the workspace',
    { timeout: 600_000 },
    async () => {
      const { root } = project()
      const exit = await onReleaseTree({ script: plannedModel }, async tree => {
        const made = (await ok(tree, ['workspace', 'register', root])).body
        const at = { workspace: String(made['workspace']), instance: String(made['instance']) }
        const frank = await another(tree, 'frank')
        await ok(tree, ['workspace', 'grant', at.workspace, frank.tenant])
        const session = await sessionIn(frank.tree, at)
        const first = await ran(frank.tree, session, 1, plan([read('blog-notes')]))
        expect(first[0]).toContain('FIRST TEXT')
        await ok(tree, ['workspace', 'remove', at.workspace, frank.tenant])
        const next = await ran(
          frank.tree,
          session,
          2,
          plan([search('blog notes')], [read('blog-notes')]),
        )
        expect(next[1]).not.toContain('blog-notes')
        expect(next[2]).not.toContain('FIRST TEXT')
      })
      expect(exit).toBe(0)
    },
  )
})
