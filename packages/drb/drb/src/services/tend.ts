import {
  decideOnlyFor,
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

/** Whether a consumer works in it, and whether an archived one still selects it. One its record holds to use it works in it, whatever the list of who selects what says yet. */
async function usesOf(
  consumers: Consumers,
  { tenant }: Asker,
  id: DrbId,
  recorded: readonly string[],
): Promise<Outcome<Uses>> {
  if (recorded.length > 0) return done({ works: true, kept: false })
  const using = await consumers.using(tenant, [id])
  if (using.kind === 'unavailable') return unavailable(using.reason)
  if (using.value.length > 0) return done({ works: true, kept: false })
  const kept = await consumers.kept(tenant, [id])
  if (kept.kind === 'unavailable') return unavailable(kept.reason)
  return done({ works: false, kept: kept.value.has(id) })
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
  const users = await deps.store.users(asker.tenant, id)
  if (users.kind === 'unavailable') return unread(users)
  const owing = await deps.store.outbox(asker.tenant)
  if (owing.kind === 'unavailable') return unread(owing)
  const owed = owing.value.some(item => item.kind === 'select' && item.drb === id)
  const uses = await usesOf(consumers, asker, id, users.value.consumers)
  if (uses.kind !== 'done') return uses
  const sleeping = life.sleep === 'sleeping'
  const step = decideOnlyFor({ ...uses.value, sleeping, unused: life.unused === true, owed })
  if (step === 'stay') return done(step)
  const to = step === 'wake' ? 'awake' : 'sleeping'
  const answer = await sleep(deps, asker, by, id, to, {
    seenSeq: users.value.seq,
    ...(step === 'hide' ? { unused: true } : {}),
  })
  if (answer.kind !== 'done') return answer
  const { life: now } = answer.value.drb
  return done(now.state === 'open' && now.sleep === to ? step : 'stay')
}

/** The DRBs only for one consumer that a change of what this one selects may touch: its own that somebody selected so far, the one it selects now, and those it left. */
export async function tendAround(
  deps: DrbDependencies,
  asker: Asker,
  by: Actor,
  consumer: string,
  to: DrbId | null,
  left: readonly DrbId[],
): Promise<Outcome<null>> {
  const own = await deps.store.onlyFor(asker.tenant, consumer)
  if (own.kind === 'unavailable') return unread(own)
  const drbs = new Map(own.value.map(drb => [drb.id, drb]))
  for (const id of [...(to === null ? [] : [to]), ...left]) {
    if (drbs.has(id)) continue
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
