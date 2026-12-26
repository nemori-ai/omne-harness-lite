// @module-tag slow
// Starts the release tree twice on one state: what a session is told in several workspaces, and what it is not.
import { createHash } from 'node:crypto'
import { appendFileSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { savedTenant } from '../../r9/support.ts'
import { cliOk, files, plannedModel, planner } from '../../support/planned-model.ts'
import { savedClients, tenantOf } from '../../support/protocol-clients.ts'
import {
  historyOf,
  onReleaseTreeRuns,
  pollUntil,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { run } from '../../support/workspace-guidance.ts'
import {
  drbOfWorkspaces,
  registeredProject,
  type RegisteredWorkspace,
} from '../../support/workspaces.ts'
import { setGate } from '../authorization/release-flow-support.ts'

const HEAD = 'were changed by others since'
const FILES = { kind: 'asset', category: 'tool', name: 'Files' } as const

async function saveAsPerson(tree: ReleaseTree, at: RegisteredWorkspace, text: string) {
  const { workspace, instance, directory } = at
  const over = createHash('sha256')
    .update(readFileSync(join(directory, 'README.md')))
    .digest('hex')
  const written = await savedClients(tree.port, tree.home).workspace['write-file']({
    tenant: tenantOf(savedTenant(tree.home)),
    workspace,
    instance,
    path: 'README.md',
    operation: { id: `save-${over}`, atMs: Date.now() },
    write: {
      kind: 'put',
      content: { kind: 'whole', bytes: new TextEncoder().encode(text) },
      over: `sha256:${over}`,
    },
  })
  expect(written).toMatchObject({ outcome: 'succeeded' })
}

it(
  'a session is told of each workspace it has attached by its name, a read-only one too and what another program wrote; not again after a compaction or a restart; of a file it may not read, and of a workspace taken away, nothing is said',
  { tags: ['slow'], timeout: 360_000 },
  async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'told-bounds-')))
    onTestFinished(() => rmSync(root, { recursive: true, force: true }))
    const requests: string[] = []
    let ends = 0
    let session = ''
    let shop: RegisteredWorkspace
    let docs: RegisteredWorkspace
    const reminders = async (tree: ReleaseTree) =>
      (await historyOf(tree, session)).flatMap(entry => {
        const text = JSON.stringify(entry)
        return entry.kind === 'message.system_reminder' && text.includes(HEAD) ? [text] : []
      })
    const goOn = async (tree: ReleaseTree) => {
      await run(tree, session, (ends += 1))
      return reminders(tree)
    }
    await onReleaseTreeRuns(
      {
        permission: 'bypass-permissions',
        extraHistoryKinds: ['message.system_reminder'],
        script: request => {
          requests.push(request.asked.transcript)
          return plannedModel(request)
        },
      },
      [
        async tree => {
          shop = await registeredProject(tree, root, 'shop')
          docs = await registeredProject(tree, root, 'docs')
          const created = await cliOk(tree, ['create-session', '--definition', 'coding'])
          session = String(created.body['session'])
          const drb = await drbOfWorkspaces(tree, [shop, { ...docs, readonly: true }])
          await cliOk(tree, ['select-resource', '--session', session, '--drb', drb])
          const read = ({ directory }: RegisteredWorkspace) =>
            files('read', { path: join(directory, 'README.md') })
          await planner(tree)(session, [read(shop), read(docs)])
          ends += 1

          await saveAsPerson(tree, docs, '# docs\nof a person\n')
          appendFileSync(join(shop.directory, 'README.md'), 'of a program\n')
          const [told = '', ...more] = await goOn(tree)
          expect(more).toEqual([])
          expect(told).toMatch(
            /- docs[^:]*: README\.md, changed by the person you work for: line 2:/u,
          )
          expect(told).toContain('+ of a person')
          expect(told).toMatch(/- shop[^:]*: README\.md, changed by a program/u)
          expect(requests.at(-1)).toContain('+ of a person')

          await cliOk(tree, ['send-input', '--session', session, '--text', '/compact'])
          ends += 1
          const compacted = await pollUntil(
            'the compaction to end',
            () => historyOf(tree, session),
            seen => seen.filter(({ kind }) => kind === 'run.terminal').length === ends,
          )
          expect(compacted.map(({ kind }) => kind)).toContain('message.compaction')
          expect(await goOn(tree)).toHaveLength(1)

          await setGate(tree, FILES, 'read', 'deny', 'no-reading')
          await saveAsPerson(tree, docs, '# docs\nof a person\nwhile it may not read\n')
          expect(await goOn(tree)).toHaveLength(1)
        },
        async tree => {
          expect(await goOn(tree)).toHaveLength(1)
          // The session skips what it would be asked, so its file tool reads and it is told too.
          await setGate(tree, FILES, 'read', 'ask', 'reading-if-asked')
          const after = await goOn(tree)
          expect(after).toHaveLength(2)
          expect(after[1]).toContain('+ while it may not read')
          expect(after[1]).not.toContain('+ of a person')
          await setGate(tree, FILES, 'read', 'auto', 'reading-again')
          expect(await goOn(tree)).toHaveLength(2)

          const only = await drbOfWorkspaces(tree, [shop])
          await cliOk(tree, ['select-resource', '--session', session, '--drb', only])
          await saveAsPerson(tree, docs, '# docs\ntaken away\n')
          expect(await goOn(tree)).toHaveLength(2)
          expect(requests.at(-1)).not.toContain('taken away')
        },
      ],
    )
  },
)

