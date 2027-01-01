import { Service, type Context } from '@deepseek-ai/cordis'
import type { TenantId } from '@omne-harness/legal-identity'
import type {
  CommitNotice,
  CommitPosition,
  DomainRef,
  StorageNotices,
} from '@omne-harness/sql-contract'
import { heldTenants, inTurn, markOf } from '../rows/work-unit/held-tenants.ts'
import { NOTICED_AFTER_MS, noticedTenants } from '../rows/work-unit/held-outbox.ts'
import { textOf, type TenantJob } from '../rows/work-unit/tenant-jobs.ts'
import { TenantViews } from '../rows/work-unit/tenant-views.ts'
import type { TenantStand, UnitHold } from '../unit-gate.ts'
import { createBody, type BodyPeers } from './body.ts'
import { createLimit } from './limit.ts'
import type {
  BodyHandle,
  Heeded,
  HeldJob,
  HeldSystemJob,
  Here,
  JobReason,
  JobRun,
  Limit,
  Locality,
  Signal,
  SystemJobRun,
  TenantViewHandle,
  UnitRef,
  ViewSource,
} from './types.ts'

export * from './types.ts'
export { createBody, type BodyPeers } from './body.ts'
export { createLimit } from './limit.ts'
export {
  isPackedPrincipal,
  packVerifiedPrincipal,
  unpackVerifiedPrincipal,
  type PackedPrincipal,
} from './principal-wire.ts'
export { collectAcrossSlots, findAcrossSlots } from './slot-fanout.ts'
export { mergedPages, type MergedPagesInput, type PageRead, type SlotPage } from './slot-pages.ts'
export {
  collectOnSlots,
  findOnSlots,
  pagesOnSlots,
  type Outcome,
  type OutcomeRules,
  type PagedQuery,
  type SlotRead,
} from './slot-outcomes.ts'
export {
  createSlotReads,
  type PrincipalCallsOptions,
  type SlotAccess,
  type SlotReadOp,
  type SlotReads,
  type SlotReadsOptions,
} from './slot-reads.ts'
export { createSessionCalls, type SessionCalls } from './session-calls.ts'
export { createTenantCalls, type TenantCalls } from './tenant-calls.ts'
export { createSlotWords, type SlotWords } from './slot-words.ts'
export { createSlotStreams, type SlotStreams, type SlotStreamsOptions } from './slot-streams.ts'

export type LocalityPorts = Readonly<{
  jobs: Readonly<{ contribute(job: TenantJob): () => void }>
  unit(tenant: string): Promise<boolean>
  system(): Promise<boolean>
  stand: TenantStand
  heldSince?(tenant: string): number | undefined
  tenants(): Promise<readonly string[]>
  notices: StorageNotices
  /** The system domains whose commits hold no work of a tenant: the jobs of tenants do not look for them. */
  noTenantWorkIn?: readonly DomainRef[]
  peers: () => BodyPeers
  slots?: () => readonly string[]
  workers?: number
  after(ms: number, run: () => void): () => void
}>

const HELD: UnitHold = { kind: 'held' }
const UNREAD: UnitHold = {
  kind: 'unavailable',
  diagnostic: 'the views of the tenant could not be read',
}

function invokeSafely(call: () => unknown): void {
  try {
    void Promise.resolve(call()).catch(() => undefined)
  } catch {
    // Job and signal callbacks swallow transient errors and retry on next wake or beat.
  }
}

const isIn = (domains: readonly DomainRef[], { scope, transactionDomain }: DomainRef): boolean =>
  domains.some(
    each => each.scope.kind === scope.kind && each.transactionDomain === transactionDomain,
  )

function systemNoticed(
  ports: Pick<LocalityPorts, 'notices' | 'after'>,
  hears: (domain: DomainRef) => boolean,
  onCommit: () => void,
  onResubscribed: () => void,
): () => void {
  let cancelTimer: (() => void) | undefined
  const unsub = ports.notices.subscribe((notice: CommitNotice) => {
    if ('kind' in notice) return onResubscribed()
    const { own, domain } = notice
    if (own === true || domain.scope.kind !== 'system' || !hears(domain)) return
    if (cancelTimer !== undefined) return
    cancelTimer = ports.after(NOTICED_AFTER_MS, () => {
      cancelTimer = undefined
      onCommit()
    })
  })
  return () => {
    unsub()
    cancelTimer?.()
  }
}

export interface LocalityRuntime extends Locality {
  standFor(tenant: string, ownerGone: boolean): Promise<UnitHold>
  close(): void
}

