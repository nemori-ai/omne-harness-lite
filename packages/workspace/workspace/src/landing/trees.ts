import type {
  CheckpointFile,
  CheckpointId,
  Checkpoints,
  FileState,
  RelativePath,
} from '@omne-harness/workspace-contract'
import { kept } from '../copies/trouble.ts'

export type FileBetween = Readonly<{
  path: RelativePath
  from: CheckpointFile | null
  to: CheckpointFile | null
}>

/** Those that go first, for a directory may come where a file was. */
const goingFirst = (one: FileBetween, other: FileBetween) =>
  Number(one.to !== null) - Number(other.to !== null) || (one.path < other.path ? -1 : 1)

export async function between(
  checkpoints: Pick<Checkpoints, 'compare'>,
  from: CheckpointId,
  to: CheckpointId,
): Promise<readonly FileBetween[]> {
  if (from === to) return []
  const { changes } = kept(await checkpoints.compare(from, to))
  return changes
    .flatMap((change): readonly FileBetween[] => {
      const { path } = change
      switch (change.kind) {
        case 'added':
          return [{ path, from: null, to: change.after }]
        case 'removed':
          return [{ path, from: change.before, to: null }]
        case 'changed':
          return [{ path, from: change.before, to: change.after }]
        case 'renamed':
          return [
            { path: change.from, from: change.before, to: null },
            { path, from: null, to: change.after },
          ]
      }
    })
    .toSorted(goingFirst)
}

export const stateOf = (file: CheckpointFile | null): FileState => file?.state ?? null

/** Many at once, and never more than fit: `use` is given each with its content before the next are read. */
export async function eachContent<T extends Readonly<{ states: readonly FileState[] }>>(
  checkpoints: Pick<Checkpoints, 'contents'>,
  all: readonly T[],
  use: (one: T, contents: readonly (Uint8Array | null)[]) => Promise<boolean | void>,
): Promise<void> {
  const AT_ONCE = 32
  for (let at = 0; at < all.length; at += AT_ONCE) {
    const some = all.slice(at, at + AT_ONCE)
    const states = some.flatMap(one => one.states.filter(state => state !== null))
    const { contents } = kept(await checkpoints.contents(states, MOST_BYTES))
    const read = contents[Symbol.iterator]()
    for (const one of some) {
      const given = one.states.map(state => (state === null ? null : (read.next().value ?? null)))
      if ((await use(one, given)) === false) return
    }
  }
}
export const MOST_BYTES = 512 * 1024 * 1024
