// @module-tag slow
// A workspace is known to an agent by its directory: that is enough to attach it, to take it away and to look for what was said in it.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import type { Asked } from '../../src/lab/model-gateway/asked.ts'
import type { GatewayScript } from '../fixtures/model-gateway.ts'
import {
  cliOk,
  drbCall,
  plan,
  plannedFollowing,
  type PlannedCall,
} from '../support/planned-model.ts'
import { historyOf, onReleaseTree, pollUntil, type ReleaseTree } from '../support/release-tree.ts'
import { registeredProject } from '../support/workspaces.ts'
import { DRAFT } from './goal/journey.ts'

const attach = (identity: string, name: string, scope?: Readonly<Record<string, unknown>>) =>
  drbCall('adjust', {
    add: [
      {
        ref: { kind: 'workspace', identity, ...(scope === undefined ? {} : { scope }) },
        role: { name, purpose: 'what we share' },
      },
    ],
  })
const search = (workspace: string): PlannedCall => ({
  tool: 'Sessions',
  arguments: { command: 'search', params: { text: 'zebra', workspace } },
})
/** A definition as the agent writes it, whose work opens a session in the workspace written so. */
const inside = (label: string, workspace: string) => ({
  label,
  recurrence: { kind: 'once', localAt: '2099-01-01T09:00:00' },
  limits: { eligibleLimit: null, jobLimit: null, excludeDates: [] },
  purpose: {
    kind: 'execution',
    work: { kind: 'agent', instruction: DRAFT, session: { mode: 'new', workspace } },
    scope: { kind: 'fleet' },
    catchUp: { kind: 'none' },
    overlap: 'skip',
    misfire: { kind: 'lapse' },
  },
})
const draft = (label: string, workspace: string): PlannedCall => ({
  tool: 'Schedules',
  arguments: {
    command: 'draft',
    params: { definition: inside(label, workspace), reason: 'later' },
  },
})
async function savedWorkspace(tree: ReleaseTree, label: string) {
  const { body } = await cliOk(tree, ['schedule', 'list'])
  const found = (body['items'] as { schedule: string; label: string }[]).find(
    item => item.label === label,
  )
  const shown = await cliOk(tree, ['schedule', 'show', '--schedule', found?.schedule ?? ''])
  return (shown.body as { definition: { purpose: { work: { session: unknown } } } }).definition
    .purpose.work.session
}
const last = (asked: Asked | undefined) => asked?.by('tool').at(-1)?.text ?? ''

it(
  'a directory names the workspace it is in: to attach it, to take it away and to search by it; what is kept is its ids',
  { timeout: 240_000 },
  async () => {
    const requests: Asked[] = []
    const script: GatewayScript = request => {
      requests.push(request.asked)
      return plannedFollowing(request)
    }
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'name-by-directory-')))
    onTestFinished(() => rmSync(base, { recursive: true, force: true }))

    await onReleaseTree({ script, permission: 'bypass-permissions' }, async tree => {
      const own = await registeredProject(tree, base, 'own')
      const lib = await registeredProject(tree, base, 'lib')
      const docs = join(lib.directory, 'docs')
      const [alias, loose] = [join(base, 'alias'), join(base, 'loose')]
      for (const each of [docs, loose]) mkdirSync(each)
      symlinkSync(lib.directory, alias)
      const create = ['create-session', '--definition', 'general-purpose']
      const made = await cliOk(tree, [...create, '--model', 'openai/gpt-6-luna', ...own.at])
      const session = String(made.body['session'])

      const text = plan(
        [attach(loose, 'loose')],
        [attach(join(base, 'nowhere'), 'loose')],
        [attach(alias, 'lib', { readonly: true })],
        [drbCall('show', {})],
        [attach(`${docs}/`, 'docs')],
        [search(lib.directory)],
        [search(loose)],
        [drbCall('adjust', { remove: [lib.directory] })],
        [drbCall('show', {})],
        [draft('by-directory', lib.directory)],
        [draft('by-part', docs)],
      )
      await cliOk(tree, ['send-input', '--session', session, '--text', text])
      await pollUntil(
        'the turn to end',
        () => historyOf(tree, session),
        seen => seen.some(({ kind }) => kind === 'run.terminal'),
      )
      const [
        unregistered,
        missing,
        attached,
        shown,
        below,
        found,
        nothing,
        taken,
        left,
        drafted,
        part,
      ] = requests.slice(1).map(last)

      // One that is no workspace and one that is not there are told alike, and nothing was attached for them.
      expect(unregistered).toContain('is not there, or you may not see it')
      expect(unregistered).toContain('absolute path')
      expect(missing).toBe(unregistered)
      expect(attached).toContain(lib.directory)
      expect(shown).toContain(lib.workspace)
      expect(shown).toContain(lib.instance)
      expect(shown).not.toContain(alias)
      expect(below).toContain(docs)
      expect(found).not.toContain('invalid')
      expect(nothing).toContain('no workspace of yours holds such a directory')
      expect(taken).toContain('done DRB adjust')
      expect(left).toContain('"docs"')
      expect(left).not.toContain('"role":{"name":"lib"')
      expect(drafted).toContain('done Schedules draft')
      expect(part).toContain('no workspace of yours has this directory as its root')
      expect(await savedWorkspace(tree, 'by-directory')).toMatchObject({
        workspace: { workspaceRef: lib.workspace, instanceRef: lib.instance },
      })
    })
  },
)
