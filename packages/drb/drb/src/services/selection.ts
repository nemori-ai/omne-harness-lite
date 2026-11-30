import {
  admit,
  deriveSelection,
  leavesOf,
  NO_CONTRIBUTION,
  standingOf,
  DRB_KIND,
  type Asker,
  type Contribution,
  type Derived,
  type DrbId,
  type MemberPath,
} from '@omne-harness/drb-contract'
import type { Outcome } from '../outcome.ts'
import { done } from '../outcome.ts'
import { liveOf, type DrbDependencies } from './context.ts'

export type Selection =
  | (Derived & Readonly<{ state: 'usable'; revision: number; unread: readonly MemberPath[] }>)
  | Readonly<{ state: 'unusable'; reason: string }>

/** What a consumer that selected a DRB gets from it now: its roots and the candidates of its layer, each member asked once. */
export function createSelection(deps: DrbDependencies) {
  return {
    async of(asker: Asker, id: DrbId): Promise<Outcome<Selection>> {
      const live = await liveOf(deps, asker)
      if (live.kind !== 'done') return live
      const drb = live.value.tenant.get(id)
      const admission = admit('work', standingOf(drb))
      if (admission.kind === 'refused')
        return done({ state: 'unusable', reason: admission.refusal.reason })
      const leaves = leavesOf(live.value.tenant, { kind: DRB_KIND, identity: id })
      const given = await Promise.all(
        leaves.map(leaf => live.value.asking.contributes(leaf.member.ref)),
      )
      const by = new Map(leaves.map((leaf, index) => [leaf, given[index] ?? null]))
      const derived = deriveSelection(
        leaves,
        leaf => by.get(leaf) ?? (NO_CONTRIBUTION as Contribution),
      )
      const unread = leaves.filter(leaf => by.get(leaf) === null).map(leaf => leaf.path)
      return done({ state: 'usable', revision: drb?.definition.revision ?? 0, ...derived, unread })
    },
  }
}