function makeTenantJob(ports: LocalityPorts, key: string, run: JobRun): HeldJob {
  const fire = (tenant: string, reason: JobReason): void => invokeSafely(() => run(tenant, reason))
  const held = heldTenants(ports.jobs, key, tenant => fire(textOf(tenant), 'gained'))
  const unnoticed = noticedTenants(
    ports,
    tenant => {
      if (held.tenants().includes(tenant)) fire(tenant, 'noticed')
    },
    () => {
      for (const tenant of held.tenants()) fire(tenant, 'resubscribed')
    },
  )
  const systemUnnoticed = systemNoticed(
    ports,
    domain => !isIn(ports.noTenantWorkIn ?? [], domain),
    () => {
      for (const tenant of held.tenants()) fire(tenant, 'noticed')
    },
    () => undefined,
  )
  const owns = async (tenant: TenantId | string): Promise<boolean> => {
    if (await held.owns(tenant)) return true
    const mark = markOf(tenant)
    return mark === undefined ? false : ports.unit(mark).catch(() => false)
  }
  return {
    owns,
    holding(tenant: TenantId | string): boolean {
      const mark = markOf(tenant)
      return mark !== undefined && held.tenants().includes(mark)
    },
    tenants: () => held.tenants(),
    async wake(tenant: TenantId | string): Promise<void> {
      const mark = markOf(tenant)
      if (mark === undefined) return
      if (await owns(mark)) fire(mark, 'woken')
    },
    withdraw(): void {
      systemUnnoticed()
      unnoticed()
      held.withdraw()
    },
  }
}

function makeSystemJob(
  ports: LocalityPorts,
  run: SystemJobRun,
  lost: () => void = () => undefined,
): HeldSystemJob {
  let active = false
  const checkAndFire = async (reason: JobReason): Promise<void> => {
    const mine = await ports.system().catch(() => false)
    if (!mine) {
      active = false
      return invokeSafely(lost)
    }
    const effective: JobReason = !active && reason !== 'woken' ? 'gained' : reason
    active = true
    invokeSafely(() => run(effective))
  }
  const unsub = systemNoticed(
    ports,
    () => true,
    () => void checkAndFire('noticed'),
    () => void checkAndFire('resubscribed'),
  )
  void checkAndFire('gained')
  return {
    owns: () => ports.system().catch(() => false),
    async wake(): Promise<void> {
      await checkAndFire('woken')
    },
    withdraw(): void {
      unsub()
      active = false
    },
  }
}

