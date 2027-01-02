import type { Member, MemberId, ResourceRef, Role, SleepPolicy } from './values.ts'

/** A directory as it was told, with or without a separator at its end. */
export const isSameDirectory = (told: string, name: string): boolean =>
  name === told || name.replace(/(?<=.)[/\\]+$/u, '') === told

export type Change = Readonly<{
  title?: string
  purpose?: string
  scope?: string
  sleep?: SleepPolicy
  remove?: readonly MemberId[]
  add?: readonly Readonly<{ ref: ResourceRef; role: Role; at?: number }>[]
  move?: readonly Readonly<{ id: MemberId; to: number }>[]
  roles?: readonly Readonly<{ id: MemberId; role: Role }>[]
  readonly?: readonly Readonly<{ id: MemberId; readonly: boolean }>[]
}>

export type NamedChange = Omit<Change, 'remove' | 'move' | 'roles' | 'readonly'> &
  Readonly<{
    remove?: readonly string[]
    move?: readonly Readonly<{ id: string; to: number }>[]
    roles?: readonly Readonly<{ id: string; role: Role }>[]
    readonly?: readonly Readonly<{ id: string; readonly: boolean }>[]
  }>

/** The names a change calls members by that are there already. */
export const namesIn = ({ remove = [], move = [], roles = [], readonly = [] }: NamedChange) => [
  ...remove,
  ...[...move, ...roles, ...readonly].map(({ id }) => id),
]

/** A directory a member gives now. */
export type GivenBy = Readonly<{ id: MemberId; directory: string }>

/** The change by the ids of these members. A name is an id, the role of exactly one, or a directory exactly one gives; any other stays as it is: it is no member. */
export function changeById(
  members: readonly Member[],
  change: NamedChange,
  given: readonly GivenBy[] = [],
): Change {
  const idOf = (name: string): MemberId => {
    if (members.some(({ id }) => id === name)) return name as MemberId
    const roles = members.filter(({ role }) => role.name === name)
    const there = given.filter(({ directory }) => isSameDirectory(directory, name))
    const [only, ...more] = new Set((roles.length > 0 ? roles : there).map(({ id }) => id))
    return only === undefined || more.length > 0 ? (name as MemberId) : only
  }
  const { remove, move, roles, readonly, ...rest } = change
  return {
    ...rest,
    ...(remove === undefined ? {} : { remove: remove.map(idOf) }),
    ...(move === undefined ? {} : { move: move.map(each => ({ ...each, id: idOf(each.id) })) }),
    ...(roles === undefined ? {} : { roles: roles.map(each => ({ ...each, id: idOf(each.id) })) }),
    ...(readonly === undefined
      ? {}
      : { readonly: readonly.map(each => ({ ...each, id: idOf(each.id) })) }),
  }
}

/** A member as it is written down: with what its kind says of it at that moment. */
export type Placed<T> = T & Readonly<{ directory?: true; bars?: true }>
export type PlacedMember = Placed<Readonly<{ ref: ResourceRef; role: Role }>>
export type PlacedChange = Omit<Change, 'add'> &
  Readonly<{ add?: readonly Placed<NonNullable<Change['add']>[number]>[] }>