/** An Agent of the tenant whose definition lets it write files and not read them. */
async function publishWriter(tree: ReleaseTree) {
  const { assets } = savedClients(tree.port, tree.home)
  const tenant = tenantOf(savedTenant(tree.home))
  const bound = { capabilityId: 'tool.Files', enforcementKey: 'tool.read', allowedSet: ['deny'] }
  const definition = {
    name: 'writer',
    type: 'master',
    summary: 'Writes files and reads none.',
    references: ['Files', 'Tools'].map(name => ({ category: 'tool', name, resident: true })),
    permissionBounds: [bound],
  }
  const bytes = new TextEncoder().encode(`---\n${JSON.stringify(definition)}\n---\n\nWrite.\n`)
  const [upload, path] = ['publish-writer', 'AGENT.md']
  for (const answer of [
    await assets['begin-asset-upload']({
      tenant,
      operation: upload,
      category: 'AgentDefinition',
      name: 'writer',
      manifest: [{ path, bytes: bytes.length }],
    }),
    await assets['append-asset-upload']({ tenant, upload, path, offset: 0, bytes }),
    await assets['commit-asset-upload']({ tenant, upload }),
  ])
    expect(answer).toMatchObject({ outcome: 'succeeded' })
}

it(
  'a session whose Agent definition lets it read no file is not told what was changed in one, not even its name; another one is',
  { tags: ['slow'], timeout: 240_000 },
  async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'told-narrowed-')))
    onTestFinished(() => rmSync(root, { recursive: true, force: true }))
    const requests: string[] = []
    await onReleaseTreeRuns(
      {
        permission: 'bypass-permissions',
        extraHistoryKinds: ['message.system_reminder'],
        script: request => {
          requests.push(request.asked.transcript)
          return plannedModel(request)
        },
      },
      [
        async tree => {
          const shop = await registeredProject(tree, root, 'shop')
          await publishWriter(tree)
          const drb = await drbOfWorkspaces(tree, [shop])
          const told: number[] = []
          for (const definition of ['writer', 'coding']) {
            const created = await cliOk(tree, ['create-session', '--definition', definition])
            const session = String(created.body['session'])
            await cliOk(tree, ['select-resource', '--session', session, '--drb', drb])
            const path = join(shop.directory, 'README.md')
            const edit = { path, old_text: '# shop', new_text: `# of ${definition}` }
            const results = await planner(tree)(session, [files('edit', edit)])
            expect(JSON.stringify(results)).toContain('applied diff')
            await saveAsPerson(tree, shop, '# shop\nof a person\n')
            await run(tree, session, 2)
            const entries = await historyOf(tree, session)
            told.push(entries.filter(entry => JSON.stringify(entry).includes(HEAD)).length)
          }
          expect(told).toEqual([0, 1])
          expect(requests.filter(request => request.includes(HEAD))).toHaveLength(1)
        },
      ],
    )
  },
)
