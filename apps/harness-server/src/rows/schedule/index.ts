import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { CalendarQueries } from '@omne-harness/calendar-contract'
import type { Schedules } from '@omne-harness/drb-contract'
import { drbPortsKey, type DrbPortsService } from '@omne-harness/drb-cordis-contract/cordis'
import { calendarQueryKey } from '@omne-harness/calendar-cordis-contract/cordis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { scheduledDigestExemplar } from './exemplar.ts'
import {
  ScheduleIdSchema,
  ScheduleInstantSchema,
  type ScheduleCallContext,
  type ScheduleCommands,
  type ScheduleDomainError,
  type ScheduleJobs,
  type ScheduleOwner,
  type ScheduleQueries,
} from '@omne-harness/schedule-contract'
import {
  declareScheduleFeatures,
  ScheduleCommandsService,
  ScheduleQueriesService,
  scheduleCommandsKey,
  scheduleCarriersKey,
  scheduleAimsKey,
  scheduleExecutorsKey,
  scheduleJobsKey,
  ScheduleJobsService,
  scheduleProgramsKey,
  scheduleQueriesKey,
} from '@omne-harness/schedule-cordis-contract/cordis'
import {
  assignSystemFeatures,
  retireSystemFeatures,
  type OwnerStanding,
} from '@omne-harness/schedule'
import {
  createScheduleCalendarEnvironment,
  createScheduleLocalApplication,
  type ScheduleLocalApplication,
} from '@omne-harness/schedule-local'
import {
  combinationManifest,
  manifestDigest,
  type DomainRef,
  type SqlStorage,
  type TenantDomainLookup,
} from '@omne-harness/sql-contract'
import { registerKnown } from '@omne-harness/sql-contract/register'
import { storageKey, tenantDomainLookupKey } from '@omne-harness/sql-contract/cordis'
import { tenantStandingKey } from '@omne-harness/identity/cordis'
import type { TenantStandingSource } from '@omne-harness/identity'
import { accountCodec, tenantCodec } from '@omne-harness/legal-identity'
import { z } from 'zod'
import { instantTextOf, runTimeOf } from '../../entry/time.ts'
import { defineRow } from '../../row.ts'
import { environmentOf } from '../calendar/index.ts'
import {
  tenantIndependentSettingsKey,
  type TenantIndependentSettingsService,
} from '../governance/independent-settings-service.ts'
import {
  tenantDomainRegistrationKey,
  type TenantDomainRegistration,
} from '../governance/tenant-domain-registration-service.ts'
import { productionStorageCatalog } from '../storage/production-catalog.ts'
import { localityKey, type HeldJob, type Locality } from '../../locality/index.ts'
import { monotonicClock } from '../../shutdown.ts'
import { ownsSystemOf } from '../../unit-gate.ts'
import { createScheduleAuthorizers } from './authorizer.ts'
import {
  createCarriers,
  executorOf,
  featureSource,
  missingCarriers,
  programExecutorOf,
  type Carriers,
} from './carriers.ts'
import { SCHEDULE_PARTICIPANTS, scheduleDispatchGuards, scheduleGuards } from './guard.ts'
import { namedWorkOf, workReadsOf } from '../session-provider/work-port.ts'
import { scheduleSessionSide } from './session-side.ts'
import { tenantDomainOf } from './tenant-domain.ts'
import { liveCallOrigin } from '../tool-bindings/live-calls.ts'
import { THREAD_IDLE_MS } from '../../local/operator-defaults.ts'

const OWNER = 'harness-server.schedule'

const nowOf = (ctx: Context) => () => ScheduleInstantSchema.parse(instantTextOf(ctx, 'schedule'))

