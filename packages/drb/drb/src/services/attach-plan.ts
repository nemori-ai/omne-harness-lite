import {
  aloneIn,
  applied,
  askedOfOthers,
  DRB_KIND,
  holdingOf,
  howOf,
  keepingOf,
  keepsOf,
  placeOf,
  reachedFrom,
  type Actor,
  type Asker,
  type AttachDone,
  type AttachInput,
  type AttachOperation,
  type Consumers,
  type Drb,
  type DrbId,
  type Entry,
  type Holding,
  type Outcome,
  type Selecting,
} from '@omne-harness/drb-contract'
import { done, refused, unavailable } from '../outcome.ts'
import type { AttachCommand } from '../transactions/attach.ts'
import type { NewDrb } from '../transactions/manage.ts'
import { addedBy, placesOf, type Now } from './attached-now.ts'
import type { DrbDependencies } from './context.ts'
import { unmarkable } from './placed.ts'

type Put = AttachCommand['put']
export type Planned = Readonly<{
  put: Put
  done: Omit<AttachDone, 'unfinished'>
  after: readonly Entry[]
  named: readonly Entry[]
}>
const unchanged = ({ entries }: Now): Planned => ({
  put: { kind: 'nothing' },
  done: { changed: false, stands: null },
  after: entries,
  named: [],
})
export const instead = (stands: Selecting, entries: readonly Entry[]): Planned => ({
  put: { kind: 'nothing' },
  done: { changed: true, stands },
  after: entries,
  named: entries,
})

/** A DRB is attached as it is, in place of everything else, when nothing is attached or it replaces what is. */
function wholeOf(now: Now, operation: AttachOperation, added: Entry | null): Planned | null {
  const bare = now.selected.kind !== 'resource' && now.drb?.life.state !== 'open'
  const whole = operation.kind === 'replace' || bare
  if (added?.member.ref.kind !== DRB_KIND || !whole) return null
  const drb = added.member.ref.identity as DrbId
  return now.drb?.id === drb ? unchanged(now) : instead({ kind: 'drb', drb }, [added])
}

async function othersOf(
  consumers: Consumers,
  asker: Asker,
  { consumer, drb, live }: Now,
): Promise<Outcome<readonly string[]>> {
  if (drb === undefined) return done([])
  const using = await consumers.using(asker.tenant, reachedFrom(live.tenant, drb.id))
  if (using.kind === 'unavailable') return unavailable(using.reason)
  return done(using.value.map(each => each.ref).filter(ref => ref !== consumer))
}

const NEVER_SLEEPS = { kind: 'never', reason: 'it follows the session it is for' } as const

function newFor(
  deps: DrbDependencies,
  asker: Asker,
  { consumer, drb }: Now,
  holding: Holding,
  entries: readonly Entry[],
): NewDrb {
  const from = holding === 'nothing' ? undefined : drb
  return {
    id: deps.mint(),
    tenant: asker.tenant,
    title: '',
    onlyFor: consumer,
    purpose: from?.definition.purpose ?? '',
    scope: from?.definition.scope ?? '',
    members: entries.map(each => each.member),
    sleep: NEVER_SLEEPS,
    derivedFrom: from === undefined ? null : { drb: from.id, revision: from.definition.revision },
  }
}

/** What an operation makes of what is attached now, by the table of how it is held; nothing is written yet. */
export async function planned(
  deps: DrbDependencies,
  consumers: Consumers,
  asker: Asker,
  now: Now,
  { operation, way }: AttachInput,
): Promise<Outcome<Planned>> {
  const added = await addedBy(now, operation)
  if (added.kind !== 'done') return added
  const whole = wholeOf(now, operation, added.value)
  if (whole !== null) return done(whole)
  const result = applied(now.entries, operation, added.value)
  if (result.kind === 'refused') return refused(result.refusal)
  if (result.kind === 'unchanged') return done(unchanged(now))
  const { entries: after, change } = result
  if (operation.kind === 'set-readonly' && operation.readonly) {
    const unfit = await unmarkable(now.live.asking, operation.what)
    if (unfit !== null) return refused(unfit)
  }
  const named = added.value === null || !after.includes(added.value) ? [] : [added.value]
  const matters =
    now.drb !== undefined && askedOfOthers(now.drb.definition.onlyFor === undefined, operation.kind)
  const others = matters ? await othersOf(consumers, asker, now) : done([])
  if (others.kind !== 'done') return others
  const holding =
    now.selected.kind === 'resource'
      ? 'resource'
      : holdingOf(now.consumer, now.drb, others.value.length)
  const how = howOf(holding, operation.kind, way ?? null, others.value)
  if (typeof how !== 'string') return refused(how.refusal)
  const alone = aloneIn(holding, how, after)
  const selectable = alone === null ? null : await consumers.selectable(asker, alone)
  if (selectable?.kind === 'unavailable') return unavailable(selectable.reason)
  const keeping = keepingOf(holding, how, after, selectable?.value === true ? alone : null)
  switch (keeping.kind) {
    case 'select':
      return done({ ...instead(keeping.to, after), named })
    case 'adjust': {
      const { id, definition } = now.drb as Drb
      const put = { kind: 'adjust', id, expected: definition.revision, change } as const
      return done({ put, done: { changed: true, stands: null }, after, named })
    }
    case 'make': {
      const drb = newFor(deps, asker, now, holding, after)
      const stands = { kind: 'drb', drb: drb.id } as const
      return done({ put: { kind: 'make', drb }, done: { changed: true, stands }, after, named })
    }
  }
}

/** What the kinds say is not done yet in the places a plan takes away. */
export async function unfinishedIn({ entries, live }: Now, { after }: Planned) {
  const stays = new Set(placesOf(after).map(each => placeOf(each.ref)))
  const gone = placesOf(entries).filter(each => !stays.has(placeOf(each.ref)))
  const said = await Promise.all(gone.map(each => live.asking.availability(each.ref)))
  return said.flatMap(({ unfinished }) => (unfinished === undefined ? [] : [unfinished]))
}

/** The consumers whose places a plan changes: those of the others, when it adjusts a DRB they use too. */
export async function touched(
  consumers: Consumers,
  asker: Asker,
  by: Actor,
  now: Now,
  plan: Planned,
) {
  if (plan.put.kind !== 'adjust') return done([now.consumer])
  const others = await othersOf(consumers, asker, now)
  if (others.kind === 'done') return done([now.consumer, ...others.value])
  const { put } = keepsOf([], by, placesOf(now.entries), placesOf(plan.after))
  return by.kind === 'agent' || put.length > 0 ? others : done([now.consumer])
}
