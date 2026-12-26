import {
  DEFINITION_LIMITS,
  refusal,
  type Actor,
  type Definition,
  type Drb,
  type Naming,
  type Refusal,
} from './values.ts'

export const namingOf = ({ title, onlyFor }: Naming): Naming =>
  onlyFor === undefined ? { title } : { title: '', onlyFor }

/** What a DRB is shown as: its title, or the roles of its members put together anew each time; what is too long to show is counted. */
export function titleOf({ title, onlyFor, members }: Naming & Pick<Definition, 'members'>): string {
  if (onlyFor === undefined) return title
  const names = members.map(member => member.role.name)
  const shown = names.filter(
    (_name, at) => at === 0 || names.slice(0, at + 1).join('、').length <= DEFINITION_LIMITS.title,
  )
  const left = names.length - shown.length
  return left === 0 ? shown.join('、') : `${shown.join('、')}，还有 ${String(left)} 样`
}

export const UNNAMED_MEMBER = refusal(
  'unnamed-member',
  'a DRB that is only for one session cannot be a member of another',
  'give it a title first (adjust with title), or hold its members one by one',
)

/** Why this actor may not change a DRB in use: one only for one consumer is left to that consumer and to people. Null when it may, and for a DRB that is not in use: its standing answers. */
export function barredFrom(drb: Drb | undefined, by: Actor): Refusal<'only-for-another'> | null {
  const onlyFor = drb?.life.state === 'open' ? drb.definition.onlyFor : undefined
  if (onlyFor === undefined || by.kind !== 'agent' || by.consumer === onlyFor) return null
  return refusal(
    'only-for-another',
    'this DRB is only for another session; only a person and the agent of that session change it',
    'derive makes one of your own from it',
  )
}
