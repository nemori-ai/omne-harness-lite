import type { KeptItem } from './place-memory.ts'
import type { AttachedPlace } from './session-resources.ts'
import type { SelectedResource, WorkspaceTarget } from './workspace-selection.ts'

export type AttachedRef = Readonly<{ kind: string; identity: string }>
export type AttachedSeen = Readonly<{ kind: string }>

/** A workspace attached to a session, the main one first. `key`: the same whether or not it is marked. `readonly`: it is marked so. `writable`: something in it may be written now. `brought`: the DRB inside that alone changes it. `at`: null when it is no workspace. */
export type PlaceHere = Readonly<{
  key: string
  ref: AttachedRef
  at: (WorkspaceTarget & Readonly<{ subdirectory: string | null }>) | null
  name: string
  readonly: boolean
  writable: boolean
  brought: Readonly<{ drb: string; title: string }> | null
  standing: AttachedPlace['standing']
}>
/** One mark that keeps the session from writing. `attached`: false when its place is not attached any more, and it still counts. `ref`: the place a person says may be written to let go of it; null when only its mark names it. */
export type HeldHere = Readonly<{
  mark: string
  name: string
  directories: readonly string[]
  attached: boolean
  ref: AttachedRef | null
  why: string | null
  instead: string | null
}>
export type AttachedHere = Readonly<{
  seen: AttachedSeen
  drb: Readonly<{ drb: string; title: string; named: boolean }> | null
  places: readonly PlaceHere[]
  held: readonly HeldHere[]
}>

type OnPlace = Readonly<{ place: Pick<PlaceHere, 'key' | 'ref'> }>
export type PlaceChange =
  | Readonly<{ kind: 'attach' | 'replace'; resource: SelectedResource }>
  | (Readonly<{ kind: 'detach' | 'make-main' }> & OnPlace)
  | (Readonly<{ kind: 'set-read-only'; readonly: boolean }> & OnPlace)
export type ChangeWay = 'together' | 'copy'

export type ChangeAsked = Readonly<{
  request: string
  seen: AttachedSeen
  change: PlaceChange
  way: ChangeWay | null
  frees: readonly string[]
}>
type Now = Readonly<{ here?: AttachedHere }>
export type StillKept = Readonly<{
  place: string
  marked: string
  why: string | null
  instead: string | null
}>
/** `unfinished`: what is not done yet in what was taken away, in its own words. `still`: what the person let be written and still is not. After `unknown`, the same asked again tells what came of it. `here`: what is attached now, where the answer told it. */
export type ChangeAnswer =
  | (Readonly<{ kind: 'done'; unfinished: readonly string[]; still: readonly StillKept[] }> & Now)
  | (Readonly<{ kind: 'changed' }> & Now)
  | (Readonly<{ kind: 'shared'; sessions: readonly string[] }> & Now)
  | Readonly<{ kind: 'unknown' }>
  | Readonly<{ kind: 'refused'; text: string }>

export type PlaceRefusal = Readonly<{ at: number; reason: string; untold: boolean }>
/** What keeps several together for a session about to be made. `refused`: nothing was made, and why; `places`: each that is to blame, 0 the main one, `untold` when it could not be told whether it can be used. After `unknown`, the same asked again tells. */
export type Together =
  | Readonly<{ kind: 'ready'; drb: string }>
  | Readonly<{ kind: 'refused'; places: readonly PlaceRefusal[]; text: string }>
  | Readonly<{ kind: 'unknown' }>

export interface AttachedSource {
  read(
    tenant: string,
    session: string,
  ): Promise<
    | Readonly<{ kind: 'read'; here: AttachedHere }>
    | Readonly<{ kind: 'unreadable'; reason: string }>
  >
  change(tenant: string, session: string, asked: ChangeAsked): Promise<ChangeAnswer>
  /** Keeps these together for the session `createCallId` is about to make, the first as its main one; the same asked again answers the same. */
  forNew?(tenant: string, createCallId: string, items: readonly KeptItem[]): Promise<Together>
  watch(tenant: string, listener: () => void): () => void
  /** False once it is known that the server takes only one place for a session. */
  several?(): boolean
}

export function placeOfPick(
  { places }: Pick<AttachedHere, 'places'>,
  resource: SelectedResource | null,
): PlaceHere | undefined {
  if (resource?.kind !== 'workspace') return undefined
  return places.find(
    ({ at }) =>
      at !== null &&
      at.workspace === resource.workspace &&
      at.instance === resource.instance &&
      at.subdirectory === null,
  )
}

export function letsWrite(change: PlaceChange): boolean {
  if (change.kind === 'set-read-only') return !change.readonly
  return change.kind !== 'make-main'
}

export type LinePlace = Readonly<{ key: string; name: string; readonly: boolean; coming?: true }>
const drawn = ({ key, name, writable }: PlaceHere): LinePlace => ({
  key,
  name,
  readonly: !writable,
})

export const asItStands = ({ places }: Pick<AttachedHere, 'places'>): readonly LinePlace[] =>
  places.map(drawn)

export function ahead(
  here: Pick<AttachedHere, 'places'>,
  change: PlaceChange | Readonly<{ kind: 'attach' | 'replace'; resource: null }>,
  name: string,
): readonly LinePlace[] {
  const { places } = here
  const all = places.map(drawn)
  const coming = { key: 'coming', name, readonly: false, coming: true } as const
  if ('resource' in change) {
    const there = placeOfPick(here, change.resource)
    if (change.kind === 'attach') return there === undefined ? [...all, coming] : all
    const others = there === undefined ? all.slice(1) : all.filter(each => each.key !== there.key)
    return [coming, ...others]
  }
  const at = places.findIndex(({ key }) => key === change.place.key)
  const own = all[at]
  if (own === undefined) return all
  const others = all.toSpliced(at, 1)
  switch (change.kind) {
    case 'detach':
      return others
    case 'make-main':
      return [{ ...own, coming: true }, ...others]
    case 'set-read-only':
      return all.with(at, { ...own, readonly: change.readonly, coming: true })
  }
}

export function isDone(here: AttachedHere, change: PlaceChange): boolean {
  const { places, drb } = here
  if ('resource' in change) {
    const { resource } = change
    if (resource.kind === 'drb')
      return (
        drb?.drb === resource.drb || places.some(({ brought }) => brought?.drb === resource.drb)
      )
    const there = placeOfPick(here, resource)
    return there !== undefined && (change.kind === 'attach' ? !there.readonly : there === places[0])
  }
  const place = places.find(({ key }) => key === change.place.key)
  switch (change.kind) {
    case 'detach':
      return place === undefined
    case 'make-main':
      return place !== undefined && place === places[0]
    case 'set-read-only':
      return place?.readonly === change.readonly
  }
}
