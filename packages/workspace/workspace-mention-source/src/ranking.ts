import type { MentionThing } from '@omne-harness/session-contract'
import { type NameMatched } from '@omne-harness/text-search'
import type { RelativePath } from '@omne-harness/workspace-contract'

export type Candidate = Readonly<{
  root: number
  /** Null for the workspace itself. */
  path: RelativePath | null
  kind: 'file' | 'directory' | 'link'
  name: string
  matched: NameMatched
}>
export type Key = readonly (string | number)[]

const RANKS: Readonly<Record<NameMatched, number>> = { 'name-start': 0, name: 1, path: 2 }
const NOT_RECENT = Number.MAX_SAFE_INTEGER

/** By how it matches, then the latest, then the shortest name and way to it. No two have the same key. */
export const keyOf = (
  { root, path, name, matched }: Candidate,
  recent: number | undefined,
): Key => [RANKS[matched], recent ?? NOT_RECENT, name.length, path?.length ?? 0, path ?? '', root]

export function compared(one: Key, other: Key): number {
  for (const [at, left] of one.entries()) {
    const right = other[at]
    if (right === undefined || typeof left !== typeof right) return 1
    if (left !== right) return left < right ? -1 : 1
  }
  return 0
}

type Placed<T> = Readonly<{ key: Key; value: T }>
const SPARE = 2_000

/** Keeps the first so many of any number of things. */
export function firstOf<T>(most: number) {
  let kept: Placed<T>[] = []
  let last: Key | null = null
  const cut = (): void => {
    kept = kept.toSorted((one, other) => compared(one.key, other.key)).slice(0, most)
    last = kept.length === most ? kept[most - 1]!.key : null
  }
  return {
    add(key: Key, value: T): void {
      if (last !== null && compared(key, last) >= 0) return
      kept.push({ key, value })
      if (kept.length >= most + SPARE) cut()
    },
    all(): readonly Placed<T>[] {
      cut()
      return kept
    },
  }
}

export const without = (
  things: readonly MentionThing[],
  told: ReadonlySet<string>,
): readonly MentionThing[] => things.filter(({ identity }) => !told.has(identity))
