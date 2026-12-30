import {
  PERMISSION_TARGET_LIMITS,
  type PermissionDefinition,
  type PermissionRule,
} from './schema.ts'

type Targets = NonNullable<PermissionRule['targets']>

function withTargets(rule: PermissionRule, targets: Targets): PermissionRule {
  const { targets: _replaced, ...rest } = rule
  return targets.length === 0 ? rest : { ...rest, targets }
}

const NOTHING_SET: PermissionRule = { pick: null, allowedSet: null }

const leftOf = (rule: PermissionRule): PermissionRule | null =>
  rule.pick === null && rule.allowedSet === null && rule.targets === undefined ? null : rule

/** A tenant's value with a pick set, for the whole item or for one target; undefined when a new target passes the limit. */
export function withPick(
  rule: PermissionRule | null,
  pick: string,
  target?: string,
): PermissionRule | undefined {
  const base = rule ?? NOTHING_SET
  if (target === undefined) return { ...base, pick }
  const targets = base.targets ?? []
  if (targets.some(entry => entry.target === target))
    return withTargets(
      base,
      targets.map(entry => (entry.target === target ? { target, pick } : entry)),
    )
  return targets.length >= PERMISSION_TARGET_LIMITS.perRule
    ? undefined
    : withTargets(base, [...targets, { target, pick }])
}

/** A tenant's value with a pick cleared, of the whole item or of one target; null when nothing is left. */
export function withoutPick(rule: PermissionRule | null, target?: string): PermissionRule | null {
  if (rule === null) return null
  if (target === undefined) return leftOf({ ...rule, pick: null })
  return leftOf(
    withTargets(
      rule,
      (rule.targets ?? []).filter(entry => entry.target !== target),
    ),
  )
}

/** Whether `after` differs from `before` only by picks that now permit nothing. */
export function onlyProhibits(
  before: PermissionRule | null,
  after: PermissionRule,
  { values }: Pick<PermissionDefinition, 'values'>,
): boolean {
  const was = before ?? NOTHING_SET
  const prohibits = (pick: string | null | undefined) =>
    values.some(value => value.id === pick && !value.permitsOperation) &&
    (after.allowedSet?.some(value => value === pick) ?? true)
  const isKept = (then: string | null | undefined, now: string | null | undefined) =>
    then === now || prohibits(now)
  const pickOf = (rule: PermissionRule, target: string) =>
    rule.targets?.find(entry => entry.target === target)?.pick
  const targets = [...(was.targets ?? []), ...(after.targets ?? [])].map(entry => entry.target)
  return (
    JSON.stringify(was.allowedSet) === JSON.stringify(after.allowedSet) &&
    isKept(was.pick, after.pick) &&
    targets.every(target => isKept(pickOf(was, target), pickOf(after, target)))
  )
}
