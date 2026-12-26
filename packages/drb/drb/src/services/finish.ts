import {
  refusal,
  type Actor,
  type Asker,
  type Consumers,
  type OutboxItem,
  type PortAnswer,
  type Refusal,
} from '@omne-harness/drb-contract'
import type { Outcome } from '@omne-harness/drb-contract'
import { done, refused, unavailable, UNKNOWN } from '../outcome.ts'
import type { AttachRecord } from '../transactions/attach.ts'
import { changedSince, readNow } from './attached-now.ts'
import { NO_PORT, UNREAD, type DrbDependencies } from './context.ts'
import { tend } from './tend.ts'

const SYSTEM: Actor = { kind: 'system', component: 'drb' }
type Selecting = Readonly<{ by: Actor; consumer: string; scope: string; request: string }>

/** Asks the consumer to select what a change came to, under the request key of the change, and keeps how that ended. While it does not say, the change stays open and is asked for again. */
export async function finish(
  deps: DrbDependencies,
  consumers: Consumers,
  asker: Asker,
  { by, consumer, scope, request }: Selecting,
  record: AttachRecord,
): Promise<Outcome<AttachRecord['done']>> {
  const { made, expected, frees, ended } = record
  if (ended.kind === 'refused') return refused(ended.refusal)
  const { stands } = record.done
  if (ended.kind === 'done' || stands === null) return done(record.done)

  const refuse = async (why: Refusal): Promise<Outcome<never>> => {
    const end = { kind: 'refused', refusal: why } as const
    const kept = await deps.store.attachEnd(asker.tenant, { scope, request, ended: end })
    if (kept.kind !== 'committed') return UNKNOWN
    // Nobody selected what was made: it sleeps. What cannot be told now is left to the next pass.
    const unselected = made === null ? undefined : await deps.store.get(asker.tenant, made)
    if (unselected?.kind === 'read' && unselected.value !== null)
      await tend(deps, asker, SYSTEM, unselected.value)
    return refused(why)
  }

  const answer = await consumers.select(asker, by, consumer, stands, request, expected, frees)
  switch (answer.kind) {
    case 'done': {
      const end = { scope, request, ended: { kind: 'done' } } as const
      const kept = await deps.store.attachEnd(asker.tenant, end)
      return kept.kind === 'committed' ? done(record.done) : UNKNOWN
    }
    case 'changed': {
      const now = await readNow(deps, consumers, asker, consumer)
      if (now.kind !== 'done') return made === null ? now : UNKNOWN
      const since = await changedSince(deps, consumers, asker, now.value)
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
  const kept = await deps.store.request(asker.tenant, item.scope, item.request)
  if (kept.kind === 'unavailable') return { kind: 'unavailable', reason: UNREAD }
  const record = kept.value?.result as unknown as AttachRecord
  const answer = await finish(deps, consumers, asker, item, record)
  return answer.kind === 'unknown' || answer.kind === 'basis-unavailable'
    ? { kind: 'unknown' }
    : { kind: 'done' }
}
