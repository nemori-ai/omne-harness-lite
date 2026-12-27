import {
  aloneIn,
  applied,
  askedOfOthers,
  DRB_KIND,
  holdingOf,
  howOf,
  keepingOf,
  markIds,
  markReadonly,
  ONLY_A_PERSON,
  placeOf,
  reachedFrom,
  readsOnly,
  type Actor,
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
  type ResourceRef,
  type Selecting,
  type Way,
} from '@omne-harness/drb-contract'
import { done, refused, unavailable } from '../outcome.ts'
import type { AttachCommand } from '../transactions/attach.ts'
import type { NewDrb } from '../transactions/manage.ts'
import { addedBy, placesOf, type Now } from './attached-now.ts'
import type { DrbDependencies } from './context.ts'
import { keptIn } from './letting.ts'
import { unmarkable } from './placed.ts'

type Put = AttachCommand['put']
export type Planned = Readonly<{
  put: Put
  done: Omit<AttachDone, 'unfinished' | 'freed' | 'still'>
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
export const asItStands = ({ selected, entries }: Now): Planned => {
  const none = selected.kind === 'none' && !selected.emptied ? 'none' : 'emptied'
  const stands: Selecting = selected.kind === 'none' ? { kind: none } : selected
  return { ...instead(stands, entries), named: [] }
}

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

export function onlyForNow(
  { mint }: Pick<DrbDependencies, 'mint'>,
  { tenant }: Asker,
  consumer: string,
  members: NewDrb['members'],
  { purpose, scope }: Words,
  from: Drb | undefined,
): NewDrb {
  return {
    id: mint(),
    tenant,
    title: '',
    onlyFor: consumer,
    purpose,
    scope,
    members,
    sleep: NEVER_SLEEPS,
    derivedFrom: from === undefined ? null : { drb: from.id, revision: from.definition.revision },
  }
}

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
      const drb = onlyForNow(
        deps,
        asker,
        now.consumer,
        after.map(each => each.member),
        words,
        from,
      )
      const stands = { kind: 'drb', drb: drb.id } as const
      const outcome = { changed: true, stands, along: [] }
      return done({ put: { kind: 'make', drb }, done: outcome, after, named })
    }
  }
}

export const NO_WORDS: Words = { purpose: '', scope: '' }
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

/** What an agent took away and is kept goes for good when a person takes it away again, or lets it be written: it is not attached for that. Null when nothing is kept there, or the DRB is not this consumer's to change. */
async function letAway(
  deps: DrbDependencies,
  consumers: Consumers,
  asker: Asker,
  by: Actor,
  now: Now,
  { operation, way }: AttachInput,
): Promise<Outcome<Planned | null>> {
  const { kind, what } = operation
  const lets = kind === 'set-readonly' && !operation.readonly
  const taken = lets || kind === 'detach' ? keptIn(now, what) : undefined
  if (taken === undefined || (lets && !readsOnly(taken.ref))) return done(null)
  const { id } = taken
  if (by.kind !== 'person') return operation.kind === 'detach' ? done(null) : refused(ONLY_A_PERSON)
  const held = await holdingBy(consumers, asker, now, [operation.kind], way ?? null)
  if (held.kind !== 'done') return held
  if (held.value.how === 'make') return done(null)
  const from = sourceOf(now)
  const words = from?.definition ?? NO_WORDS
  const wanted = { ...held.value, holding: 'named' as const, words, from }
  const change = lets ? { readonly: [{ id, readonly: false }] } : { remove: [id] }
  return kept(deps, consumers, asker, now, { ...wanted, after: now.entries, named: [], change })
}

export function namedIn(
  after: readonly Entry[],
  { kind, what }: AttachOperation,
): readonly Entry[] {
  const named = after.filter(each => placeOf(each.member.ref) === placeOf(what))
  if (kind !== 'attach' && kind !== 'replace') return named
  const asked = <T extends Readonly<{ ref: ResourceRef }>>(each: T): T => ({
    ...each,
    ref: markReadonly(each.ref, readsOnly(what)),
  })
  return named.map(({ brings, member, id }) =>
    member.ref.kind === DRB_KIND
      ? { id, member, brings }
      : { id, member: asked(member), brings: brings.map(asked) },
  )
}

/** What an operation makes of what is attached now, by the table of how it is held; nothing is written yet. */
export async function planned(
  deps: DrbDependencies,
  consumers: Consumers,
  asker: Asker,
  by: Actor,
  now: Now,
  input: AttachInput,
): Promise<Outcome<Planned>> {
  const { operation } = input
  const added = await addedBy(now, operation)
  if (added.kind !== 'done') return added
  const whole = wholeOf(now, operation, added.value)
  if (whole !== null) return done(whole)
  const result = applied(now.entries, operation, added.value, by.kind === 'person')
  if (result.kind === 'refused') {
    const away = await letAway(deps, consumers, asker, by, now, input)
    if (away.kind !== 'done') return away
    return away.value === null ? refused(result.refusal) : done(away.value)
  }
  if (result.kind === 'unchanged') {
    const again = await markedAgain(consumers, asker, now, operation)
    if (again.kind !== 'done') return again
    if (again.value === null) return done(unchanged(now))
    return changing(deps, consumers, asker, now, input, now.entries, { readonly: again.value })
  }
  const { entries: after, change } = result
  if (operation.kind === 'set-readonly' && operation.readonly) {
    const unfit = await unmarkable(now.live.asking, operation.what)
    if (unfit !== null) return refused(unfit)
  }
  return changing(deps, consumers, asker, now, input, after, change)
}

async function changing(
  deps: DrbDependencies,
  consumers: Consumers,
  asker: Asker,
  now: Now,
  { operation, way }: AttachInput,
  after: readonly Entry[],
  change: PlacedChange,
): Promise<Outcome<Planned>> {
  const named = namedIn(after, operation)
  const held = await holdingBy(consumers, asker, now, [operation.kind], way ?? null)
  if (held.kind !== 'done') return held
  const from = sourceOf(now)
  const words = from?.definition ?? NO_WORDS
  return kept(deps, consumers, asker, now, { ...held.value, after, named, change, words, from })
}

async function markedAgain(
  consumers: Consumers,
  asker: Asker,
  now: Now,
  operation: AttachOperation,
): Promise<Outcome<NonNullable<PlacedChange['readonly']> | null>> {
  if (operation.kind !== 'set-readonly' || !operation.readonly) return done(null)
  const at = placeOf(operation.what)
  const gave = placesOf(now.entries).find(each => placeOf(each.ref) === at)?.gave
  const directory = gave?.state === 'given' ? gave.roots[0]?.directory : undefined
  if (directory === undefined) return done(null)
  const held = await consumers.held(asker, now.consumer, [directory])
  if (held.kind === 'unavailable') return unavailable(held.reason)
  if (held.value.some(({ over }) => over.length > 0)) return done(null)
  return done(markIds(now.entries, operation.what))
}

/** What the kinds say is not done yet in the places a plan takes away. */
export async function unfinishedIn({ entries, live }: Now, { after }: Planned) {
  const stays = new Set(placesOf(after).map(each => placeOf(each.ref)))
  const gone = placesOf(entries).filter(each => !stays.has(placeOf(each.ref)))
  const said = await Promise.all(gone.map(each => live.asking.availability(each.ref)))
  return said.flatMap(({ unfinished }) => (unfinished === undefined ? [] : [unfinished]))
}
