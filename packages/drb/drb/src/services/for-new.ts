import {
  attachedAs,
  refusal,
  type Asker,
  type DrbId,
  type Entry,
  type ForNew,
  type Outcome,
  type PlaceRefused,
  type Refusal,
  type ResourceRef,
} from '@omne-harness/drb-contract'
import { done, refused } from '../outcome.ts'
import type { AttachRecord } from '../transactions/attach.ts'
import { drbsIn } from '../txn.ts'
import type { NewDrb } from '../transactions/manage.ts'
import { NO_WORDS, onlyForNow } from './attach-plan.ts'
import { addedBy, type Now } from './attached-now.ts'
import { liveOf, type DrbDependencies } from './context.ts'

const NOTHING = refused(
  refusal('nothing-to-attach', 'no place is named', 'name at least one, the main one first'),
)

const refusedAt = (at: number, { code, reason, next }: Refusal): PlaceRefused => ({
  at,
  code,
  reason,
  next,
})
const untold = (reason: string): Refusal =>
  refusal('cannot-be-told', reason, 'ask again, or start without it')

/** The DRB a new consumer starts with, or every place that keeps it from being made. */
export async function plannedForNew(
  deps: DrbDependencies,
  asker: Asker,
  consumer: string,
  places: readonly ResourceRef[],
): Promise<Outcome<NewDrb | Extract<ForNew, { kind: 'nothing-made' }>>> {
  if (places.length === 0) return NOTHING
  const live = await liveOf(deps, asker, drbsIn(places.map(ref => ({ ref }))))
  if (live.kind !== 'done') return live
  const entries: Entry[] = []
  const selected = { kind: 'none', emptied: false } as const
  const now: Now = { consumer, selected, live: live.value, drb: undefined, entries }
  const unfit: PlaceRefused[] = []
  for (const [at, what] of places.entries()) {
    const added = await addedBy(now, { kind: 'attach', what })
    if (added.kind === 'unknown') return added
    if (added.kind === 'refused') unfit.push(refusedAt(at, added.refusal))
    else if (added.kind === 'basis-unavailable') unfit.push(refusedAt(at, untold(added.reason)))
    else {
      const standing = attachedAs(entries, what)
      if (standing.kind === 'refused') unfit.push(refusedAt(at, standing.refusal))
      else if (standing.kind === 'free') entries.push(added.value!)
    }
  }
  if (unfit.length > 0) return done({ kind: 'nothing-made', places: unfit })
  return done(onlyForNow(deps, asker, consumer, entries, NO_WORDS, undefined))
}

/** `made` is null: the consumer selects it as it is created, so nobody is owed a selection. */
export const madeForNew = (drb: DrbId): AttachRecord => ({
  done: { changed: true, stands: { kind: 'drb', drb }, along: [], unfinished: [], freed: [] },
  expected: { kind: 'none', emptied: false },
  made: null,
  frees: [],
  ended: { kind: 'done' },
})
