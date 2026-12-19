import { PERMISSION_TARGET_LIMITS, type PermissionRule } from './schema.ts'

type Targets = NonNullable<PermissionRule['targets']>

function withTargets(rule: PermissionRule, targets: Targets): PermissionRule {
  const { targets: _replaced, ...rest } = rule
  return targets.length === 0 ? rest : { ...rest, targets }
}

const leftOf = (rule: PermissionRule): PermissionRule | null =>
  rule.pick === null && rule.allowedSet === null && rule.targets === undefined ? null : rule

/** A tenant's value with a pick set, for the whole item or for one target; undefined when a new target passes the limit. */
export function withPick(
  rule: PermissionRule | null,
  pick: string,
  target?: string,
): PermissionRule | undefined {
  const base = rule ?? { pick: null, allowedSet: null }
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
