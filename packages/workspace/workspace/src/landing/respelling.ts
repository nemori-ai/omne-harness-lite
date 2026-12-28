import {
  foldedPath,
  pathSegments,
  type Checkpoints,
  type FileState,
  type RelativePath,
  type Respelling,
} from '@omne-harness/workspace-contract'
import { versionOf } from '../content-parts.ts'
import type { Root } from '../instance-place.ts'
import { cameOf, type FileCame, type FileWriting } from './file-writing.ts'
import { eachContent, type FileBetween } from './trees.ts'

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

/** Where the disk takes both names for one, a file gets its new one before anything is written, so what was in it is there all the while. */
export async function respellFiles<T extends Readonly<{ path: RelativePath; now: FileState }>>(
  {
    contents,
    checkpoints,
  }: Readonly<{ contents: FileWriting; checkpoints: Pick<Checkpoints, 'contents' | 'sizes'> }>,
  root: Root,
  pairs: readonly Respelling<T>[],
): Promise<readonly Readonly<{ pair: Respelling<T>; answer: FileCame }>[]> {
  const done: { pair: Respelling<T>; answer: FileCame }[] = []
  const asked = pairs.map(pair => ({ pair, states: [pair.from.now] }))
  await eachContent(checkpoints, asked, async ({ pair }, [bytes = null]) => {
    const { from, to } = pair
    const there = await contents.stat({ ...root, path: to.path })
    if (bytes === null || there.kind !== 'read') return
    const seen = { kind: 'file' as const, version: versionOf(bytes) }
    const move = { kind: 'move' as const, to: to.path, seen }
    done.push({ pair, answer: cameOf(await contents.write({ ...root, path: from.path }, move)) })
  })
  return done
}
