// @module-tag slow
// Starts the release tree: what an agent changes is told from the ledger, however late and in whichever process.
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { workspaceCodec } from '@omne-harness/legal-identity'
import type { InstanceId, WorkspaceFileChanges } from '@omne-harness/workspace-contract'
import { workspaceContentsKey } from '@omne-harness/workspace-cordis-contract/cordis'
import { expect, it, onTestFinished } from 'vitest'
import { toolRuntimeHolder } from '../../../src/rows/tool-runtime/holder.ts'
import {
  onReleaseTreeRuns,
  toolCallsByRequest,
  toolLedger,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { registered, run, sessionIn } from '../../support/workspace-guidance.ts'

type Changes = Pick<WorkspaceFileChanges<unknown>, 'record' | 'missed'>

function recordOf(tree: ReleaseTree) {
  const changes = tree.scope.get(workspaceContentsKey)?.changes
  if (changes === undefined) throw new Error('no record of changes')
  return changes
}

/** The owner of the record cannot write: what is told of a change while it cannot is not kept. */
function unwritable(tree: ReleaseTree): () => void {
  const changes = recordOf(tree) as { -readonly [K in keyof Changes]: Changes[K] }
  const { record, missed } = changes
  changes.record = async () => ({ kind: 'unavailable', diagnostic: 'the disk is full' })
  changes.missed = async () => false
  return () => void Object.assign(changes, { record, missed })
}

const owing = (tree: ReleaseTree) =>
  toolLedger(tree.storageRoot).filter(({ tasks }) => tasks.includes('file-changes'))

it(
  'a change is recorded though the process ended between the end of the call and the telling, and though the tenant may do nothing any more',
  { tags: ['slow'], timeout: 360_000 },
  async () => {
    const root = join(realpathSync(mkdtempSync(join(tmpdir(), 'changes-owed-'))), 'shop')
    onTestFinished(() => rmSync(join(root, '..'), { recursive: true, force: true }))
    mkdirSync(root, { recursive: true })
    const names = ['first.md', 'second.md']
    const writes = names.flatMap(path => [path, null])
    let asked = 0
    const script = toolCallsByRequest(() => {
      const path = writes[asked]
      asked += 1
      if (path == null) return []
      const params = { path, text: `${path}\n`, mode: 'create' }
      const call = { command: 'write', intent: 'write one', params }
      return [{ id: `call_${asked}`, tool: 'Files', arguments: JSON.stringify(call) }]
    })
    const at = { session: '', workspace: '', instance: '' }
    const recorded = async (tree: ReleaseTree) => {
      const workspace = workspaceCodec.parse(at.workspace)
      if (!workspace.ok) throw new Error('workspace')
      const place = { workspace: workspace.value, instance: at.instance as InstanceId }
      const read = await recordOf(tree).since(tree.registrar(), place, 0)
      if (read.kind !== 'read') throw new Error(read.kind)
      const paths = read.changes.flatMap(({ by, files }) =>
        files.map(({ path }) => [path, by.kind === 'named' ? by.reference : null]),
      )
      return { paths, isWhole: read.isWhole }
    }
    const mine = (path: string) => [path, `session:${at.session}`]

    await onReleaseTreeRuns({ script, permission: 'bypass-permissions' }, [
      async tree => {
        const selected = await registered(tree, root)
        at.workspace = selected[1] ?? ''
        at.instance = selected[3] ?? ''
        at.session = await sessionIn(tree, selected)
        unwritable(tree)
        // The run goes on to its end: the result of the call does not wait for the record.
        await run(tree, at.session)
        expect(readFileSync(join(root, 'first.md'), 'utf8')).toBe('first.md\n')
        expect(owing(tree)).toMatchObject([{ tool: 'Files', phase: 'settled' }])
        expect(await recorded(tree)).toEqual({ paths: [], isWhole: true })
      },
      async tree => {
        const later = { timeout: 60_000 }
        await expect
          .poll(() => recorded(tree), later)
          .toEqual({ paths: [mine('first.md')], isWhole: true })
        await expect.poll(() => owing(tree), later).toEqual([])

        const restore = unwritable(tree)
        await run(tree, at.session, 2)
        expect(owing(tree)).toHaveLength(1)
        const holder = toolRuntimeHolder(tree.scope)
        const standing = holder.standing
        const gone = { read: async () => ({ kind: 'not-member', evidence: {} }) } as never
        holder.standing = () => gone
        restore()
        await expect
          .poll(() => recorded(tree), later)
          .toEqual({ paths: [mine('first.md'), mine('second.md')], isWhole: true })
        await expect.poll(() => owing(tree), later).toEqual([])
        holder.standing = standing
      },
    ])
  },
)
