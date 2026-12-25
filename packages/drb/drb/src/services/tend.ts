import {
  decideOnlyFor,
  selectedDrb,
  type Actor,
  type Asker,
  type Consumers,
  type Drb,
  type DrbId,
  type OnlyForStep,
  type Outcome,
} from '@omne-harness/drb-contract'
import { done, unavailable, unread } from '../outcome.ts'
import { NO_PORT, type DrbDependencies } from './context.ts'
import { sleep } from './life.ts'

type Uses = Readonly<{ works: boolean; kept: boolean }>

/** Whether a consumer works in it, and whether an archived one still selects it: those that ever used it are asked, each what it selects now. */
async function usesOf(
  consumers: Consumers,
  asker: Asker,
  id: DrbId,
  those: ReadonlySet<string>,
): Promise<Outcome<Uses>> {
  const uses = { works: false, kept: false }
  for (const consumer of those) {
    const stood = await consumers.stands(asker.tenant, consumer)
    if (stood.kind === 'unavailable') return unavailable(stood.reason)
    const { value } = stood
    if (value.kind === 'absent' || selectedDrb(value.selected) !== id) continue
    if (value.archived) uses.kept = true
    else return done({ works: true, kept: false })
  }
  const using = await consumers.using(asker.tenant, [id])
  if (using.kind === 'unavailable') return unavailable(using.reason)
  return done({ ...uses, works: using.value.length > 0 })
}

/** One DRB only for one consumer takes its step: awake while a session works in it, asleep while none does, and not listed once none selects it. Who uses it is told elsewhere: anything recorded here since it was read leaves it for the next pass, as does what cannot be read. */
export async function tend(
  deps: DrbDependencies,
  asker: Asker,
  by: Actor,
  { id, life, definition: { onlyFor } }: Drb,
): Promise<Outcome<OnlyForStep>> {
  if (life.state !== 'open' || onlyFor === undefined) return done('stay')
  const { consumers } = deps.ports()
  if (consumers === undefined) return unavailable(NO_PORT('consumers'))
  const ever = await deps.store.usedEver(asker.tenant, id)
  if (ever.kind === 'unavailable') return unread(ever)
  const owing = await deps.store.outbox(asker.tenant)
  if (owing.kind === 'unavailable') return unread(owing)
  const owed = owing.value.some(item => item.kind === 'select' && item.drb === id)
  const uses = await usesOf(consumers, asker, id, new Set([onlyFor, ...ever.value.consumers]))
  if (uses.kind !== 'done') return uses
  const sleeping = life.sleep === 'sleeping'
  const step = decideOnlyFor({ ...uses.value, sleeping, unused: life.unused === true, owed })
  if (step === 'stay') return done(step)
  const to = step === 'wake' ? 'awake' : 'sleeping'
  const answer = await sleep(deps, asker, by, id, to, {
    seenSeq: ever.value.seq,
    ...(step === 'hide' ? { unused: true } : {}),
  })
  if (answer.kind !== 'done') return answer
  const { life: now } = answer.value.drb
  return done(now.state === 'open' && now.sleep === to ? step : 'stay')
}

/** The DRBs only for one consumer that a change of what this one selects may touch: its own, and those it left. */
export async function tendAround(
  deps: DrbDependencies,
  asker: Asker,
  by: Actor,
  consumer: string,
  left: readonly DrbId[],
): Promise<Outcome<null>> {
  const own = await deps.store.onlyFor(asker.tenant, consumer)
  if (own.kind === 'unavailable') return unread(own)
  const drbs = new Map(own.value.map(drb => [drb.id, drb]))
  for (const id of left) {
    const read = await deps.store.get(asker.tenant, id)
    if (read.kind === 'unavailable') return unread(read)
    if (read.value !== null) drbs.set(id, read.value)
  }
  for (const drb of drbs.values()) {
    const step = await tend(deps, asker, by, drb)
    if (step.kind !== 'done') return step
  }
  return done(null)
}