const positive = z.int().min(1)
/** How the dispatcher watches: its round interval, the longest gap still counted as watched, the slots per round, and how long a Job waits for a busy session before it is blocked. */
export const scheduleRowConfig = z.strictObject({
  dispatch: z
    .strictObject({
      intervalMs: positive.default(15_000),
      gapMs: positive.default(120_000),
      roundLimit: positive.max(50).default(20),
      classifyPages: positive.max(100).default(10),
      busyWaitMs: positive.default(30 * 60_000),
    })
    .prefault({}),
  retiredFeatures: z.array(z.string().min(1)).max(50).default(['drb.idle-check', 'drb.settle']),
})
type ScheduleRowConfig = z.infer<typeof scheduleRowConfig>

function ownerOf(tenantRef: string) {
  const tenant = tenantCodec.parse(tenantRef)
  const account = tenant.ok ? accountCodec.encode(tenant.value.account) : undefined
  if (!tenant.ok || account === undefined || !account.ok) return undefined
  return { kind: 'tenant' as const, tenantId: tenantRef, ownerId: account.value }
}

/** Whether the owner may have work accepted now, from identity's current standing of the tenant. */
function standingOf(ctx: Context, tenantRef: string) {
  return async () => {
    const source = ctx.get(tenantStandingKey) as TenantStandingSource | undefined
    const tenant = tenantCodec.parse(tenantRef)
    if (source === undefined || !tenant.ok) return { kind: 'unknown' as const }
    const reading = await source.read({ tenant: tenant.value }).catch(() => undefined)
    if (reading?.kind === 'member') return { kind: 'eligible' as const }
    if (reading?.kind === 'not-member')
      return { kind: 'terminal' as const, reason: 'owner-not-member' }
    return { kind: 'unknown' as const }
  }
}

const unavailable = (requestId: string): ScheduleDomainError => ({
  code: 'provider_failure',
  message: 'the schedule store of this tenant is not available',
  retryable: true,
  requestId,
  details: {},
})

type Listener = Readonly<{ changed(): void; closed(): void }>

class Watchers {
  private readonly byTenant = new Map<string, Set<Listener>>()
  add(tenant: string, listener: Listener): () => void {
    const set = this.byTenant.get(tenant) ?? new Set<Listener>()
    this.byTenant.set(tenant, set)
    set.add(listener)
    return () => set.delete(listener)
  }
  changed(tenant: string): void {
    for (const listener of this.byTenant.get(tenant) ?? []) listener.changed()
  }
  close(): void {
    for (const set of this.byTenant.values()) for (const listener of set) listener.closed()
    this.byTenant.clear()
  }
}

type Host = Readonly<{
  watchers: Watchers
  applicationOf(context: ScheduleCallContext): Promise<ScheduleLocalApplication | undefined>
  intending: Schedules['intending']
  assign(): Promise<void>
  close(): Promise<void>
}>

async function registration() {
  const catalog = await productionStorageCatalog()
  const manifest = combinationManifest({ catalog, participants: SCHEDULE_PARTICIPANTS })
  if (manifest.kind !== 'manifest') throw new Error('schedule combination is not registrable')
  const digest = manifestDigest(manifest.manifest)
  return { combinationVersion: `harness-schedule/${digest.slice(0, 16)}`, manifestDigest: digest }
}

type Place = Readonly<{
  domain: DomainRef
  owner: ScheduleOwner
  tenant: string | null
  watched: string
  standing: () => Promise<OwnerStanding>
  owns: () => Promise<boolean>
}>

export const SYSTEM_SCHEDULE_OWNER = { kind: 'system', systemScopeRef: OWNER } as const
const systemPlace = (owns: Place['owns']): Place => ({
  domain: { scope: { kind: 'system' }, transactionDomain: 'system.schedule' },
  owner: SYSTEM_SCHEDULE_OWNER,
  tenant: null,
  watched: 'system',
  standing: async () => ({ kind: 'eligible' }),
  owns,
})
const SYSTEM_CALLER: ScheduleCallContext = {
  principalRef: OWNER,
  owner: SYSTEM_SCHEDULE_OWNER,
  actor: { kind: 'system', actorRef: OWNER },
  authContextRef: OWNER,
  requestId: `${OWNER}/assign`,
  originatingSessionRef: null,
}

