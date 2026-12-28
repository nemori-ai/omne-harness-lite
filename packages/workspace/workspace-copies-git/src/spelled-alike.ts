import { foldedPath } from '@omne-harness/workspace-contract'
import { withFiles } from './index-entries.ts'
import type { Change, Sides } from './judged-here.ts'
import { commitOf, type PrivateRepository } from './private-repository.ts'

type Changes = ReadonlyMap<string, Change>

/** By the name in the base, how the side spells it. */
function respelledIn(changes: Changes): ReadonlyMap<string, string> {
  const added = new Map<string, string>()
  for (const [path, { from }] of changes) if (from === null) added.set(foldedPath(path), path)
  const found = new Map<string, string>()
  for (const [path, { to }] of changes) {
    const now = to === null ? added.get(foldedPath(path)) : undefined
    if (now !== undefined) found.set(path, now)
  }
  return found
}

/** A name that a side only spells otherwise is one file of all three, spelled as on that side: on the right, if on both. Where another side has none of it, it is no such file: half way through spelling it otherwise there is none for an instant. Null: there is none. */
export async function spelledAlike(
  repository: PrivateRepository,
  { base, left, right }: Sides,
  mine: Changes,
  theirs: Changes,
): Promise<Sides | null> {
  const [inLeft, inRight] = [respelledIn(mine), respelledIn(theirs)]
  const spelled = new Map([...inLeft, ...inRight])
  const isItsOwn = (changes: Changes, own: ReadonlyMap<string, string>, was: string, now: string) =>
    changes.get(now)?.from === null && own.get(was) !== now
  const isGone = (changes: Changes, own: ReadonlyMap<string, string>, was: string) =>
    changes.get(was)?.to === null && !own.has(was)
  for (const [was, now] of spelled) {
    const isApart = isItsOwn(mine, inLeft, was, now) || isItsOwn(theirs, inRight, was, now)
    if (isApart || isGone(mine, inLeft, was) || isGone(theirs, inRight, was)) spelled.delete(was)
  }
  if (spelled.size === 0) return null

  const as = async (side: Sides['base'], changes: Changes, own: ReadonlyMap<string, string>) => {
    const files = [...spelled].flatMap(([was, now]) => {
      const here = own.get(was) ?? was
      if (here === now) return []
      const change = changes.get(here)
      const { from } = (mine.get(was) ?? theirs.get(was))!
      const state = change === undefined ? from : change.to
      return state === null
        ? []
        : [
            { path: here, state: null },
            { path: now, state },
          ]
    })
    return files.length === 0
      ? side
      : commitOf(repository, await withFiles(repository, side, files))
  }
  const none = new Map<string, never>()
  const [one, two, three] = [
    await as(base, none, none),
    await as(left, mine, inLeft),
    await as(right, theirs, inRight),
  ]
  return { base: one, left: two, right: three }
}
