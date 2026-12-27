import {
  pathSegments,
  ROOT_PATH,
  type FileState,
  type OverwrittenHere,
  type RelativePath,
} from '@omne-harness/workspace-contract'
import { Hindered, kept } from '../copies/trouble.ts'
import type { Root } from '../instance-place.ts'
import type { LandingDeps } from './dependencies.ts'
import { statesIn, type Trees } from './rounds.ts'
import { MOST_BYTES, stateOf, type FileBetween } from './trees.ts'

async function stateAside(
  contents: Pick<LandingDeps['contents'], 'readOverwritten'>,
  trees: Trees,
  root: Root,
  into: Parameters<typeof statesIn>[1],
  aside: Readonly<{ path: RelativePath; id: string; isExecutable: boolean }>,
): Promise<FileState> {
  const { path, id, isExecutable } = aside
  const read = await contents.readOverwritten(root, id, { from: 0, bytes: MOST_BYTES })
  if (read.kind !== 'read') throw new Hindered('now', `what was put aside of ${path}: ${read.kind}`)
  const file = { path, kind: 'content' as const, bytes: read.value.part, isExecutable }
  const { checkpoint } = kept(
    await trees.checkpoints.compose({ into, files: [file], line: trees.line }),
  )
  return (await statesIn(trees, checkpoint, [path])).get(path) ?? null
}

/** What another wrote and a write put aside, as a comparison of checkpoints calls it. Null: it is what the file held before, or what the system was to put there and had under another name when it stopped. */
export async function theirsAside(
  contents: Pick<LandingDeps['contents'], 'readOverwritten'>,
  trees: Trees,
  root: Root,
  into: Parameters<typeof statesIn>[1],
  { file, id }: Readonly<{ file: FileBetween; id: string }>,
): Promise<FileState> {
  const { path, from, to } = file
  const as = (isExecutable: boolean) =>
    stateAside(contents, trees, root, into, { path, id, isExecutable })
  const [before, after] = [from ?? to, to ?? from].map(each => each?.isExecutable ?? false)
  const state = await as(before!)
  if (state === stateOf(from) || state === stateOf(to)) return null
  return before !== after && (await as(after!)) === stateOf(to) ? null : state
}

/** What was put aside of these files since that moment. What a stopped write left beside one is put aside by whoever lists its directory next, so that is done first. */
export async function asideSince(
  contents: Pick<LandingDeps['contents'], 'list' | 'overwrittenSince'>,
  root: Root,
  paths: readonly RelativePath[],
  ms: number,
): Promise<readonly OverwrittenHere[]> {
  if (paths.length === 0) return []
  const above = paths.map(path => pathSegments(path).slice(0, -1).join('/') || ROOT_PATH)
  for (const directory of new Set(above)) {
    const listed = await contents.list({ ...root, path: directory as RelativePath }, { limit: 1 })
    if (listed.kind === 'unavailable' || listed.kind === 'replaced')
      throw new Hindered('now', `what is left in ${directory}: ${listed.kind}`)
  }
  const aside = await contents.overwrittenSince(root, ms)
  if (aside.kind !== 'read') throw new Hindered('now', `what was put aside: ${aside.kind}`)
  return aside.value.filter(({ path }) => paths.includes(path))
}