async function tenantPlace(
  ctx: Context,
  tenantRef: string,
  owns: Place['owns'],
): Promise<Place | undefined> {
  const domain = await tenantDomainOf(
    {
      lookup: ctx.get(tenantDomainLookupKey) as TenantDomainLookup,
      registration: ctx.get(tenantDomainRegistrationKey) as TenantDomainRegistration | undefined,
    },
    tenantRef,
  )
  const owner = ownerOf(tenantRef)
  if (domain === undefined || owner === undefined) return undefined
  const standing = standingOf(ctx, tenantRef)
  return { domain, owner, tenant: tenantRef, watched: tenantRef, standing, owns }
}

async function openApplication(
  ctx: Context,
  config: ScheduleRowConfig,
  carriers: Carriers & Readonly<{ changed: (watched: string) => void }>,
  place: Place,
  combination: () => Promise<Readonly<{ combinationVersion: string; manifestDigest: string }>>,
): Promise<ScheduleLocalApplication | undefined> {
  const storage = ctx.get(storageKey) as SqlStorage
  const independent = () =>
    ctx.get(tenantIndependentSettingsKey) as TenantIndependentSettingsService
  const { domain, owner } = place
  const fixed = await combination()
  const registered = await registerKnown(storage, {
    scope: domain.scope,
    transactionDomain: domain.transactionDomain,
    ...fixed,
    participants: SCHEDULE_PARTICIPANTS,
  })
  if (registered.kind !== 'registered') return undefined
  const calendar = ctx.get(calendarQueryKey) as CalendarQueries
  const authorizers = createScheduleAuthorizers({ origin: liveCallOrigin(ctx), now: nowOf(ctx) })
  const features = featureSource(ctx)
  return createScheduleLocalApplication({
    sql: {
      storage,
      scope: domain.scope,
      transactionDomain: domain.transactionDomain,
      ...fixed,
      guards: scheduleGuards,
    },
    worker: { maxConcurrent: 2, maxQueued: 16, idleMs: THREAD_IDLE_MS },
    prediction: {
      calendar,
      environment: createScheduleCalendarEnvironment(environmentOf(independent())),
      basisGuards: {
        prepare: async () => ({ kind: 'ok', value: { guardRef: `${OWNER}/basis` } }),
      },
      monotonicClock: { now: monotonicClock.now },
      versions: { tzdbVersion: `node-${process.versions.tz}`, ruleEngineVersion: `${OWNER}/1` },
      limits: {
        maxCandidates: 10_000,
        maxYears: 10,
        maxExplanations: 10_000,
        maxCalendarCalls: 10_000,
        timeoutMs: 10_000,
      },
    },
    management: {
      authorizer: authorizers.management,
      quota: {
        async inspect(input) {
          const releasing =
            input.request.kind === 'execute' &&
            (input.request.input.action === 'stop' || input.request.input.action === 'discard') &&
            input.current?.quota.kind === 'held'
          return {
            kind: 'ok',
            value: {
              guardRef: `${OWNER}/quota`,
              resultingHolding:
                input.allocatedId !== null
                  ? { kind: 'held', reservationRef: `reservation:${input.allocatedId}` }
                  : releasing
                    ? { kind: 'released', releaseRef: `release:${input.operation.operationRef}` }
                    : null,
            },
          }
        },
      },
      clock: { now: nowOf(ctx) },
      ids: { schedule: () => ScheduleIdSchema.parse(randomUUID()) },
      features,
      reach: async (owner, session) =>
        owner.kind === 'tenant'
          ? ((await scheduleSessionSide(ctx).reach?.(owner.tenantId, session)) ?? 'unknown')
          : 'unknown',
      marks: async (owner, session, kept) =>
        owner.kind === 'tenant'
          ? ((await scheduleSessionSide(ctx).marks?.(owner.tenantId, session, kept)) ?? 'unknown')
          : 'unknown',
    },
    query: {
      authorizer: authorizers.read,
      features,
      limits: {
        timeoutMs: 10_000,
        maxDependencyCalls: 1000,
        maxAgendaSchedules: 1000,
        maxAgendaRows: 5000,
      },
    },
    dispatch: {
      owner,
      guards: scheduleDispatchGuards,
      time: runTimeOf(ctx),
      standing: place.standing,
      missingCarriers: purpose => missingCarriers(carriers, purpose, place.tenant),
      executor: work => executorOf(carriers, work),
      notices: () => carriers.results.notices(),
      carrier: need => carriers.results.delivery(need),
      policy: config.dispatch,
      report: reportOf(ctx),
      changed: () => carriers.changed(place.watched),
      owns: place.owns,
    },
  })
}

