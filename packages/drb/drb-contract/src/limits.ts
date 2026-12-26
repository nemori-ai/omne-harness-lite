import {
  DEFINITION_LIMITS,
  MEMBER_LIMIT,
  refusal,
  type Refusal,
  type ResourceRef,
  type Role,
  type SleepPolicy,
} from './values.ts'

export type Described = Readonly<{
  title: string
  onlyFor?: string | undefined
  purpose: string
  scope: string
  members: readonly Readonly<{ ref: ResourceRef; role: Role }>[]
  kept?: readonly Readonly<{ role: Role }>[]
  sleep: SleepPolicy
}>
export type LimitRefusal = Refusal<'too-many-members' | 'too-long' | 'empty' | 'out-of-range'>

const long = (what: string, given: number, most: number, next: string): LimitRefusal =>
  refusal(
    'too-long',
    `${what} has ${String(given)} characters; it holds at most ${String(most)}`,
    next,
  )
const DETAIL = 'say it shorter; the detail belongs in a member, a file of one, or a remark'

function memberProblem(
  { ref, role }: Described['members'][number],
  at: number,
): LimitRefusal | null {
  const who = `member ${String(at + 1)}`
  const L = DEFINITION_LIMITS
  if (role.name === '')
    return refusal('empty', `the role name of ${who} is empty`, 'name what it is for in this DRB')
  if (role.name.length > L.roleName)
    return long(
      `the role name of ${who}`,
      role.name.length,
      L.roleName,
      'give it a short name; the purpose of the role says the rest',
    )
  if (role.purpose.length > L.rolePurpose)
    return long(`the role purpose of ${who}`, role.purpose.length, L.rolePurpose, DETAIL)
  if (ref.identity === '')
    return refusal(
      'empty',
      `the identity of ${who} is empty`,
      'help create shows how a member of each kind is written',
    )
  if (ref.identity.length > L.identity)
    return long(
      `the identity of ${who}`,
      ref.identity.length,
      L.identity,
      'help create shows how a member of each kind is written',
    )
  return null
}

function tooMany(members: number, kept: NonNullable<Described['kept']>): LimitRefusal {
  const most = `a DRB holds at most ${String(MEMBER_LIMIT)} members; this would be`
  if (kept.length === 0)
    return refusal(
      'too-many-members',
      `${most} ${String(members)}`,
      'put some of them into a DRB of their own and hold that DRB as one member',
    )
  const names = kept.map(({ role }) => role.name).join(', ')
  return refusal(
    'too-many-members',
    `${most} ${String(members)}, and ${String(kept.length)} taken away that still keep something from being written: ${names}`,
    'ask a person to take those away for good, or attach fewer',
  )
}

/** Why a definition does not fit: the limit, what was given and what to do next. Null when it fits. The tool, the protocol and a program all get this one answer, before anything is kept. */
export function definitionProblem(described: Described): LimitRefusal | null {
  const { title, onlyFor, purpose, scope, members, kept = [], sleep } = described
  const L = DEFINITION_LIMITS
  if (title === '' && onlyFor === undefined)
    return refusal(
      'empty',
      'the title is empty',
      `give it a title of 1 to ${String(L.title)} characters`,
    )
  if (title.length > L.title)
    return long(
      'the title',
      title.length,
      L.title,
      'shorten the title; what does not fit goes in the purpose',
    )
  if (purpose.length > L.purpose) return long('the purpose', purpose.length, L.purpose, DETAIL)
  if (scope.length > L.scope) return long('the scope', scope.length, L.scope, DETAIL)
  if (members.length + kept.length > MEMBER_LIMIT) return tooMany(members.length, kept)
  for (const [at, member] of members.entries()) {
    const problem = memberProblem(member, at)
    if (problem !== null) return problem
  }
  if (sleep.kind === 'never' && sleep.reason.length > L.neverReason)
    return long(
      'the reason not to sleep',
      sleep.reason.length,
      L.neverReason,
      'say why in one sentence',
    )
  const minutes = sleep.kind === 'idle' ? sleep.afterMinutes : 1
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > L.idleMinutes)
    return refusal(
      'out-of-range',
      `afterMinutes is ${String(minutes)}; it is a whole number from 1 to ${String(L.idleMinutes)} (a year)`,
      'give the minutes of idleness after which it sleeps, or declare that it never sleeps and why',
    )
  return null
}

/** A read asked for one item beyond its limit: what fits, and whether more is there. */
export function pageOf<T>(
  read: readonly T[],
  limit: number,
): Readonly<{ items: readonly T[]; more: boolean }> {
  return { items: read.slice(0, limit), more: read.length > limit }
}
