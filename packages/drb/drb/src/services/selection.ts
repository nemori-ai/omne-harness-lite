import type { Adopted, Changed, Outcome, Selection } from '@omne-harness/drb-contract'
import {
  admit,
  deriveSelection,
  lastChanged,
  membersReached,
  refusal,
  standingOf,
  type Asker,
  type DrbId,
} from '@omne-harness/drb-contract'
import { done, refused, uncommitted, unread } from '../outcome.ts'
import type { AdoptResult } from '../transactions/select.ts'
import type { AdoptedSelection } from '../txn.ts'
import { liveOf, type DrbDependencies } from './context.ts'
import { marksOf } from './marks.ts'
import { toldMembers } from './told.ts'

const usableOf = ({ drb: _drb, ...adopted }: AdoptedSelection): Adopted => ({
  state: 'usable',
  ...adopted,
})

const KEY_TAKEN = refusal(
  'key-taken',
  'this key recorded what another DRB gave',
  'adopt under a key of its own',
)

function answerOf(result: AdoptResult): Outcome<Adopted> {
  return result.kind === 'taken' ? refused(KEY_TAKEN) : done(usableOf(result.adoption))
}

/** What a consumer that selected a DRB gets from it now: each member asked once, and one that gives nothing takes nothing from the others. */
export function createSelection(deps: DrbDependencies) {
  async function of(asker: Asker, id: DrbId): Promise<Outcome<Selection>> {
    const live = await liveOf(deps, asker, [id])
    if (live.kind !== 'done') return live
    const { tenant, asking } = live.value
    const drb = tenant.get(id)
    const admission = admit('work', standingOf(drb))
    if (admission.kind === 'refused')
      return done({ state: 'unusable', reason: admission.refusal.reason })
    const told = await toldMembers(asking, membersReached(tenant, id))
    const derived = deriveSelection(told, each => each.contribution)
    const members = told.map(each => each.selected)
    return done({ state: 'usable', revision: drb?.definition.revision ?? 0, ...derived, members })
  }

  async function recorded(asker: Asker, key: string): Promise<Outcome<AdoptedSelection | null>> {
    const read = await deps.store.adoption(asker.tenant, key)
    return read.kind === 'read' ? done(read.value) : unread(read)
  }

  return {
    of,
    marks: (asker: Asker, drbs: readonly DrbId[], carried: readonly string[]) =>
      marksOf(deps, asker, drbs, carried),
    async changed(asker: Asker, id: DrbId): Promise<Outcome<Changed | null>> {
      const live = await liveOf(deps, asker, [id])
      return live.kind === 'done' ? done(lastChanged(live.value.tenant, id)) : live
    },
    /** The first answer under a key is the one it keeps, with what gave nothing then; a later run asks anew under its own. */
    async adopt(asker: Asker, id: DrbId, key: string): Promise<Outcome<Adopted>> {
      const before = await recorded(asker, key)
      if (before.kind !== 'done') return before
      if (before.value !== null)
        return before.value.drb === id ? done(usableOf(before.value)) : refused(KEY_TAKEN)
      const now = await of(asker, id)
      if (now.kind !== 'done') return now
      if (now.value.state === 'unusable') return done(now.value)
      const { revision, roots, layer, members } = now.value
      const lacking = members.flatMap(({ from, role, gave }) =>
        'reason' in gave ? [{ from, name: role.name, reason: gave.reason }] : [],
      )
      const adoption = { drb: id, revision, roots, layer, lacking }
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
