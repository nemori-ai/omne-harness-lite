// @module-tag slow
// What is attached to a session on the release tree: changed by a person over the protocol and by the agent with its tools, and what is for reading only stays so.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { drbsAs } from '../drb-resources/person.ts'
import {
  direct,
  drbCall as drb,
  files,
  plan,
  plannedModel,
  type PlannedCall,
} from '../../support/planned-model.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  toolResults,
  type ReleaseTree,
} from '../../support/release-tree.ts'

type Body = Record<string, any>
async function ok(tree: ReleaseTree, args: readonly string[]): Promise<Body> {
  const ran = await tree.cli(args)
  expect(ran.status, ran.stderr).toBe(0)
  return (JSON.parse(ran.stdout) as { body: Body }).body
}

const write = (path: string): PlannedCall => files('write', { path, text: 'x', mode: 'create' })
const names = (body: Body) =>
  (body['attached'].places as readonly Body[]).map(
    ({ name, readonly }) => `${String(name)}${readonly === true ? ' (read)' : ''}`,
  )

it(
  'a person attaches, marks, moves and names over the protocol; the agent works in all of them, adds one and does not get to write what is for reading only by taking it away and attaching it again',
  { tags: ['slow'], timeout: 480_000 },
  async () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'attached-')))
    const options = { script: plannedModel, permission: 'bypass-permissions' } as const
    const exitCode = await onReleaseTree(options, async tree => {
      const registered = async (name: string) => {
        mkdirSync(join(base, name))
        const { workspace, instance } = await ok(tree, ['workspace', 'register', join(base, name)])
        const scope = { instance: String(instance) }
        return { kind: 'workspace', identity: String(workspace), scope }
      }
      const shop = await registered('shop')
      const docs = await registered('docs')
      const api = await registered('api')
      const at = ['--workspace', shop.identity, '--instance', shop.scope.instance]
      const made = await ok(tree, [
        'create-session',
        '--definition',
        'general-purpose',
        '--model',
        'anthropic/claude-sonnet-5.6',
        ...at,
      ])
      const session = String(made['session'])
      const person = drbsAs(tree, tree.home, 6)
      let keys = 0
      const change = async (operation: string, body: object) => {
        const { seen } = (await person('attached', { session })).body['attached']
        const controlId = `person-${String((keys += 1))}`
        const answer = await person(operation, { session, controlId, seen, ...body })
        expect(answer.outcome, JSON.stringify(answer)).toBe('succeeded')
        return answer.body
      }
      let runs = 0
      const ran = async (...steps: readonly (readonly PlannedCall[])[]) => {
        await ok(tree, ['send-input', '--session', session, '--text', plan(...steps)])
        runs += 1
        const entries = await pollUntil(
          `run ${String(runs)} ends`,
          () => historyOf(tree, session),
          seen => seen.filter(entry => entry.kind === 'run.terminal').length >= runs,
        )
        return toolResults(entries).join('\n')
      }
      const there = (...path: readonly string[]) => existsSync(join(base, ...path))

      const two = await change('attach', { what: docs, readonly: true })
      expect(names(two)).toEqual(['shop', 'docs (read)'])
      expect(two['attached'].drb).toMatchObject({ named: false })
      const text = await ran(
        [write('a.md'), write(join(base, 'docs', 'no.md'))],
        [drb('create', { members: [], request: 'r', use: true })],
        [
          drb('adjust', {
            add: [{ ref: api, role: { name: 'api', purpose: '' } }],
            remove: ['docs'],
          }),
        ],
        [write(join(base, 'api', 'b.md'))],
        [drb('adjust', { add: [{ ref: docs, role: { name: 'docs', purpose: '' } }] })],
        [write(join(base, 'docs', 'again.md'))],
        [drb('adjust', { remove: ['docs'] })],
        [direct('SwitchWorkspace', { workspace: api.identity })],
        [write('c.md')],
      )
      expect(readFileSync(join(base, 'shop', 'a.md'), 'utf8')).toBe('x')
      expect([there('docs', 'no.md'), there('docs', 'again.md')]).toEqual([false, false])
      expect(there('api', 'b.md')).toBe(true)
      expect(there('api', 'c.md')).toBe(true)
      expect(text).toContain('DRB create did not run: this session has a DRB already')
      expect(text).toContain('docs: attached, and still for reading only')
      expect(text).toContain('"note":"What was attached is in reach from your next step')
      const now = (await person('attached', { session })).body
      expect(names(now)).toEqual(['api', 'shop'])
      expect(now['attached'].held).toMatchObject([
        { name: 'docs', directories: [join(base, 'docs')], attached: false },
      ])
      expect(now['attached'].places[0]).toMatchObject({
        main: true,
        writable: true,
        standing: { state: 'usable', directory: join(base, 'api') },
      })

      const back = await change('attach', { what: docs, readonly: false })
      expect(names(back)).toEqual(['api', 'shop', 'docs'])
      const { seen } = back['attached']
      const naming = { session, controlId: 'name', revision: seen.revision, title: 'Site' }
      expect((await person('name', naming)).body['attached'].drb).toEqual({
        drb: seen.drb,
        title: 'Site',
        named: true,
      })
      expect(await ran([write(join(base, 'docs', 'yes.md'))])).toContain('yes.md')
      expect(there('docs', 'yes.md')).toBe(true)
    })
    expect(exitCode).toBe(0)
  },
)
