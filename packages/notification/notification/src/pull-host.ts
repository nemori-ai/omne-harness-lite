import {
  BODY_CEILING,
  SOURCE_DOWN_TYPE,
  eventTypeNameSchema,
  type Instant,
  type NotificationDemand,
  type NotificationSending,
  type PulledEvent,
  type PullState,
  type SourceDeclaration,
  type SourceName,
  type StandingItem,
  type StandingRead,
  type TenantId,
} from '@omne-harness/notification-contract'
import type { Clock } from './ports.ts'
import { afterPull, firstPullState, pullDue, readPullAnswer, type PullOutcome } from './pulling.ts'
import type { NotificationStore } from './store.ts'

export type PullHostDependencies = Readonly<{
  /** The sources placed for this tenant now; the host looks only at the ones that declare a pull. */
  sources(tenant: TenantId): readonly SourceDeclaration[]
  demand: Pick<NotificationDemand, 'wanted'>
  store: Pick<NotificationStore, 'pullStates' | 'setPullState'>
  sending: Pick<NotificationSending, 'send'>
  clock: Clock
  principal: unknown
  timeoutMs: number
  report?: (line: string) => void
}>

export type PullHost = Readonly<{
  /** Pulls every source of the tenant that is due; answers when to look again, or null when nothing waits. */
  look(tenant: TenantId): Promise<Instant | null>
  /** One standing item 信源断了 for each pulling source whose pulls failed as many times as they may. */
  troubles(tenant: TenantId): Promise<StandingRead>
}>

/** How long the host waits for one pull before it counts as a failure. */
export const PULL_TIMEOUT_MS = 30_000
const TITLE_MAX = 200
const clip = (text: string, max: number): string => Array.from(text).slice(0, max).join('')
const FAILED: PullOutcome = { kind: 'failed' }
const KEPT: PullOutcome = { kind: 'kept' }
const UNKNOWN = { kind: 'unknown' } as const

const earliest = (instants: readonly (Instant | null)[]): Instant | null =>
  instants.reduce<Instant | null>(
    (first, at) => (at !== null && (first === null || at < first) ? at : first),
    null,
  )

const pulling = (deps: PullHostDependencies, tenant: TenantId): readonly SourceDeclaration[] =>
  deps.sources(tenant).filter(source => source.pull !== undefined)

async function within(work: () => Promise<unknown>, timeoutMs: number): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<typeof FAILED>(resolve => {
    timer = setTimeout(() => resolve(FAILED), timeoutMs)
  })
  try {
    return await Promise.race([work(), timeout])
  } finally {
    clearTimeout(timer)
  }
}

export function createPullHost(deps: PullHostDependencies): PullHost {
  const inFlight = new Set<string>()
  const report = deps.report ?? (() => {})

  async function hand(
    tenant: TenantId,
    source: SourceName,
    events: readonly PulledEvent[],
  ): Promise<boolean> {
    const context = { tenant, subject: null, actor: { kind: 'system', source } } as const
    for (const event of events) {
      const request = {
        identity: { tenant, source, eventId: event.id },
        event: {
          type: event.type,
          subject: event.subject,
          at: event.at,
          content: {
            title: clip(event.title, TITLE_MAX),
            body: clip(event.body, BODY_CEILING),
            locator: event.locator,
          },
          replaceKey: null,
          renotify: false,
          named: [],
          origin: null,
        },
      }
      const answer = await deps.sending.send(context, request).catch(() => UNKNOWN)
      if (answer.kind === 'refused')
        report(`pulled event ${event.id} of ${source} refused: ${String(answer.reason)}`)
      else if (answer.kind !== 'done') return false
    }
    return true
  }

  async function pullOnce(
    tenant: TenantId,
    source: SourceDeclaration,
    state: PullState,
  ): Promise<PullOutcome> {
    const pull = source.pull!
    const input = { principal: deps.principal, tenant, cursor: state.cursor }
    const answer = await within(() => pull(input), deps.timeoutMs).catch(() => FAILED)
    if (answer === FAILED) return FAILED
    const read = readPullAnswer(answer)
    if (read === null) return FAILED
    const handed = await hand(tenant, source.name, read.events)
    return handed ? { kind: 'pulled', cursor: read.cursor } : KEPT
  }

  async function lookAt(
    tenant: TenantId,
    source: SourceDeclaration,
    known: PullState | undefined,
  ): Promise<Instant | null> {
    const events = source.types.filter(type => type.kind.kind === 'event').map(type => type.name)
    const demand = await deps.demand.wanted(tenant, source.name, events)
    if (demand === 'unavailable') return null
    const wanted = demand.wanted.length > 0
    const state = known ?? firstPullState(source.name)
    const slot = JSON.stringify([tenant, source.name])
    if (!pullDue(state, wanted, deps.clock.now()) || inFlight.has(slot))
      return wanted ? earliest([state.nextAt, demand.changesAt]) : demand.changesAt
    inFlight.add(slot)
    try {
      const freshRead = await deps.store.pullStates(tenant)
      const latest =
        freshRead.kind === 'read'
          ? (freshRead.value.find(each => each.source === source.name) ?? state)
          : state
      if (!pullDue(latest, wanted, deps.clock.now()))
        return wanted ? earliest([latest.nextAt, demand.changesAt]) : demand.changesAt
      const outcome = await pullOnce(tenant, source, latest)
      const next = afterPull(latest, outcome, source.pullEveryMs ?? 0, deps.clock.now())
      await deps.store.setPullState(tenant, { state: next })
      return earliest([next.nextAt, demand.changesAt])
    } finally {
      inFlight.delete(slot)
    }
  }

  return {
    async look(tenant) {
      const sources = pulling(deps, tenant)
      if (sources.length === 0) return null
      const read = await deps.store.pullStates(tenant)
      if (read.kind === 'unavailable') return null
      const known = new Map(read.value.map(state => [state.source, state]))
      const next = await Promise.all(
        sources.map(source => lookAt(tenant, source, known.get(source.name))),
      )
      return earliest(next)
    },
    async troubles(tenant) {
      const sources = pulling(deps, tenant)
      if (sources.length === 0) return { kind: 'ok', items: [] }
      const read = await deps.store.pullStates(tenant)
      if (read.kind === 'unavailable') return { kind: 'unknown' }
      const items: StandingItem[] = sources.flatMap(source => {
        const state = read.value.find(each => each.source === source.name)
        if (state === undefined || state.downSince === null) return []
        return [
          {
            id: `source-down:${source.name}`,
            source: source.name,
            type: eventTypeNameSchema.parse(SOURCE_DOWN_TYPE),
            subject: null,
            title: `${source.label} 拉不到了：连续失败 ${state.failures} 次`,
            locator: null,
            since: state.downSince,
          },
        ]
      })
      return { kind: 'ok', items }
    },
  }
}
