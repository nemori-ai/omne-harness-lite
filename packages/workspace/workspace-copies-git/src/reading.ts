import type {
  CheckpointChange,
  CheckpointId,
  CheckpointRead,
  RelativePath,
} from '@omne-harness/workspace-contract'
import { fileOf, partsOf, stateOf, treeEntries } from './index-entries.ts'
import { expectKept, textOf, type PrivateRepository } from './private-repository.ts'

/** `diff-tree -r -z`: for each file its modes, objects and what became of it, then its path, or both when it was renamed. */
function changesOf(said: Buffer): readonly CheckpointChange[] {
  const parts = textOf(said).split('\0')
  const changes: CheckpointChange[] = []
  for (let at = 0; at + 1 < parts.length;) {
    const [mode, nextMode, object, nextObject, became = ''] = parts[at]!.slice(1).split(' ')
    const before = fileOf(stateOf(mode!, object!))
    const after = fileOf(stateOf(nextMode!, nextObject!))
    const path = parts[at + 1] as RelativePath
    if (became.startsWith('R')) {
      const to = parts[at + 2] as RelativePath
      changes.push({ kind: 'renamed', from: path, path: to, before, after })
      at += 3
      continue
    }
    if (became === 'A') changes.push({ kind: 'added', path, after })
    else if (became === 'D') changes.push({ kind: 'removed', path, before })
    else changes.push({ kind: 'changed', path, before, after })
    at += 2
  }
  return changes
}

export async function compare(
  repository: PrivateRepository,
  from: CheckpointId,
  to: CheckpointId,
): Promise<Readonly<{ kind: 'compared'; changes: readonly CheckpointChange[] }>> {
  await expectKept(repository, [from, to])
  const args = ['diff-tree', '-r', '-z', '--raw', '--no-abbrev', '--find-renames', from, to]
  return { kind: 'compared', changes: changesOf((await repository.git(args)).stdout) }
}

export async function read(
  repository: PrivateRepository,
  checkpoint: CheckpointId,
  path: RelativePath,
  mostBytes: number,
): Promise<CheckpointRead> {
  await expectKept(repository, [checkpoint])
  const entry = (await treeEntries(repository, checkpoint, [path])).find(each => each.path === path)
  if (entry === undefined) return { kind: 'absent' }
  const { isExecutable, isLink } = fileOf(entry.state)
  const { object } = partsOf(entry.state)
  const bytes = Number((await repository.git(['cat-file', '-s', object])).stdout.toString('utf8'))
  if (bytes > mostBytes) return { kind: 'too-large', bytes }
  const { stdout } = await repository.git(['cat-file', 'blob', object])
  return isLink
    ? { kind: 'link', to: textOf(stdout) }
    : { kind: 'file', bytes: Uint8Array.from(stdout), isExecutable }
}
