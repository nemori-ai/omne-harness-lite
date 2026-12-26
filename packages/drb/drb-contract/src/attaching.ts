import { ATTACHED_OTHERWISE, ONLY_A_PERSON } from './adjust-members.ts'
import type { PlacedChange, PlacedMember } from './change.ts'
import { placeOf, type AttachOperation, type Selecting } from './attached.ts'
import type { SelectedMember } from './attachment.ts'
import { markReadonly, readsOnly } from './directory.ts'
import {
  DRB_KIND,
  refusal,
  type Drb,
  type DrbId,
  type MemberId,
  type Refusal,
  type ResourceRef,
} from './values.ts'

export type Way = 'together' | 'copy'

export type Holding =
  | 'nothing'
  | 'resource'
  | 'own'
  | 'own-shared'
  | 'named'
  | 'named-shared'
  | 'of-another'

/** `make`: into a DRB of its own; `adjust`: into the one it selected; `ask`: the asker says which of the two. */
type How = 'make' | 'adjust' | 'ask'
const every = (how: How): Readonly<Record<AttachOperation['kind'], How>> => ({
  attach: how,
  detach: how,
  'make-main': how,
  replace: how,
  'set-readonly': how,
})
const HOW: Readonly<Record<Holding, Readonly<Record<AttachOperation['kind'], How>>>> = {
  nothing: every('make'),
  resource: every('make'),
  own: every('adjust'),
  'own-shared': { ...every('make'), attach: 'adjust' },
  named: every('adjust'),
  'named-shared': every('ask'),
  'of-another': every('make'),
}

export const askedOfOthers = (named: boolean, operation: AttachOperation['kind']): boolean =>
  named || HOW.own[operation] !== HOW['own-shared'][operation]

/** A member at the top of what is attached, with the places it gives: itself, or those a DRB in it brings. */
export type Entry = Readonly<{
  id: MemberId | null
  member: PlacedMember
  brings: readonly SelectedMember[]
}>

export type AttachRefusal = Refusal<
  | 'not-attached'
  | 'attached-otherwise'
  | 'inside-another'
  | 'no-directory'
  | 'only-a-person'
  | 'shared'
>
type Refused = Readonly<{ kind: 'refused'; refusal: AttachRefusal }>
export type Applied =
  | Readonly<{ kind: 'unchanged' }>
  | Readonly<{ kind: 'changed'; entries: readonly Entry[]; change: PlacedChange }>
  | Refused

const refuse = (refused: AttachRefusal): Refused => ({ kind: 'refused', refusal: refused })
export const NOT_ATTACHED = refusal(
  'not-attached',
  'that is not attached here',
  'read what is attached, and name one of those',
)
const NO_DIRECTORY = refusal('no-directory', 'that gives no directory', 'name one that does')
export const insideAnother = (drb: DrbId) =>
  refuse({
    ...refusal(
      'inside-another',
      `that comes from the DRB ${drb}, which is attached whole`,
      `change it in ${drb}`,
    ),
    detail: { drb },
  })
const OTHERWISE = refuse(ATTACHED_OTHERWISE)

const gives = (entry: Entry): boolean => entry.brings.length > 0

function heldAt(entries: readonly Entry[], what: ResourceRef): number | DrbId | null {
  const place = placeOf(what)
  const at = entries.findIndex(({ member }) => placeOf(member.ref) === place)
  if (at >= 0) return at
  for (const { brings } of entries)
    for (const each of brings)
      if (each.within !== null && placeOf(each.ref) === place) return each.within
  return null
}

function markOf(entries: readonly Entry[], what: ResourceRef): boolean {
  const place = placeOf(what)
  return entries.some(
    ({ member, brings }) =>
      (placeOf(member.ref) === place && readsOnly(member.ref)) ||
      brings.some(each => placeOf(each.ref) === place && readsOnly(each.ref)),
  )
}

/** Whether a resource may still be attached beside these: the same one is there once, marked one way. */
export function attachedAs(
  entries: readonly Entry[],
  what: ResourceRef,
): Readonly<{ kind: 'free' | 'unchanged' }> | Refused {
  if (heldAt(entries, what) === null) return { kind: 'free' }
  return markOf(entries, what) === readsOnly(what) ? { kind: 'unchanged' } : OTHERWISE
}

const changed = (entries: readonly Entry[], change: PlacedChange): Applied => ({
  kind: 'changed',
  entries,
  change,
})
const idsOf = (entries: readonly Entry[]) => entries.flatMap(({ id }) => (id === null ? [] : [id]))

type Unmarking = Readonly<{ ids: NonNullable<PlacedChange['readonly']>; entry: Entry }>
function marking(entry: Entry, readonly: boolean): Unmarking {
  const marked = markReadonly(entry.member.ref, readonly)
  return {
    ids: idsOf([entry]).map(id => ({ id, readonly })),
    entry: {
      ...entry,
      member: { ...entry.member, ref: marked },
      brings: entry.brings.map(each => ({ ...each, ref: marked })),
    },
  }
}

export function markIds(
  entries: readonly Entry[],
  what: ResourceRef,
): NonNullable<PlacedChange['readonly']> {
  const at = heldAt(entries, what)
  return typeof at === 'number' ? marking(entries[at]!, true).ids : []
}

