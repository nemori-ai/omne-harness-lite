import {
  foldedPath,
  type CheckpointFile,
  type CheckpointId,
  type Checkpoints,
  type FileState,
  type RelativePath,
} from '@omne-harness/workspace-contract'
import { kept } from '../copies/trouble.ts'

export type FileBetween = Readonly<{
  path: RelativePath
  from: CheckpointFile | null
  to: CheckpointFile | null
  /** The name it had there: it is told of under both. */
  firstName?: RelativePath
}>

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
            { path, from: null, to: change.after, firstName: change.from },
          ]
      }
    })
    .toSorted((one, other) => (one.path < other.path ? -1 : 1))
}

/** Whether a file is one of these. A name that comes or goes is so as well where the disk may take the two for one: both of a file that is only spelled otherwise, or neither. */
export function areAmong(
  paths: Iterable<RelativePath>,
): (file: Pick<FileBetween, 'path' | 'from' | 'to'>) => boolean {
  const all = new Set(paths)
  const folded = new Set([...all].map(foldedPath))
  return ({ path, from, to }) =>
    all.has(path) || ((from === null || to === null) && folded.has(foldedPath(path)))
}

export const stateOf = (file: CheckpointFile | null): FileState => file?.state ?? null

export const MOST_BYTES = 512 * 1024 * 1024
export const CONTENT_AT_ONCE = 32 * 1024 * 1024
const FILES_AT_ONCE = 256

type WithStates = Readonly<{ states: readonly FileState[] }>
const asked = ({ states }: WithStates) => states.filter(state => state !== null)

/** As many as fit are read at once, and `use` is given each before the next are read. */
export async function eachContent<T extends WithStates>(
  checkpoints: Pick<Checkpoints, 'contents' | 'sizes'>,
  all: readonly T[],
  use: (one: T, contents: readonly (Uint8Array | null)[]) => Promise<boolean | void>,
): Promise<void> {
  const { sizes } = kept(await checkpoints.sizes(all.flatMap(asked)))
  const next = sizes[Symbol.iterator]()
  const sized = all.map(one => ({
    one,
    bytes: asked(one).reduce(sum => {
      const size = next.next().value ?? 0
      return size > MOST_BYTES ? sum : sum + size
    }, 0),
  }))
  for (let at = 0; at < sized.length;) {
    const some: T[] = []
    for (let bytes = 0; at < sized.length && some.length < FILES_AT_ONCE; at += 1) {
      bytes += sized[at]!.bytes
      if (some.length > 0 && bytes > CONTENT_AT_ONCE) break
      some.push(sized[at]!.one)
    }
    const { contents } = kept(await checkpoints.contents(some.flatMap(asked), MOST_BYTES))
    const read = contents[Symbol.iterator]()
    for (const one of some) {
      const given = one.states.map(state => (state === null ? null : (read.next().value ?? null)))
      if ((await use(one, given)) === false) return
    }
  }
}
