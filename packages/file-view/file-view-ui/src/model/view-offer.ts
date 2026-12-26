import { candidatesOf, type OfferedView } from '@omne-harness/file-view-contract'
import type { ChoiceConflict, Choices, NotDrawn, PutBy } from '@omne-harness/shell-contract'
import type { ShellService } from '@omne-harness/shell-contract/cordis'
import type { ReactNode } from 'react'
import { fileViews, type FileView, type FileViewGiven, type FileViewSays } from '../view-point.ts'

/** Where the ways to draw a file are had from. */
export type ViewOffer = Readonly<{
  watch: (listener: () => void) => () => void
  /** The same answer until something in it changed. */
  on: (keys: readonly string[]) => Choices<FileViewGiven, FileViewSays>
  draw: (
    view: WayToDraw,
    given: FileViewGiven,
    otherwise: (why: NotDrawn | null) => ReactNode,
  ) => ReactNode
}>

export type WayToDraw = OfferedView & Readonly<{ title: string; item: FileView }>

export type Offered = Readonly<{
  ways: readonly WayToDraw[]
  conflicts: readonly ChoiceConflict[]
  /** Why the ways cannot be read now. */
  unread: string | null
}>

const partyOf = (by: PutBy): string => (by.kind === 'official' ? 'official' : `plugin:${by.name}`)

export function offeredOf(
  read: Choices<FileViewGiven, FileViewSays>,
  keys: readonly string[],
): Offered {
  if (read.kind === 'unavailable') return { ways: [], conflicts: [], unread: read.reason }
  const offered = read.choices.map(({ key, id, title, by, item }) => ({
    key,
    id,
    title,
    item,
    by: partyOf(by),
    official: by.kind === 'official',
    spare: item.spare === true,
  }))
  return { ways: candidatesOf(offered, keys), conflicts: read.conflicts, unread: null }
}

export const offerOf = (shell: ShellService): ViewOffer => ({
  watch: listener => shell.watchChanges(listener),
  on: keys => fileViews.choices(shell, keys),
  draw: ({ key, id }, given, otherwise) => fileViews.draw(shell, { key, id }, given, otherwise),
})

export type PlacedViews = Readonly<{ keys: readonly string[]; view: FileView }>

/** The views the application brings, for a place with no shell to put them on. */
export function offerOnly(placed: readonly PlacedViews[]): ViewOffer {
  const known = new Map<string, Choices<FileViewGiven, FileViewSays>>()
  const read = (keys: readonly string[]): Choices<FileViewGiven, FileViewSays> => ({
    kind: 'read',
    conflicts: [],
    choices: keys.flatMap(key =>
      placed
        .filter(each => each.keys.includes(key))
        .map(({ view }) => ({
          key,
          id: view.id,
          title: view.title,
          by: { kind: 'official' } as const,
          item: view,
        })),
    ),
  })
  return {
    watch: () => () => undefined,
    on: keys => {
      const asked = keys.join('\n')
      const held = known.get(asked) ?? read(keys)
      known.set(asked, held)
      return held
    },
    draw: ({ item }, given, otherwise) =>
      item.render({ scope: undefined, subject: given, generic: () => otherwise(null) }),
  }
}
