import {
  decideOnlyFor,
  selectedDrb,
  standingOf,
  type Actor,
  type Asker,
  type Drb,
  type DrbId,
  type OnlyForStep,
  type Outcome,
} from '@omne-harness/drb-contract'
import { done, unavailable, uncommitted, unread } from '../outcome.ts'
import { NO_PORT, type DrbDependencies } from './context.ts'
import { impactOf } from './impact.ts'
import { closed, releaseUnused, sleep } from './life.ts'

/** One DRB only for one consumer takes its step: it sleeps and wakes with that consumer, and is released once nobody uses it. What cannot be read leaves it as it is. */
export async function tend(
  deps: DrbDependencies,
  asker: Asker,
  by: Actor,
  drb: Drb,
): Promise<Outcome<OnlyForStep>> {
  const { id, definition } = drb
  const { onlyFor } = definition
  if (drb.life.state !== 'open' || onlyFor === undefined) return done('stay')
  const { consumers } = deps.ports()
  if (consumers === undefined) return unavailable(NO_PORT('consumers'))
  const owing = await deps.store.outbox(asker.tenant)
  if (owing.kind === 'unavailable') return unread(owing)
  const stood = await consumers.stands(asker.tenant, onlyFor)
  if (stood.kind === 'unavailable') return unavailable(stood.reason)
  const stands = stood.value
  const owed = owing.value.some(item => item.kind === 'select' && item.drb === id)
  const facts = { drb: id, sleeping: standingOf(drb) === 'sleeping', owed, stands }
  const works = stands.kind === 'there' && !stands.archived && selectedDrb(stands.selected) === id
  if (owed || works) return stepped(deps, asker, by, id, decideOnlyFor({ ...facts, others: false }))
  const impact = await impactOf(deps, asker, id, 'release', true)
  if (impact.kind !== 'done') return impact
  const { users, schedules } = impact.value.impact
  // An archived consumer is none of the users; one that came back since is.
  const others = users.length + schedules.length > 0
  const step = decideOnlyFor({ ...facts, others })
  if (step !== 'release') return stepped(deps, asker, by, id, step)
  const answer = await deps.store.close(asker.tenant, releaseUnused(deps, by, id, impact.value))
  if (answer.kind !== 'committed') return uncommitted(answer)
  const ended = await closed(deps, asker, 'release', answer.value)
  return ended.kind === 'done' ? done(step) : ended
}

async function stepped(
  deps: DrbDependencies,
  asker: Asker,
  by: Actor,
  id: DrbId,
  step: OnlyForStep,
): Promise<Outcome<OnlyForStep>> {
  if (step !== 'sleep' && step !== 'wake') return done(step)
  const answer = await sleep(deps, asker, by, id, step === 'sleep' ? 'sleeping' : 'awake')
  return answer.kind === 'done' ? done(step) : answer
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