const reportOf = (ctx: Context) => (error: unknown) =>
  ctx.logger('schedule').warn('schedule dispatch round failed: %s', String(error))

/** One application per tenant in its own domain, one for the system in `system.schedule` that the release lays out. */
function createHost(ctx: Context, config: ScheduleRowConfig, carriers: Carriers): Host {
  const opened = new Map<string, Promise<ScheduleLocalApplication | undefined>>()
  const watchers = new Watchers()
  let combination:
    | Promise<Readonly<{ combinationVersion: string; manifestDigest: string }>>
    | undefined
  const told = { ...carriers, changed: (watched: string) => watchers.changed(watched) }
  const fixed = () => (combination ??= registration())

  async function openAt(
    key: string,
    place: () => Promise<Place | undefined>,
  ): Promise<ScheduleLocalApplication | undefined> {
    let opening = opened.get(key)
    if (opening === undefined) {
      opening = place()
        .then(found => found && openApplication(ctx, config, told, found, fixed))
        .catch(() => undefined)
      opened.set(key, opening)
    }
    const application = await opening
    if (application === undefined && opened.get(key) === opening) opened.delete(key)
    return application
  }
  const wake = (tenant: string): void =>
    void openTenant(tenant)
      .then(application => application?.wake?.())
      .catch(reportOf(ctx))
  const look = (tenantRef: string): void =>
    void openTenant(tenantRef)
      .then(application => application?.look?.())
      .catch(reportOf(ctx))
  let job: HeldJob | undefined
  ctx.inject([localityKey], child => {
    const locality = child.get(localityKey) as Locality
    // The jobs of a tenant another process wrote: whoever watches them here reads again, and the holder looks again.
    const signal = locality.signal('schedule.elsewhere')
    const unsub = signal.subscribe(tenant => watchers.changed(tenant))
    child.effect(() => {
      const mine = locality.job('schedule', (tenant, reason) => {
        if (reason === 'gained') wake(tenant)
        else look(tenant)
      })
      job = mine
      return () => {
        mine.withdraw()
        job = undefined
      }
    }, 'schedule.tenant-job')
    child.effect(
      () => () => {
        unsub()
        signal.withdraw()
      },
      'schedule.elsewhere',
    )
  })
  const system = systemPlace(ownsSystemOf(ctx.get(storageKey) as SqlStorage))
  function openTenant(tenantRef: string) {
    return openAt(`tenant:${tenantRef}`, () =>
      tenantPlace(ctx, tenantRef, () => job?.owns(tenantRef) ?? Promise.resolve(false)),
    )
  }
  const openSystem = () => openAt('system', async () => system)

  return {
    watchers,
    async assign() {
      const system = await openSystem()
      if (system === undefined) {
        ctx.logger('schedule').warn('the system schedule application could not be opened')
        return
      }
      const subscribe: ScheduleCommands['subscribe'] = (c, i) => system.commands.subscribe(c, i)
      const assigned = await assignSystemFeatures(
        { features: featureSource(ctx), subscribe },
        SYSTEM_CALLER,
      )
      const failed =
        assigned === 'unreadable'
          ? ['the feature catalog']
          : assigned.filter(each => each.outcome === 'refused' || each.outcome === 'unknown')
      for (const each of failed)
        ctx.logger('schedule').warn('a system feature was not laid out: %s', JSON.stringify(each))
      const retired = await retireSystemFeatures(
        {
          list: (c, i) => system.queries.list(c, i),
          execute: (c, i) => system.commands.execute(c, i),
        },
        SYSTEM_CALLER,
        config.retiredFeatures,
      )
      const kept =
        retired === 'unreadable'
          ? ['the schedules of the system']
          : retired.filter(each => each.outcome !== 'stopped')
      for (const each of kept)
        ctx
          .logger('schedule')
          .warn('a retired system feature was not stopped: %s', JSON.stringify(each))
    },
    async intending(tenantRef, drb) {
      const owner = ownerOf(tenantRef)
      if (owner === undefined) return { kind: 'read', value: [] }
      const application = await openTenant(tenantRef)
      const read = await application?.intending(owner, drb)
      if (read?.kind === 'ok') return { kind: 'read', value: read.value }
      return { kind: 'unavailable', reason: 'the schedules of the tenant cannot be read now' }
    },
    async applicationOf(context) {
      const { owner } = context
      if (owner.kind === 'tenant') return openTenant(owner.tenantId)
      return owner.systemScopeRef === OWNER ? openSystem() : undefined
    },
    async close() {
      job?.withdraw()
      watchers.close()
      const all = await Promise.all(opened.values())
      opened.clear()
      await Promise.all(all.map(application => application?.close()))
    },
  }
}

