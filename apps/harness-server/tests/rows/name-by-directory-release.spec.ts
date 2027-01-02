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
import { historyOf, onReleaseTree, pollUntil } from '../support/release-tree.ts'
import { registeredProject } from '../support/workspaces.ts'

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
      )
      await cliOk(tree, ['send-input', '--session', session, '--text', text])
      await pollUntil(
        'the turn to end',
        () => historyOf(tree, session),
        seen => seen.some(({ kind }) => kind === 'run.terminal'),
      )
      const [unregistered, missing, attached, shown, below, found, nothing, taken, left] = requests
        .slice(1)
        .map(last)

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
    })
  },
)
