// @module-tag slow
// Starts the release tree: one session has several workspaces attached, and others look at the files its agent changes.
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { workspaceCodec } from '@omne-harness/legal-identity'
import type { InstanceId } from '@omne-harness/workspace-contract'
import { workspaceContentsKey } from '@omne-harness/workspace-cordis-contract/cordis'
import { expect, it, onTestFinished } from 'vitest'
import { savedTenant } from '../../r9/support.ts'
import { cliOk, files, plannedModel, planner } from '../../support/planned-model.ts'
import { savedClients, tenantOf } from '../../support/protocol-clients.ts'
import { onReleaseTree, type ReleaseTree } from '../../support/release-tree.ts'
import { watchedFiles } from '../../support/watched-files.ts'
import {
  drbOfWorkspaces,
  registeredProject,
  type RegisteredWorkspace,
} from '../../support/workspaces.ts'

const OPTIONS = { script: plannedModel, permission: 'bypass-permissions' } as const

function base(): string {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'attached-changes-')))
  onTestFinished(() => rmSync(directory, { recursive: true, force: true }))
  return directory
}

const write = (path: string, text = 'made\n') => files('write', { path, text, mode: 'create' })

async function sessionWith(tree: ReleaseTree, members: Parameters<typeof drbOfWorkspaces>[1]) {
  const created = await cliOk(tree, ['create-session', '--definition', 'coding'])
  const session = String(created.body['session'])
  const drb = await drbOfWorkspaces(tree, members)
  await cliOk(tree, ['select-resource', '--session', session, '--drb', drb])
  return session
}

/** What the record of an instance holds: who made each change, and in which files. */
async function recordOf(tree: ReleaseTree, { workspace, instance }: RegisteredWorkspace) {
  const { principal, tenant } = tree.registrar()
  const parsed = workspaceCodec.parse(workspace)
  if (!parsed.ok) throw new Error('workspace')
  const at = { workspace: parsed.value, instance: instance as InstanceId }
  const read = await tree.scope
    .get(workspaceContentsKey)
    ?.changes.since({ principal, tenant }, at, 0)
  if (read?.kind !== 'read') throw new Error(JSON.stringify(read))
  const changes = read.changes.flatMap(({ by, files }) =>
    files.map(file => [by.kind === 'named' ? by.reference : by.kind, file.kind, file.path]),
  )
  return { changes, isWhole: read.isWhole }
}

async function touchedBy(tree: ReleaseTree, session: string) {
  const work = await tree.work(session)
  if ('failure' in work) throw new Error(JSON.stringify(work.failure))
  return (work.ok.touchedFiles ?? []).map(({ instance, path }) => [instance, path])
}

it(
  'what an agent changes in any workspace attached to its session is recorded in that one, and told to who looks at it from another session',
  { tags: ['slow'], timeout: 360_000 },
  async () => {
    const root = base()
    await onReleaseTree(OPTIONS, async tree => {
      const shop = await registeredProject(tree, root, 'shop')
      const docs = await registeredProject(tree, root, 'docs')
      const session = await sessionWith(tree, [shop, docs])
      await cliOk(tree, ['create-session', '--definition', 'coding', ...docs.at])

      const client = savedClients(tree.port, tree.home).workspace
      const tenant = tenantOf(savedTenant(tree.home))
      const look = ({ workspace, instance }: RegisteredWorkspace) =>
        watchedFiles(client, { tenant, workspace, instance })
      const [inShop, inDocs] = [look(shop), look(docs)]
      await Promise.all([inShop.after(0, 'the opening'), inDocs.after(0, 'the opening')])

      const readme = join(docs.directory, 'README.md')
      const step = planner(tree)
      const edit = { path: readme, old_text: '# docs', new_text: '# Docs' }
      await step(session, [files('edit', edit), write('cart.ts')])
      expect(readFileSync(readme, 'utf8')).toBe('# Docs\n')

      const who = `session:${session}`
      expect(await recordOf(tree, docs)).toEqual({
        changes: [[who, 'written', 'README.md']],
        isWhole: true,
      })
      expect(await recordOf(tree, shop)).toEqual({
        changes: [[who, 'written', 'cart.ts']],
        isWhole: true,
      })
      expect(await touchedBy(tree, session)).toEqual([
        [docs.instance, 'README.md'],
        [shop.instance, 'cart.ts'],
      ])
      const told = (path: string) => ({
        kind: 'changed',
        change: {
          files: [path],
          moved: [],
          by: { kind: 'named', name: 'agent', who: 'agent' },
        },
      })
      await expect.poll(() => inDocs.frames, { timeout: 10_000 }).toContainEqual(told('README.md'))
      await expect.poll(() => inShop.frames, { timeout: 10_000 }).toContainEqual(told('cart.ts'))
      expect(inDocs.frames).not.toContainEqual(told('cart.ts'))
    })
  },
)

it(
  'a file is of the deepest workspace that holds it, once, whichever parts are attached and whichever of them cannot be used now',
  { tags: ['slow'], timeout: 360_000 },
  async () => {
    const root = base()
    await onReleaseTree(OPTIONS, async tree => {
      const shop = await registeredProject(tree, root, 'shop')
      const inner = await registeredProject(tree, shop.directory, 'inner')
      const docs = await registeredProject(tree, root, 'docs')
      mkdirSync(join(shop.directory, 'src'))
      writeFileSync(join(shop.directory, 'src/old.ts'), 'old\n')
      const session = await sessionWith(tree, [docs, shop, inner, { ...shop, subdirectory: 'src' }])
      const who = `session:${session}`
      const step = planner(tree)
      const inShop = (path: string) => join(shop.directory, path)
      await step(session, [write(inShop('inner/a.ts')), write(inShop('src/b.ts'))])
      await step(session, [
        files('move', { path: inShop('src/old.ts'), target: join(docs.directory, 'new.ts') }),
      ])
      expect(await recordOf(tree, inner)).toEqual({
        changes: [[who, 'written', 'a.ts']],
        isWhole: true,
      })
      const inShopNow = [
        [who, 'written', 'src/b.ts'],
        [who, 'removed', 'src/old.ts'],
      ]
      expect(await recordOf(tree, shop)).toEqual({ changes: inShopNow, isWhole: true })
      const inDocsNow = [[who, 'written', 'new.ts']]
      expect(await recordOf(tree, docs)).toEqual({ changes: inDocsNow, isWhole: true })

      const away = join(root, 'away')
      renameSync(docs.directory, away)
      const refused = await step(session, [write('stray.ts'), write(inShop('inner/c.ts'))])
      expect(refused).toContain('the main workspace workspace0 cannot be used now')
      expect(await recordOf(tree, inner)).toEqual({
        changes: [
          [who, 'written', 'a.ts'],
          [who, 'written', 'c.ts'],
        ],
        isWhole: true,
      })
      expect(await recordOf(tree, shop)).toEqual({ changes: inShopNow, isWhole: true })
    })
  },
)
