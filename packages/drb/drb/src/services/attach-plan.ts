import {
  aloneIn,
  applied,
  askedOfOthers,
  DRB_KIND,
  holdingOf,
  howOf,
  keepingOf,
  placeOf,
  reachedFrom,
  refusal,
  type Asker,
  type AttachDone,
  type AttachInput,
  type AttachOperation,
  type Consumers,
  type Definition,
  type Drb,
  type DrbId,
  type Entry,
  type Holding,
  type Outcome,
  type PlacedChange,
  type Selecting,
  type Way,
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
export const unchanged = ({ entries }: Now): Planned => ({
  put: { kind: 'nothing' },
  done: { changed: false, stands: null, along: [] },
  after: entries,
  named: [],
})
export const instead = (stands: Selecting, entries: readonly Entry[]): Planned => ({
  put: { kind: 'nothing' },
  done: { changed: true, stands, along: [] },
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

export const NEVER_SLEEPS = { kind: 'never', reason: 'it follows the session it is for' } as const

type Words = Pick<Definition, 'purpose' | 'scope'>
/** What a list of places comes to: the way it is held, the change it takes there, and what a new DRB for it says and comes from. */
type Wanted = Readonly<{
  holding: Holding
  how: 'make' | 'adjust'
  after: readonly Entry[]
  named: readonly Entry[]
  change: PlacedChange
  along: readonly string[]
  words: Words
  from: Drb | undefined
}>

export async function kept(
  deps: DrbDependencies,
  consumers: Consumers,
  asker: Asker,
  now: Now,
  { holding, how, after, named, change, along, words, from }: Wanted,
): Promise<Outcome<Planned>> {
  const alone = change.title === undefined ? aloneIn(holding, how, after) : null
  const selectable = alone === null ? null : await consumers.selectable(asker, alone)
  if (selectable?.kind === 'unavailable') return unavailable(selectable.reason)
  const keeping = keepingOf(holding, how, after, selectable?.value === true ? alone : null)
  switch (keeping.kind) {
    case 'select':
      return done({ ...instead(keeping.to, after), named })
    case 'adjust': {
      const { id, definition } = now.drb as Drb
      const put = { kind: 'adjust', id, expected: definition.revision, change } as const
      return done({ put, done: { changed: true, stands: null, along }, after, named })
    }
    case 'make': {
      const drb: NewDrb = {
        id: deps.mint(),
        tenant: asker.tenant,
        title: '',
        onlyFor: now.consumer,
        purpose: words.purpose,
        scope: words.scope,
        members: after.map(each => each.member),
        sleep: NEVER_SLEEPS,
        derivedFrom:
          from === undefined ? null : { drb: from.id, revision: from.definition.revision },
      }
      const stands = { kind: 'drb', drb: drb.id } as const
      const outcome = { changed: true, stands, along: [] }
      return done({ put: { kind: 'make', drb }, done: outcome, after, named })
    }
  }
}

export const NO_WORDS: Words = { purpose: '', scope: '' }
/** A DRB that is not in use holds nothing: what is made next does not come from it. */
export const sourceOf = ({ drb }: Now): Drb | undefined =>
  drb?.life.state === 'open' ? drb : undefined

export type OperationKind = AttachOperation['kind']

/** How these operations are done where it is kept: who else uses that is read only when it matters to one of them. */
export async function holdingBy(
  consumers: Consumers,
  asker: Asker,
  now: Now,
  kinds: readonly OperationKind[],
  way: Way | null,
): Promise<Outcome<Pick<Wanted, 'holding' | 'how' | 'along'>>> {
  const named = now.drb?.definition.onlyFor === undefined
  const matters = now.drb !== undefined && kinds.some(kind => askedOfOthers(named, kind))
  const others = matters ? await othersOf(consumers, asker, now) : done([])
  if (others.kind !== 'done') return others
  const holding =
    now.selected.kind === 'resource'
      ? 'resource'
      : holdingOf(now.consumer, now.drb, others.value.length)
  const hows = kinds.map(kind => howOf(holding, kind, way, others.value))
  for (const how of hows) if (typeof how !== 'string') return refused(how.refusal)
  const how = hows.includes('make') ? 'make' : 'adjust'
  return done({ holding, how, along: named && how === 'adjust' ? others.value : [] })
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
  const held = await holdingBy(consumers, asker, now, [operation.kind], way ?? null)
  if (held.kind !== 'done') return held
  const from = sourceOf(now)
  const words = from?.definition ?? NO_WORDS
  return kept(deps, consumers, asker, now, { ...held.value, after, named, change, words, from })
}

/** What the kinds say is not done yet in the places a plan takes away. */
export async function unfinishedIn({ entries, live }: Now, { after }: Planned) {
  const stays = new Set(placesOf(after).map(each => placeOf(each.ref)))
  const gone = placesOf(entries).filter(each => !stays.has(placeOf(each.ref)))
  const said = await Promise.all(gone.map(each => live.asking.availability(each.ref)))
  return said.flatMap(({ unfinished }) => (unfinished === undefined ? [] : [unfinished]))
}
