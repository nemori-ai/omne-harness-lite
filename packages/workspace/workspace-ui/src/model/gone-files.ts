import { pathBelow, stepTo } from './file-identity.ts'
import type { FileReads } from './file-reads.ts'
import type { FreshMarks } from './fresh-marks.ts'
import type { WatchedInstance } from './file-watch.ts'

export type ReadThrough = Readonly<{
  at: WatchedInstance
  path: string
  /** Of all that is in it. */
  names: readonly string[]
}>

/** What a command removed or moved is in no record, and would be fresh for ever: it is let go once the directory that
 *  had it was read through without it. A change not heard of yet may tell where it went, so that is asked first. */
export async function letGoneGo(
  { reads, fresh }: Readonly<{ reads: Pick<FileReads, 'look'>; fresh: FreshMarks }>,
  { at, path, names }: ReadThrough,
): Promise<void> {
  const settled = new Set(names.map(name => pathBelow(path, name)))
  const nextMissing = () =>
    [...fresh.of(at).keys()]
      .filter(each => each.startsWith(pathBelow(path, '')))
      .map(each => stepTo(each, path))
      .find(each => !settled.has(each))
  if (nextMissing() === undefined) return
  await fresh.readOn(at)
  for (let missing = nextMissing(); missing !== undefined; missing = nextMissing()) {
    settled.add(missing)
    const file = { at, path: missing }
    if ((await reads.look(file)).kind === 'gone') fresh.gone(file)
  }
}
