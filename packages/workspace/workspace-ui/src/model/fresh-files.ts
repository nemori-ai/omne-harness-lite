import type { WorkspaceRecordedChangeBody } from '@omne-harness/workspace-protocol'
import { isIn, movedTo } from './change-names.ts'
import { SELF } from './words.ts'

/** `position`: of the latest change by another. `version`: what the file became with the latest one by anybody.
 * `isNew`: its mark was not drawn yet. */
export type Fresh = Readonly<{ position: number; version: string | null; isNew: boolean }>

/** What others changed and this person has not looked at here. */
export type FreshFiles = ReadonlyMap<string, Fresh>

export const FRESH_KEPT = 1_000

type Change = WorkspaceRecordedChangeBody

const isOwn = ({ by }: Change): boolean => by.kind === 'named' && by.name === SELF

/** The same map when there is nothing to leave out. */
export function freshWithout(
  fresh: FreshFiles,
  isOut: (path: string, was: Fresh) => boolean,
): FreshFiles {
  const left = [...fresh].filter(([path, was]) => !isOut(path, was))
  return left.length === fresh.size ? fresh : new Map(left)
}

/** What is fresh after these changes, told in their order. With more than are kept, those changed first are dropped. */
export function freshAfter(fresh: FreshFiles, changes: readonly Change[]): FreshFiles {
  if (changes.length === 0) return fresh
  let now = new Map(fresh)
  for (const change of changes)
    for (const file of change.files) {
      if (file.kind === 'moved')
        now = new Map(
          [...now].map(([path, at]) => [
            movedTo(path, { from: file.from, to: file.path }) ?? path,
            at,
          ]),
        )
      else if (file.kind === 'removed')
        now = new Map(freshWithout(now, path => isIn(path, file.path)))
      if (file.kind === 'removed') continue
      const was = now.get(file.path)
      const mark = isOwn(change) ? was : { position: change.position, isNew: true }
      const version = file.kind === 'written' ? file.version : (was?.version ?? null)
      if (mark !== undefined) now.set(file.path, { ...mark, version })
    }
  return now.size <= FRESH_KEPT
    ? now
    : new Map([...now].toSorted(([, a], [, b]) => a.position - b.position).slice(-FRESH_KEPT))
}
