import {
  refusal,
  type Actor,
  type Asker,
  type AttachDone,
  type Consumers,
  type DrbId,
  type OutboxItem,
  type PortAnswer,
  type Refusal,
} from '@omne-harness/drb-contract'
import type { Outcome } from '@omne-harness/drb-contract'
import { done, refused, unavailable, UNKNOWN } from '../outcome.ts'
import type { AttachRecord } from '../transactions/attach.ts'
import type { CloseCommand } from '../transactions/close.ts'
import { changedSince, readNow } from './attached-now.ts'
import { NO_PORT, UNREAD, type DrbDependencies } from './context.ts'
import { impactOf } from './impact.ts'
import { closed, releaseUnused } from './life.ts'
import { serially } from './reach.ts'

const SYSTEM: Actor = { kind: 'system', component: 'drb' }
type Selecting = Readonly<{ by: Actor; consumer: string; scope: string; request: string }>

/** The changes of what is attached to one consumer, one after the other: what one of them released, none of the others has it select. */
export const inTurn = <T>(
  deps: DrbDependencies,
  asker: Asker,
  consumer: string,
  run: () => Promise<T>,
): Promise<T> => serially(deps, JSON.stringify(['attach', asker.tenant, consumer]), run)

async function releaseOf(
  deps: DrbDependencies,
  asker: Asker,
  made: DrbId | null,
): Promise<CloseCommand | null> {
  if (made === null) return null
  const impact = await impactOf(deps, asker, made, 'release', true)
  if (impact.kind !== 'done') return null
  const { users, schedules } = impact.value.impact
  return users.length + schedules.length > 0
    ? null
    : releaseUnused(deps, SYSTEM, made, impact.value)
}

/** Asks the consumer to select what a change came to, under the request key of the change, and keeps how that ended. While it does not say, the change stays open and is asked for again. */
export async function finish(
  deps: DrbDependencies,
  consumers: Consumers,
  asker: Asker,
  { by, consumer, scope, request }: Selecting,
  record: AttachRecord,
): Promise<Outcome<AttachDone>> {
  const { made, expected, ended } = record
  if (ended.kind === 'refused') return refused(ended.refusal)
  const { stands } = record.done
  if (ended.kind === 'done' || stands === null) return done(record.done)

  const refuse = async (why: Refusal): Promise<Outcome<AttachDone>> => {
    const release = await releaseOf(deps, asker, made)
    const kept = await deps.store.attachEnd(asker.tenant, {
      scope,
      request,
      ended: { kind: 'refused', refusal: why },
      release,
    })
    if (kept.kind !== 'committed') return UNKNOWN
    if (kept.value !== null) await closed(deps, asker, 'release', kept.value)
    return refused(why)
  }

  const answer = await consumers.select(asker, by, consumer, stands, request, expected)
  switch (answer.kind) {
    case 'done': {
      const end = { scope, request, ended: { kind: 'done' }, release: null } as const
      const kept = await deps.store.attachEnd(asker.tenant, end)
      return kept.kind === 'committed' ? done(record.done) : UNKNOWN
    }
    case 'changed': {
      const now = await readNow(deps, consumers, asker, consumer)
      if (now.kind !== 'done') return made === null ? now : UNKNOWN
      const since = changedSince(now.value)
      return since.kind === 'refused' ? refuse(since.refusal) : since
    }
    case 'refused':
      return refuse(refusal('refused-by-consumer', answer.reason, 'show says how it stands'))
    case 'unavailable':
      return made === null ? unavailable(answer.reason) : UNKNOWN
    case 'unknown':
      return UNKNOWN
  }
}

/** Has a consumer select the DRB that was made for it, when nobody is there any more to wait for the answer. */
export async function selectOwed(
  deps: DrbDependencies,
  asker: Asker,
  item: Extract<OutboxItem, { kind: 'select' }>,
): Promise<PortAnswer> {
  const { consumers } = deps.ports()
  if (consumers === undefined) return { kind: 'unavailable', reason: NO_PORT('consumers') }
  return inTurn(deps, asker, item.consumer, async () => {
    const kept = await deps.store.request(asker.tenant, item.scope, item.request)
    if (kept.kind === 'unavailable') return { kind: 'unavailable', reason: UNREAD }
    const record = kept.value?.result as unknown as AttachRecord
    const answer = await finish(deps, consumers, asker, item, record)
    return answer.kind === 'unknown' || answer.kind === 'basis-unavailable'
      ? { kind: 'unknown' }
      : { kind: 'done' }
  })
}
