import type { Adopted, Outcome, SelectedMember, Selection } from '@omne-harness/drb-contract'
import {
  admit,
  deriveSelection,
  leavesOf,
  NO_CONTRIBUTION,
  refusal,
  standingOf,
  DRB_KIND,
  type Asker,
  type Contribution,
  type DrbId,
  type Leaf,
} from '@omne-harness/drb-contract'
import { done, refused, uncommitted, unavailable, unread } from '../outcome.ts'
import type { AdoptResult } from '../transactions/select.ts'
import type { AdoptedSelection } from '../txn.ts'
import { liveOf, type DrbDependencies } from './context.ts'

const usableOf = ({ revision, roots, layer }: AdoptedSelection): Adopted => ({
  state: 'usable',
  revision,
  roots,
  layer,
})

const KEY_TAKEN = refusal(
  'key-taken',
  'this key recorded what another DRB gave',
  'adopt under a key of its own',
)

function answerOf(result: AdoptResult): Outcome<Adopted> {
  return result.kind === 'taken' ? refused(KEY_TAKEN) : done(usableOf(result.adoption))
}

function memberOf({ path, member }: Leaf, given: Contribution | null | undefined): SelectedMember {
  const { ref, role } = member
  if (given === null || given === undefined) return { from: path, ref, role, gave: 'no-answer' }
  const empty = given.roots.length + given.layer.length === 0
  return { from: path, ref, role, gave: empty ? 'nothing' : 'something' }
}

/** What a consumer that selected a DRB gets from it now: its roots and the candidates of its layer, each member asked once. */
export function createSelection(deps: DrbDependencies) {
  async function of(asker: Asker, id: DrbId): Promise<Outcome<Selection>> {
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
    const members = leaves.map(leaf => memberOf(leaf, by.get(leaf)))
    return done({ state: 'usable', revision: drb?.definition.revision ?? 0, ...derived, members })
  }

  async function recorded(asker: Asker, key: string): Promise<Outcome<AdoptedSelection | null>> {
    const read = await deps.store.adoption(asker.tenant, key)
    return read.kind === 'read' ? done(read.value) : unread(read)
  }

  return {
    of,
    async adopt(asker: Asker, id: DrbId, key: string): Promise<Outcome<Adopted>> {
      const before = await recorded(asker, key)
      if (before.kind !== 'done') return before
      if (before.value !== null)
        return before.value.drb === id ? done(usableOf(before.value)) : refused(KEY_TAKEN)
      const now = await of(asker, id)
      if (now.kind !== 'done' || now.value.state === 'unusable') return now
      const { revision, roots, layer, members } = now.value
      const silent = members.filter(member => member.gave === 'no-answer')
      if (silent.length > 0)
        return unavailable(
          `these members did not answer: ${silent.map(({ from }) => from.join('/')).join(', ')}`,
        )
      const adoption = { drb: id, revision, roots, layer }
      const committed = await deps.store.adopt(asker.tenant, { key, adoption })
      return committed.kind === 'committed' ? answerOf(committed.value) : uncommitted(committed)
    },
    async adopted(asker: Asker, key: string): Promise<Outcome<Adopted | null>> {
      const read = await recorded(asker, key)
      if (read.kind !== 'done') return read
      return done(read.value === null ? null : usableOf(read.value))
    },
  }
}