function madeMain(entries: readonly Entry[], at: number, unmarks: boolean): Applied {
  const main = entries.findIndex(gives)
  const entry = entries[at]!
  if (!gives(entry)) return refuse(NO_DIRECTORY)
  const now = unmarks ? marking(entry, false) : { ids: [], entry }
  if (at === main && !unmarks) return { kind: 'unchanged' }
  const without = entries.filter(each => each !== entry)
  return changed(without.toSpliced(main, 0, now.entry), {
    ...(at === main ? {} : { move: idsOf([entry]).map(id => ({ id, to: main })) }),
    ...(unmarks ? { readonly: now.ids } : {}),
  })
}

function replaced(entries: readonly Entry[], added: Entry): Applied {
  const main = entries.findIndex(gives)
  if (main < 0) return changed([...entries, added], { add: [added.member] })
  const old = entries[main]!
  if (old.member.ref.kind === DRB_KIND) return insideAnother(old.member.ref.identity as DrbId)
  return changed(entries.with(main, added), {
    remove: idsOf([old]),
    add: [{ ...added.member, at: main }],
  })
}

function setReadonly(
  entries: readonly Entry[],
  at: number,
  readonly: boolean,
  person: boolean,
): Applied {
  const entry = entries[at]!
  const { ref } = entry.member
  if (ref.kind === DRB_KIND) return insideAnother(ref.identity as DrbId)
  if (!gives(entry)) return refuse(NO_DIRECTORY)
  if (readsOnly(ref) === readonly) return { kind: 'unchanged' }
  if (!readonly && !person) return refuse(ONLY_A_PERSON)
  const now = marking(entry, readonly)
  return changed(entries.with(at, now.entry), { readonly: now.ids })
}

/** What an operation does to the list of what is attached, wherever that is kept. `added` is what is attached or put in, checked already. Attaching what is there for reading only lets it be written when a person does it. */
export function applied(
  entries: readonly Entry[],
  operation: AttachOperation,
  added: Entry | null,
  person: boolean,
): Applied {
  const { what } = operation
  const at = heldAt(entries, what)
  if (at === null) {
    if (added === null) return refuse(NOT_ATTACHED)
    return operation.kind === 'attach'
      ? changed([...entries, added], { add: [added.member] })
      : replaced(entries, added)
  }
  const reads = markOf(entries, what)
  if (added !== null) {
    if (reads === readsOnly(what) && operation.kind === 'attach') return { kind: 'unchanged' }
    if (!reads && readsOnly(what)) return OTHERWISE
    if (reads && !readsOnly(what) && operation.kind === 'attach' && !person) return OTHERWISE
  }
  if (typeof at === 'string') return insideAnother(at)
  const entry = entries[at]!
  switch (operation.kind) {
    case 'detach':
      return changed(entries.toSpliced(at, 1), { remove: idsOf([entry]) })
    case 'attach':
      return setReadonly(entries, at, false, person)
    case 'set-readonly':
      return setReadonly(entries, at, operation.readonly, person)
    default:
      return madeMain(entries, at, added !== null && person && reads && !readsOnly(what))
  }
}

/** Where a changed list is kept: selected by itself when a consumer can hold it so, in the DRB there is, or in a new one only for this consumer. */
export type Keeping =
  | Readonly<{ kind: 'select'; to: Selecting }>
  | Readonly<{ kind: 'adjust' | 'make' }>

/** A DRB people put together stays what the consumer selects, whatever is left in it. */
const staysNamed = (holding: Holding, how: 'make' | 'adjust'): boolean =>
  how === 'adjust' && (holding === 'named' || holding === 'named-shared')

export function aloneIn(holding: Holding, how: 'make' | 'adjust', entries: readonly Entry[]) {
  const [only, ...rest] = entries
  if (staysNamed(holding, how) || only === undefined || rest.length > 0) return null
  const { ref } = only.member
  return ref.kind === DRB_KIND || readsOnly(ref) ? null : ref
}

export function howOf(
  holding: Holding,
  operation: AttachOperation['kind'],
  way: Way | null,
  sessions: readonly string[],
): 'make' | 'adjust' | Refused {
  const how = HOW[holding][operation]
  if (holding === 'named' && way === 'copy') return 'make'
  if (how !== 'ask') return how
  if (way !== null) return way === 'together' ? 'adjust' : 'make'
  return refuse({
    ...refusal(
      'shared',
      `${String(sessions.length)} other sessions work with this DRB too`,
      'say which: together changes it for all of them, copy makes one of your own from it and changes that',
    ),
    detail: { ways: ['together', 'copy'], sessions },
  })
}

export function keepingOf(
  holding: Holding,
  how: 'make' | 'adjust',
  entries: readonly Entry[],
  selectable: ResourceRef | null,
): Keeping {
  if (staysNamed(holding, how)) return { kind: 'adjust' }
  if (entries.length === 0) return { kind: 'select', to: { kind: 'emptied' } }
  if (selectable !== null) return { kind: 'select', to: { kind: 'resource', ref: selectable } }
  return { kind: how }
}

export function holdingOf(consumer: string, drb: Drb | undefined, others: number): Holding {
  if (drb === undefined || drb.life.state !== 'open') return 'nothing'
  const { onlyFor } = drb.definition
  if (onlyFor !== undefined && onlyFor !== consumer) return 'of-another'
  const whose = onlyFor === undefined ? 'named' : 'own'
  return others === 0 ? whose : `${whose}-shared`
}
