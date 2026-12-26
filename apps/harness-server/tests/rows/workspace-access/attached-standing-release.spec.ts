// @module-tag slow
// Starts the release tree: what is attached to a session goes while its agent works, and each call and each terminal is asked about anew.
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { runOmne, savedTenant } from '../../r9/support.ts'
import {
  cliOk,
  command,
  files,
  plannedModel,
  planner,
  type Acting,
  type PlannedCall,
} from '../../support/planned-model.ts'
import { onReleaseTree, pollUntil, type ReleaseTree } from '../../support/release-tree.ts'
import {
  drbOfWorkspaces,
  registeredProject,
  type RegisteredWorkspace,
  type WorkspaceMember,
} from '../../support/workspaces.ts'
import { drbsAs } from '../drb-resources/person.ts'

const OPTIONS = { script: plannedModel, permission: 'bypass-permissions' } as const

function base(): string {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'attached-standing-')))
  onTestFinished(() => rmSync(directory, { recursive: true, force: true }))
  return directory
}

const write = (path: string) => files('write', { path, text: 'made\n', mode: 'create' })
const shell = (script: string, params: object = {}): PlannedCall =>
  command('Shell', 'execute', { script, ...params }, 'test call')
const open = (cwd: string) => command('Shell', 'create_session', { cwd }, 'test call')
const terminalsIn = (answers: string): object[] =>
  [...answers.matchAll(/terminal=(\{[^}]*\})/gu)].map(([, text]) => JSON.parse(text!) as object)

/** Another account of the tree, with a home of its own. */
async function another(tree: ReleaseTree, name: string): Promise<Acting & { tenant: string }> {
  const cwd = dirname(tree.home)
  const home = join(cwd, name)
  const server = `http://127.0.0.1:${String(tree.port)}`
  const credential = `${name}-pw-attached-7d1c`
  for (const act of ['register', 'login']) {
    const args = [act, '--login-identifier', name]
    const done = await runOmne({ args, home, server, cwd, credential })
    expect(done.status, done.stderr).toBe(0)
  }
  const cli = (args: readonly string[]) => runOmne({ args, home, server, cwd })
  return { cli, home, port: tree.port, tenant: savedTenant(home) }
}

const memberOf = ({ workspace, instance }: RegisteredWorkspace, name: string) => ({
  ref: { kind: 'workspace', identity: workspace, scope: { instance } },
  role: { name, purpose: '' },
})

async function sessionWith(acting: Acting, drb: string) {
  const created = await cliOk(acting, ['create-session', '--definition', 'coding'])
  const session = String(created.body['session'])
  await cliOk(acting, ['select-resource', '--session', session, '--drb', drb])
  return session
}

it(
  'a tenant taken out of a workspace between two calls of one step reaches it with neither files nor commands from the next call on, however it is held by what is still open to it',
  { tags: ['slow'], timeout: 480_000 },
  async () => {
    const root = base()
    await onReleaseTree(OPTIONS, async tree => {
      const frank = await another(tree, 'frank')
      const shop = await registeredProject(frank, root, 'shop')
      mkdirSync(join(shop.directory, 'lib'))
      const shared = await registeredProject(tree, join(shop.directory, 'lib'), 'shared')
      await cliOk(tree, ['workspace', 'grant', shared.workspace, frank.tenant])
      const made = await drbsAs(
        tree,
        frank.home,
        3,
      )('create', {
        title: 'both',
        purpose: '',
        scope: '',
        request: 'both',
        members: [memberOf(shop, 'shop'), memberOf(shared, 'shared')],
      })
      expect(made.outcome, JSON.stringify(made)).toBe('succeeded')
      const session = await sessionWith(frank, String(made.body['drb'].id))
      const step = planner(frank)
      const within = (path: string) => join(shared.directory, path)
      const [terminal] = terminalsIn(await step(session, [open(shared.directory)]))
      expect(terminal).toBeDefined()

      const inShop = (path: string) => join(shop.directory, path)
      const waiting = `touch started; while [ ! -f go ]; do sleep 0.1; done`
      const working = step(session, [
        write(within('before.ts')),
        shell(waiting),
        write(within('after.ts')),
        files('read', { path: within('README.md') }),
        files('delete', { path: inShop('lib'), recursive: true }),
        shell('touch by-command', { cwd: shared.directory }),
        shell('touch by-terminal', { terminal }),
        write(inShop('lib/own.ts')),
      ])
      await pollUntil(
        'the command to start',
        async () => existsSync(inShop('started')),
        started => started,
      )
      await cliOk(tree, ['workspace', 'remove', shared.workspace, frank.tenant])
      writeFileSync(inShop('go'), '')
      const answers = await working

      const there = ['before.ts', 'after.ts', 'by-command', 'by-terminal', 'README.md']
      expect(there.map(name => existsSync(within(name)))).toEqual([true, false, false, false, true])
      expect(existsSync(inShop('lib/own.ts'))).toBe(true)
      const why = `is in ${JSON.stringify(shared.directory)}: it is not open to this session any more`
      const refused = answers.split(why).length - 1
      expect(refused, answers).toBe(4)
      expect(answers).toContain('No command is sent to it: Shell create_session opens another')
    })
  },
)

it(
  'no command goes into a terminal opened in a workspace taken away or marked for reading only since; one opened in a workspace that is only not the main one any more takes them, and each of them can be closed',
  { tags: ['slow'], timeout: 480_000 },
  async () => {
    const root = base()
    await onReleaseTree(OPTIONS, async tree => {
      const shop = await registeredProject(tree, root, 'shop')
      const docs = await registeredProject(tree, root, 'docs')
      const spare = await registeredProject(tree, shop.directory, 'spare')
      const all = [shop, docs, spare]
      const session = await sessionWith(tree, await drbOfWorkspaces(tree, all))
      const step = planner(tree)
      const terminals = terminalsIn(
        await step(
          session,
          all.map(({ directory }) => open(directory)),
        ),
      )
      expect(terminals).toHaveLength(3)
      const intoEach = (name: string) =>
        step(
          session,
          terminals.map(terminal => shell(`touch ${name}`, { terminal })),
        )
      const made = (name: string) => all.map(({ directory }) => existsSync(join(directory, name)))
      await intoEach('one')
      expect(made('one')).toEqual([true, true, true])

      const now: WorkspaceMember[] = [{ ...docs, readonly: true }, shop]
      const drb = await drbOfWorkspaces(tree, now)
      await cliOk(tree, ['select-resource', '--session', session, '--drb', drb])
      const answers = await intoEach('two')
      expect(made('two'), answers).toEqual([true, false, false])
      expect(answers).toContain(
        `opened in ${JSON.stringify(docs.directory)}, is in ${JSON.stringify(docs.directory)}: this workspace is attached to this session for reference only`,
      )
      expect(answers).toContain(
        `was opened in ${JSON.stringify(spare.directory)}, in a workspace that is not attached to this session any more or is not open to it now`,
      )
      const closed = await step(
        session,
        terminals.map(terminal => command('Shell', 'close_session', { terminal }, 'test call')),
      )
      expect(closed.match(/close=confirmed/gu)).toHaveLength(3)
    })
  },
)
