import type { CheckpointId, FileClash, RelativePath } from '@omne-harness/workspace-contract'
import { stateOf, withFiles } from './index-entries.ts'
import { commitOf, lines, type PrivateRepository } from './private-repository.ts'
import { spelledAlike } from './spelled-alike.ts'

export type Sides = Readonly<{ base: CheckpointId; left: CheckpointId; right: CheckpointId }>
type State = string | null
export type Change = Readonly<{ from: State; to: State }>

const NONE = '000000'

async function changesOf(repository: PrivateRepository, from: string, to: string) {
  const said = lines(
    (await repository.git(['diff-tree', '-r', '-z', '--no-renames', from, to])).stdout,
  )
  const found = new Map<string, Change>()
  for (let at = 0; at + 1 < said.length; at += 2) {
    const [was = '', now = '', before = '', after = ''] = said[at]!.slice(1).split(' ')
    const state = (mode: string, object: string) => (mode === NONE ? null : stateOf(mode, object))
    found.set(said[at + 1]!, { from: state(was, before), to: state(now, after) })
  }
  return found
}

const directoriesOf = (path: string): readonly string[] =>
  path.split('/').flatMap((_, at, parts) => (at === 0 ? [] : [parts.slice(0, at).join('/')]))

/** `whole`: the three as they are merged. A file that is gone on one side, or that meets a directory, git may take for one of another name, or give one: it is given all three sides without them. */
export async function judged(
  repository: PrivateRepository,
  given: Sides,
): Promise<Readonly<{ whole: Sides; sides: Sides; clashes: readonly FileClash[] }>> {
  const { base, left, right } = given
  const [mine, theirs] = await Promise.all(
    [left, right].map(side => changesOf(repository, base, side)),
  )
  const alike = await spelledAlike(repository, given, mine!, theirs!)
  if (alike !== null) return judged(repository, alike)
  const files = new Map(
    [...new Set([...mine!.keys(), ...theirs!.keys()])].map(path => {
      const [one, other] = [mine!.get(path), theirs!.get(path)]
      const was = (one ?? other)!.from
      const [inLeft, inRight] = [one, other].map(change => (change === undefined ? was : change.to))
      const isGone = was !== null && (inLeft === null || inRight === null)
      const kept = inLeft ?? inRight ?? null
      return [path, { isGone, stays: isGone ? kept !== null && kept !== was : true }] as const
    }),
  )
  // Where a file and one below it would both stay, each was changed: no side can have both.
  const inTheWay = new Set(
    [...files].flatMap(([path, { stays }]) =>
      stays ? directoriesOf(path).filter(directory => files.get(directory)?.stays === true) : [],
    ),
  )
  const isInTheWay = (path: string) =>
    inTheWay.has(path) || directoriesOf(path).some(directory => inTheWay.has(directory))

  const taken: string[] = []
  const clashes: FileClash[] = []
  for (const [path, { isGone, stays }] of files) {
    const met = isInTheWay(path)
    if (!met && !isGone) continue
    taken.push(path)
    const kind = met ? 'file-and-directory' : 'gone-and-changed'
    if (met || stays) clashes.push({ path: path as RelativePath, kind, lines: null })
  }
  if (taken.length === 0) return { whole: given, sides: given, clashes }
  const without = async (side: CheckpointId) => {
    const none = taken.map(path => ({ path, state: null }))
    return commitOf(repository, await withFiles(repository, side, none))
  }
  return {
    whole: given,
    sides: { base: await without(base), left: await without(left), right: await without(right) },
    clashes,
  }
}
