import type { Member, MemberId, ResourceRef, Role, SleepPolicy } from './values.ts'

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

/** The change by the ids of these members. A name that is no id, and the role of none or of several, stays as it is: it is no member. */
export function changeById(members: readonly Member[], change: NamedChange): Change {
  const idOf = (name: string): MemberId => {
    if (members.some(({ id }) => id === name)) return name as MemberId
    const [only, ...more] = members.filter(({ role }) => role.name === name)
    return only === undefined || more.length > 0 ? (name as MemberId) : only.id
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
