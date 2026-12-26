import { changeMembers, type MembersRefusal } from './adjust-members.ts'
import type { PlacedChange } from './change.ts'
import type { Tenant } from './graph.ts'
import { admit, standingOf } from './lifecycle.ts'
import { definitionProblem, type LimitRefusal } from './limits.ts'
import { namingOf } from './naming.ts'
import {
  refusal,
  type Actor,
  type Definition,
  type Drb,
  type DrbId,
  type MemberId,
  type Refusal,
} from './values.ts'

export type AdjustRefusal =
  | Refusal<'not-found' | 'released' | 'stale-revision' | 'only-for-another'>
  | MembersRefusal
  | LimitRefusal
export type AdjustResult =
  | Readonly<{ kind: 'adjusted'; drb: Drb; added: readonly MemberId[]; touchesGraph: boolean }>
  | Readonly<{
      kind: 'refused'
      refusal: AdjustRefusal
      current?: number
      through?: readonly DrbId[]
    }>

const refuse = (
  refused: AdjustRefusal,
  more: Readonly<{ current?: number }> = {},
): AdjustResult => ({
  kind: 'refused',
  refusal: refused,
  ...more,
})

/** One adjustment of a DRB in use, at the revision the caller read: the revision goes up by exactly one. What an agent takes away and still keeps something from being written stays beside the members; only a person lets it be written again. */
export function decideAdjust(
  tenant: Tenant,
  id: DrbId,
  expected: number,
  change: PlacedChange,
  by: Actor,
  now: Drb['updatedAt'],
): AdjustResult {
  const drb = tenant.get(id)
  const admission = admit('adjust', standingOf(drb))
  if (admission.kind === 'refused') return refuse(admission.refusal)
  const { definition } = drb as Drb
  if (definition.revision !== expected)
    return refuse(
      refusal(
        'stale-revision',
        `this DRB is at revision ${String(definition.revision)}`,
        'show reads it again',
      ),
      { current: definition.revision },
    )
  const revision = definition.revision + 1
  const changed = changeMembers(tenant, drb as Drb, change, by, revision)
  if (changed.kind === 'refused') return changed
  const { members, kept, minted, added, touchesGraph } = changed
  const naming = change.title === undefined ? namingOf(definition) : { title: change.title }
  const next: Definition = {
    ...naming,
    revision,
    purpose: change.purpose ?? definition.purpose,
    scope: change.scope ?? definition.scope,
    members,
    ...(kept.length === 0 ? {} : { kept }),
    sleep: change.sleep ?? definition.sleep,
  }
  const unfit = definitionProblem(next)
  if (unfit !== null) return refuse(unfit, { current: definition.revision })
  return {
    kind: 'adjusted',
    drb: { ...(drb as Drb), definition: next, minted, updatedAt: now },
    added,
    touchesGraph,
  }
}