/** Each call goes to the application of its owner; another owner's store is never asked. */
class Commands extends ScheduleCommandsService {
  readonly create: ScheduleCommands['create']
  readonly execute: ScheduleCommands['execute']
  readonly queryOperation: ScheduleCommands['queryOperation']
  readonly subscribe: ScheduleCommands['subscribe']
  readonly changeSubscription: ScheduleCommands['changeSubscription']
  constructor(ctx: Context, host: Host) {
    super(ctx)
    const via =
      <I, R>(
        call: (
          application: ScheduleLocalApplication,
          context: ScheduleCallContext,
          input: I,
        ) => Promise<R>,
        refused: (requestId: string) => R,
      ) =>
      async (context: ScheduleCallContext, input: I) => {
        const application = await host.applicationOf(context)
        return application === undefined
          ? refused(context.requestId)
          : call(application, context, input)
      }
    const rejected = (requestId: string) => ({
      kind: 'rejected' as const,
      error: unavailable(requestId),
    })
    const failed = (requestId: string) => ({
      kind: 'error' as const,
      error: unavailable(requestId),
    })
    const managed =
      <I, R>(run: (context: ScheduleCallContext, input: I) => Promise<R>) =>
      async (context: ScheduleCallContext, input: I) => {
        try {
          return await run(context, input)
        } finally {
          const { owner } = context
          if (owner.kind === 'tenant')
            ctx.parallel('schedule-cordis-contract/managed', owner.tenantId)
        }
      }
    this.create = managed(via((a, c, i) => a.commands.create(c, i), rejected))
    this.execute = managed(via((a, c, i) => a.commands.execute(c, i), rejected))
    this.queryOperation = via((a, c, i) => a.commands.queryOperation(c, i), failed)
    this.subscribe = managed(via((a, c, i) => a.commands.subscribe(c, i), rejected))
    this.changeSubscription = managed(
      via((a, c, i) => a.commands.changeSubscription(c, i), rejected),
    )
  }
}

class Queries extends ScheduleQueriesService {
  readonly list: ScheduleQueries['list']
  readonly get: ScheduleQueries['get']
  readonly revisions: ScheduleQueries['revisions']
  readonly executions: ScheduleQueries['executions']
  readonly agenda: ScheduleQueries['agenda']
  readonly preview: ScheduleQueries['preview']
  readonly features: ScheduleQueries['features']
  constructor(ctx: Context, host: Host) {
    super(ctx)
    const via =
      <I, R>(
        call: (queries: ScheduleQueries, context: ScheduleCallContext, input: I) => Promise<R>,
      ) =>
      async (context: ScheduleCallContext, input: I) => {
        const application = await host.applicationOf(context)
        return application === undefined
          ? ({ kind: 'error', error: unavailable(context.requestId) } as R)
          : call(application.queries, context, input)
      }
    this.list = via((q, c, i) => q.list(c, i))
    this.get = via((q, c, i) => q.get(c, i))
    this.revisions = via((q, c, i) => q.revisions(c, i))
    this.executions = via((q, c, i) => q.executions(c, i))
    this.agenda = via((q, c, i) => q.agenda(c, i))
    this.preview = via((q, c, i) => q.preview(c, i))
    this.features = via((q, c, i) => q.features(c, i))
  }
}

