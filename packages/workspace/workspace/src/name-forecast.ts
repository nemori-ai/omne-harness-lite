import {
  FILE_PAGES,
  type RelativePath,
  type WorkspaceContents,
} from '@omne-harness/workspace-contract'
import type { Held } from './name-reading.ts'
import { seenFrom, type NameTree } from './name-tree.ts'

/** From this part of all the room on it is worth asking how much is still to come. */
const ASKED_FROM = 1 / 4
const OUTGROWN = 2

/** Whether names read in their order will take far more room than there is, by how many of the entries at the top are behind. */
export function createForecast({
  contents,
  mostBytes,
}: Readonly<{ contents: Pick<WorkspaceContents, 'list'>; mostBytes: number }>) {
  const tops = new WeakMap<NameTree, readonly string[] | null>()

  async function topOf({ root, start }: Held): Promise<readonly string[] | null> {
    const listed = await contents.list({ ...root, path: start }, { limit: FILE_PAGES.entries })
    if (listed.kind !== 'read' || listed.value.next !== null) return null
    return listed.value.entries.flatMap(({ name, ignored }) => (ignored ? [] : [name]))
  }

  return async (index: Held, tree: NameTree): Promise<boolean> => {
    if (tree.bytes < mostBytes * ASKED_FROM) return false
    if (!tops.has(tree)) tops.set(tree, await topOf(index))
    const names = tops.get(tree)
    const last = tree.last === null ? null : seenFrom(index.start, tree.last as RelativePath)
    const [at = ''] = last?.split('/') ?? []
    if (names == null || at === '') return false
    const behind = names.filter(name => name <= at).length
    return behind > 0 && (tree.bytes / behind) * names.length > mostBytes * OUTGROWN
  }
}
