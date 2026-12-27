import { foldedPath, pathSegments, type RelativePath } from '@omne-harness/workspace-contract'
import type { Root } from '../instance-place.ts'
import type { FileWriting } from './file-writing.ts'
import type { FileBetween } from './trees.ts'

const directoriesOf = (path: RelativePath): readonly RelativePath[] =>
  pathSegments(path)
    .slice(0, -1)
    .map((_, at, all) => all.slice(0, at + 1).join('/') as RelativePath)

/** A file that goes and one that comes may be one file of the disk, and so may their directories: those get their new spelling first, for no file gives it to them. */
export async function respellDirectories(
  contents: FileWriting,
  root: Root,
  files: readonly FileBetween[],
): Promise<void> {
  const pathsOf = (side: 'from' | 'to') =>
    files.flatMap(file => (file[side] === null ? directoriesOf(file.path) : []))
  const going = new Map(pathsOf('to').map(path => [foldedPath(path), path]))
  for (const to of new Set(pathsOf('from'))) {
    const was = going.get(foldedPath(to))
    if (was === undefined || was === to) continue
    const there = await contents.stat({ ...root, path: to })
    if (there.kind !== 'read' || there.value.kind !== 'directory') continue
    const seen = { kind: 'directory' as const, modifiedMs: there.value.modifiedMs }
    // Where they are two directories the name is taken, and both stay as they are.
    await contents.write({ ...root, path: was }, { kind: 'move', to, seen })
  }
}
