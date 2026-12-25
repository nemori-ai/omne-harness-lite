import { createHash } from 'node:crypto'
import {
  canonicalImpact,
  reachedFrom,
  type Asker,
  type DrbId,
  type Impact,
  type ImpactView,
  type Outcome,
  type PortRead,
} from '@omne-harness/drb-contract'
import { done, unavailable, unread } from '../outcome.ts'
import { UNREAD, type DrbDependencies } from './context.ts'
import { recordsOf } from './records.ts'

const STAYS = ['成员本身：它们指向的东西不动', '各会话的记录，以及经它发出的调用的结局']
const digest = (text: string) => `sha256:${createHash('sha256').update(text).digest('hex')}`

type Operations = Extract<
  Awaited<ReturnType<DrbDependencies['store']['operations']>>,
  { kind: 'read' }
>['value']

/** The calls its operations made, and the operations whose call is not known. */
function tracked(operations: Operations) {
  const made = operations.flatMap(({ call }) => (call === null || call === 'none' ? [] : [call]))
  const blind = operations
    .filter(({ call }) => call === null)
    .map(({ seq }) => `operation #${String(seq)}`)
  return { made, blind }
}

const NOTHING = { kind: 'read' as const, value: [] }
type Standing = Omit<Impact, 'unsettled'> & Readonly<{ calls: readonly string[] }>

// A port the deployment does not adapt adds nothing; one it adapts and cannot read makes all of this unknown.
async function standingAt(
  deps: DrbDependencies,
  asker: Asker,
  id: DrbId,
  made: readonly string[],
): Promise<PortRead<Standing>> {
  const { consumers, subscriptions, schedules, programCalls } = deps.ports()
  const all = await deps.store.live(asker.tenant)
  if (all.kind === 'unavailable') return { kind: 'unavailable', reason: UNREAD }
  const reached = reachedFrom(new Map(all.value.map(drb => [drb.id, drb])), id)
  const [users, subscribers, intending, live] = await Promise.all([
    consumers?.using(asker.tenant, reached) ?? NOTHING,
    subscriptions?.of(asker.tenant, id) ?? NOTHING,
    schedules?.intending(asker.tenant, id) ?? NOTHING,
    made.length === 0 ? NOTHING : (programCalls?.unsettled(asker, made) ?? NOTHING),
  ])
  if (users.kind === 'unavailable') return users
  if (subscribers.kind === 'unavailable') return subscribers
  if (intending.kind === 'unavailable') return intending
  if (live.kind === 'unavailable') return live
  const value = {
    users: users.value.map(each => each.ref),
    subscribers: subscribers.value,
    schedules: intending.value,
    calls: live.value,
  }
  return { kind: 'read', value }
}

/** What ends a DRB: the impact with its basis, the release and the delete that hold only on that basis, sleep and wake. */
export async function impactOf(
  deps: DrbDependencies,
  asker: Asker,
  id: DrbId,
  action: 'release' | 'delete',
  open: boolean,
): Promise<Outcome<ImpactView>> {
  const [operations, records] = await Promise.all([
    deps.store.operations(asker.tenant, id),
    recordsOf(deps.store, asker.tenant, id),
  ])
  if (operations.kind === 'unavailable') return unread(operations)
  if (records.kind === 'unavailable') return unread(records)
  const { made, blind } = tracked(operations.value)
  const standing = await standingAt(deps, asker, id, made)
  if (standing.kind === 'unavailable') return unavailable(standing.reason)
  const { calls, ...rest } = standing.value
  const impact: Impact = { ...rest, unsettled: [...calls, ...blind] }
  const basis = digest(`${id}\n${canonicalImpact(action, impact)}`)
  const seenSeq = records.value.at(-1)?.seq ?? 0
  return done({ action, open, impact, basis, stays: STAYS, seenSeq, calls })
}
