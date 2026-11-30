import type { Outcome, Selection } from '@omne-harness/drb-contract'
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
} from '@omne-harness/drb-contract'
import { done, refused, uncommitted, unavailable, unread } from '../outcome.ts'
import type { AdoptResult } from '../transactions/select.ts'
import type { AdoptedSelection } from '../txn.ts'
import { liveOf, type DrbDependencies } from './context.ts'

const usableOf = ({ revision, roots, layer }: AdoptedSelection): Selection => ({
  state: 'usable',
  revision,
  roots,
  layer,
  unread: [],
})

const KEY_TAKEN = refusal(
  'key-taken',
  'this key recorded what another DRB gave',
  'adopt under a key of its own',
)

function answerOf(result: AdoptResult): Outcome<Selection> {
  return result.kind === 'taken' ? refused(KEY_TAKEN) : done(usableOf(result.adoption))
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
    const unread = leaves.filter(leaf => by.get(leaf) === null).map(leaf => leaf.path)
    return done({ state: 'usable', revision: drb?.definition.revision ?? 0, ...derived, unread })
  }

  async function recorded(asker: Asker, key: string): Promise<Outcome<AdoptedSelection | null>> {
    const read = await deps.store.adoption(asker.tenant, key)
    return read.kind === 'read' ? done(read.value) : unread(read)
  }

  return {
    of,
    async adopt(asker: Asker, id: DrbId, key: string): Promise<Outcome<Selection>> {
      const before = await recorded(asker, key)
      if (before.kind !== 'done') return before
      if (before.value !== null)
        return before.value.drb === id ? done(usableOf(before.value)) : refused(KEY_TAKEN)
      const now = await of(asker, id)
      if (now.kind !== 'done' || now.value.state === 'unusable') return now
      const { revision, roots, layer, unread: missing } = now.value
      if (missing.length > 0)
        return unavailable(
          `these members did not answer: ${missing.map(path => path.join('/')).join(', ')}`,
        )
      const adoption = { drb: id, revision, roots, layer }
      const committed = await deps.store.adopt(asker.tenant, { key, adoption })
      return committed.kind === 'committed' ? answerOf(committed.value) : uncommitted(committed)
    },
    async adopted(asker: Asker, key: string): Promise<Outcome<Selection | null>> {
      const read = await recorded(asker, key)
      if (read.kind !== 'done') return read
      return done(read.value === null ? null : usableOf(read.value))
    },
  }
}