function makeSignal(ports: LocalityPorts, heeds: Heeded): Signal {
  const listeners = new Set<(tenant: string) => void>()
  const notifyAll = (tenant: string): void => {
    for (const listener of listeners) invokeSafely(() => listener(tenant))
  }
  const everyTenant = (): void =>
    void ports
      .tenants()
      .then(list => {
        for (const tenant of list) notifyAll(tenant)
      })
      .catch(() => undefined)
  const unnoticed =
    'participants' in heeds
      ? noticedTenants(ports, notifyAll, everyTenant, heeds.participants)
      : systemNoticed(ports, domain => isIn([heeds.domain], domain), everyTenant, everyTenant)
  return {
    emit(tenant: string): void {
      notifyAll(tenant)
    },
    subscribe(listener: (tenant: string) => void): () => void {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    withdraw(): void {
      unnoticed()
      listeners.clear()
    },
  }
}

export function createLocality(ports: LocalityPorts): LocalityRuntime {
  const jobs = inTurn(ports.jobs)
  const views = new TenantViews()
  const drops = new Set<(unit: UnitRef) => void>()
  let unfollowViews: (() => void) | undefined

  const ensureViewsFollowed = (): void => {
    unfollowViews ??= noticedTenants(
      ports,
      (ref: string, at?: CommitPosition) =>
        void (at === undefined ? views.reread(ref) : views.caughtUp(ref, at, at)),
      () => void views.lost(),
    )
  }

  const dropUnit = (unit: UnitRef): void => {
    for (const drop of drops) {
      try {
        drop(unit)
      } catch {
        // Every registered body still drops its entry.
      }
    }
  }

  const ownsTenant = (tenant: string): Promise<boolean> => ports.unit(tenant).catch(() => false)
  const ownsSystem = (): Promise<boolean> => ports.system().catch(() => false)

  const caughtUp = async (tenant: string): Promise<void> => {
    await views.reread(tenant)
  }

  return {
    view(_name: string, source: ViewSource): TenantViewHandle {
      const leave = views.add(source)
      ensureViewsFollowed()
      return {
        caughtUp,
        withdraw(): void {
          leave()
          if (views.size > 0) return
          unfollowViews?.()
          unfollowViews = undefined
        },
      }
    },
    caughtUp,
    job: (key, run) => makeTenantJob({ ...ports, jobs }, key, run),
    systemJob: (_key, run, lost) => makeSystemJob(ports, run, lost),
    signal: (_name, heeds) => makeSignal(ports, heeds),
    body: (topic, of, here) => createBody(ports.peers, drops, topic, of, here),
    onUnitDrop(listener: (unit: UnitRef) => void): () => void {
      drops.add(listener)
      return () => {
        drops.delete(listener)
      }
    },
    dropUnit,
    limit: (name, count) =>
      createLimit(ports.peers, () => ports.slots?.() ?? [], drops, name, count),
    slots: () => ports.slots?.() ?? [],
    workers: () => ports.workers ?? 1,
    selfSlot: () => ports.peers().self,
    ownsTenant,
    heldSince: tenant => ports.heldSince?.(tenant),
    ownsSystem,
    async standFor(tenant: string, ownerGone: boolean): Promise<UnitHold> {
      const answer = await ports.stand(tenant, ownerGone)
      if (answer.kind === 'unavailable') return answer
      if (answer.kind === 'held') return { kind: 'elsewhere', owner: answer.owner }
      const { committed, lastByOthers } = answer
      const needed = { generation: committed.generation, seq: lastByOthers }
      return (await views.caughtUp(tenant, needed, committed)) ? HELD : UNREAD
    },
    close(): void {
      unfollowViews?.()
      unfollowViews = undefined
      drops.clear()
    },
  }
}

export class LocalityService extends Service implements Locality {
  static readonly provide = 'locality'
  private readonly runtime: LocalityRuntime

  constructor(ctx: Context, runtime: LocalityRuntime) {
    super(ctx, LocalityService.provide)
    this.runtime = runtime
  }

  view(name: string, source: ViewSource): TenantViewHandle {
    return this.runtime.view(name, source)
  }

  caughtUp(tenant: string): Promise<void> {
    return this.runtime.caughtUp(tenant)
  }

  job(key: string, run: JobRun): HeldJob {
    return this.runtime.job(key, run)
  }

  systemJob(key: string, run: SystemJobRun, lost?: () => void): HeldSystemJob {
    return this.runtime.systemJob(key, run, lost)
  }

  signal(name: string, heeds: Heeded): Signal {
    return this.runtime.signal(name, heeds)
  }

  body<A, R>(topic: string, of: (asking: A) => UnitRef, here: Here<A, R>): BodyHandle<A, R> {
    return this.runtime.body(topic, of, here)
  }

  onUnitDrop(listener: (unit: UnitRef) => void): () => void {
    return this.runtime.onUnitDrop(listener)
  }

  dropUnit(unit: UnitRef): void {
    this.runtime.dropUnit(unit)
  }

  limit(name: string, count: (key: string) => number): Limit {
    return this.runtime.limit(name, count)
  }

  slots(): readonly string[] {
    return this.runtime.slots()
  }

  workers(): number {
    return this.runtime.workers()
  }

  selfSlot(): string | undefined {
    return this.runtime.selfSlot()
  }

  ownsTenant(tenant: string): Promise<boolean> {
    return this.runtime.ownsTenant(tenant)
  }

  heldSince(tenant: string): number | undefined {
    return this.runtime.heldSince(tenant)
  }

  ownsSystem(): Promise<boolean> {
    return this.runtime.ownsSystem()
  }
}

export const localityKey = LocalityService.provide

const nowhere = async (): Promise<boolean> => false

export const localityUnavailable: Locality = Object.freeze({
  view: () => ({ caughtUp: async () => undefined, withdraw: () => undefined }),
  caughtUp: async () => undefined,
  job: () => ({
    owns: nowhere,
    holding: () => false,
    tenants: () => [],
    wake: async () => undefined,
    withdraw: () => undefined,
  }),
  systemJob: () => ({ owns: nowhere, wake: async () => undefined, withdraw: () => undefined }),
  signal: () => ({
    emit: () => undefined,
    subscribe: () => () => undefined,
    withdraw: () => undefined,
  }),
  body: () => ({
    ask: async () => ({ kind: 'unavailable' as const, diagnostic: 'locality_unavailable' }),
    withdraw: () => undefined,
  }),
  onUnitDrop: () => () => undefined,
  dropUnit: () => undefined,
  limit: () => ({ elsewhere: async () => 0, withdraw: () => undefined }),
  slots: () => [],
  workers: () => 1,
  selfSlot: () => undefined,
  ownsTenant: nowhere,
  heldSince: () => undefined,
  ownsSystem: nowhere,
})