class Jobs extends ScheduleJobsService {
  readonly get: ScheduleJobs['get']
  readonly cancel: ScheduleJobs['cancel']
  readonly queryCancel: ScheduleJobs['queryCancel']
  readonly start: ScheduleJobs['start']
  readonly queryStart: ScheduleJobs['queryStart']
  readonly ofExecution: ScheduleJobs['ofExecution']
  constructor(ctx: Context, host: Host) {
    super(ctx)
    const via =
      <I, R>(call: (jobs: ScheduleJobs, context: ScheduleCallContext, input: I) => Promise<R>) =>
      async (context: ScheduleCallContext, input: I) => {
        const jobs = (await host.applicationOf(context))?.jobs
        return jobs === undefined
          ? ({ kind: 'error', error: unavailable(context.requestId) } as R)
          : call(jobs, context, input)
      }
    this.get = via((j, c, i) => j.get(c, i))
    this.cancel = via((j, c, i) => j.cancel(c, i))
    this.queryCancel = via((j, c, i) => j.queryCancel(c, i))
    this.start = via((j, c, i) => j.start(c, i))
    this.queryStart = via((j, c, i) => j.queryStart(c, i))
    this.ofExecution = via(async (j, c, i) => {
      const tenant = c.owner.kind === 'tenant' ? c.owner.tenantId : ''
      const at = await namedWorkOf(workReadsOf(ctx)).lineOf(tenant, i.executionRef)
      if (at.kind === 'unavailable') return { kind: 'error', error: unavailable(c.requestId) }
      return j.ofExecution(c, { ...i, executionRef: at.kind === 'line' ? at.line : i.executionRef })
    })
    this.watch = (tenant, listener) => host.watchers.add(tenant, listener)
  }
  readonly watch: ScheduleJobsService['watch']
}

export const scheduleRow = defineRow({
  row: 'schedule',
  implementation: 'real',
  swap: 'rerun',
  manifest: {
    provides: [
      scheduleCommandsKey,
      scheduleQueriesKey,
      scheduleJobsKey,
      scheduleProgramsKey,
      scheduleExecutorsKey,
      scheduleAimsKey,
      scheduleCarriersKey,
    ],
    injects: [
      storageKey,
      tenantDomainLookupKey,
      tenantStandingKey,
      calendarQueryKey,
      tenantIndependentSettingsKey,
      dynamisKey,
    ],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'body', phase: 'composition' },
  Config: scheduleRowConfig,
  async body(ctx, raw) {
    const carriers = createCarriers(ctx)
    carriers.executors.register('program', programExecutorOf(carriers))
    declareScheduleFeatures(ctx)
    ;(ctx.get(dynamisKey) as DynamisService).put([scheduledDigestExemplar])
    const host = createHost(ctx, scheduleRowConfig.parse(raw ?? {}), carriers)
    new Commands(ctx, host)
    new Queries(ctx, host)
    new Jobs(ctx, host)
    ctx.inject([drbPortsKey], child => {
      ;(child.get(drbPortsKey) as DrbPortsService).attach('schedules', {
        intending: (tenant, drb) => host.intending(tenant, drb),
      })
    })
    return {
      /** After every row applied, so the programs, carriers and features rows put are there for the first round. */
      async start() {
        void host
          .assign()
          .catch((error: unknown) =>
            ctx.logger('schedule').warn('system features were not laid out: %s', String(error)),
          )
      },
      async stop() {
        await host.close()
        return { kind: 'settled' }
      },
    }
  },
})
