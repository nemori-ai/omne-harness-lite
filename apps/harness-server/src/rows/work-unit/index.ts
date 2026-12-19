import type { Context } from '@deepseek-ai/cordis'
import { defineEntry } from '@omne-harness/assembly-cordis/cordis'
import type { DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { dynamisKey } from '@omne-harness/dynamis-cordis/cordis'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { SqlStorage, TenantDomains } from '@omne-harness/sql-contract'
import { storageKey, tenantDomainsKey } from '@omne-harness/sql-contract/cordis'
import { noticesOf } from '@omne-harness/sqlite-provider'
import { unitPeersOf } from '@omne-harness/sqlite-provider/cordis'
import { every } from '@omne-harness/time-source'
import { z } from 'zod'
import { TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY } from '../../entry/tenant-domain-scanner.ts'
import { runTimeOf } from '../../entry/time.ts'
import {
  createLocality,
  LocalityService,
  localityKey,
  localityUnavailable,
  type Locality,
} from '../../locality/index.ts'
import { defineRow, type RowEntry } from '../../row.ts'
import { monotonicClock } from '../../shutdown.ts'
import {
  ownsSystemOf,
  ownsTenantOf,
  TENANT_GATE_KEY,
  tenantStandOf,
  type TenantGate,
} from '../../unit-gate.ts'
import { governanceUnitsKey } from '../governance/index.ts'
import { beatsOf, claiming, standClaiming } from './beats.ts'
import { readSlots } from './read-slots.ts'
import { markOf } from './held-tenants.ts'
import {
  beatTenantJobs,
  TenantJobsService,
  tenantJobsKey,
  tenantJobsOf,
  textOf,
  type TenantJobPorts,
} from './tenant-jobs.ts'

export { tenantJobsKey, TenantJobsService, tenantJobsOf, textOf } from './tenant-jobs.ts'

export const workUnitConfig = z.strictObject({
  tickMs: z.number().int().min(1000).max(2_147_483_647).default(15_000),
  othersCommit: z.boolean().default(false),
  workers: z.number().int().min(1).max(1024).optional(),
})

export function withClaimed(
  listed: readonly TenantId[] | undefined,
  claimed: readonly string[],
): TenantId[] | undefined {
  if (listed === undefined) return undefined
  const known = new Set(listed.map(textOf))
  const added = claimed.flatMap(text => {
    const parsed = tenantCodec.parse(text)
    return parsed.ok && !known.has(textOf(parsed.value)) ? [parsed.value] : []
  })
  return [...listed, ...added]
}

/** The commits a holder is told of: the storage's when other processes commit in its tenants; alone, none, for every commit is its own. */
export const noticesToHolder = (storage: SqlStorage, othersCommit: boolean) =>
  othersCommit ? noticesOf(storage) : undefined

const INJECTS = [
  tenantDomainsKey,
  TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY,
  dynamisKey,
  governanceUnitsKey,
  storageKey,
]

/** The tenants the directory lists now; undefined when it cannot say, which is not listing none. */
export async function tenantsOf(
  directory: TenantDomains<unknown>,
  scanner: unknown,
): Promise<TenantId[] | undefined> {
  const listing = await directory.enumerate({ principal: scanner }).catch(() => null)
  if (listing?.kind !== 'ready') return undefined
  return listing.entries.flatMap(({ tenant, domain }): TenantId[] => {
    const parsed = tenantCodec.parse(tenant)
    return domain.scope.kind === 'tenant' && parsed.ok ? [parsed.value] : []
  })
}

type GovernanceUnits = Readonly<{
  provider(tenantRef: string): Promise<'provider' | 'reader' | 'unknown'>
  claimed(tenantRef: string): void
}>

/** The tenant unit is held by the process that opened the tenant's governance as its provider; every other
 *  process reads only. A tenant whose governance is not open here yet is asked again. */
export function tenantHold(units: Pick<GovernanceUnits, 'provider'>): TenantJobPorts['hold'] {
  return async tenant => {
    const encoded = tenantCodec.encode(tenant)
    if (!encoded.ok) return 'unavailable'
    const opened = await units.provider(encoded.value).catch(() => 'unknown' as const)
    if (opened === 'unknown') return 'unavailable'
    return opened === 'provider' ? 'held' : 'elsewhere'
  }
}

/** The entries of the row: with no generation serving, a contribution joins nothing and no tenant is this process's. */
function workUnitEntries(): RowEntry[] {
  const drain = {
    drainTimeoutMs: 10_000,
    clock: { delay: (ms: number) => monotonicClock.after(ms).promise },
  }
  return [
    defineEntry<Pick<TenantJobsService, 'contribute'>>({
      key: tenantJobsKey,
      unavailable: { contribute: () => () => undefined },
      ...drain,
    }),
    defineEntry<Locality>({
      key: localityKey,
      unavailable: localityUnavailable,
      ...drain,
    }),
  ]
}

/** Which process runs the tenant-wide work: the one that holds the tenant unit, and only it. */
export const workUnitRow = defineRow({
  row: 'work-unit',
  implementation: 'real',
  swap: 'implementation',
  manifest: {
    provides: [tenantJobsKey, localityKey],
    injects: INJECTS,
    sameProviderGroup: null,
  },
  contracts: {
    [tenantJobsKey]: `${tenantJobsKey}/1`,
    [localityKey]: `${localityKey}/1`,
  },
  entries: workUnitEntries(),
  lifecycle: { kind: 'none' },
  plugin: {
    name: 'work-unit',
    inject: INJECTS,
    Config: workUnitConfig,
    apply(ctx: Context, raw: unknown) {
      const { tickMs, othersCommit, workers } = workUnitConfig.parse(raw)
      const jobs = new TenantJobsService(ctx)
      const storage = ctx.get(storageKey) as SqlStorage
      const logger = ctx.logger('work-unit')
      const directory = ctx.get(tenantDomainsKey) as TenantDomains<unknown>
      const scanner: unknown = ctx.get(TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY)
      const units = ctx.get(governanceUnitsKey) as GovernanceUnits
      const tree = ctx.get(dynamisKey) as DynamisService
      const running: TenantJobPorts['running'] = new Map()
      const { beat } = beatsOf(claimed =>
        beatTenantJobs({
          jobs: () => tenantJobsOf(tree),
          tenants: async () => withClaimed(await tenantsOf(directory, scanner), claimed),
          hold: tenantHold(units),
          running,
          log: line => logger.info(line),
          warn: line => logger.warn(line),
        }),
      )
      const runs = (tenant: string): boolean => {
        const mark = markOf(tenant)
        return [...running.values()].some(each => textOf(each.tenant) === mark)
      }
      const claims = claiming(runs, tenant => units.claimed(tenant), beat)
      const owns = ownsTenantOf(storage)
      const stand = tenantStandOf(storage)
      const held = unitPeersOf(storage)
      const { leftBy } = storage as { leftBy?: (owner: string) => Promise<readonly string[]> }
      const read = held === undefined ? undefined : readSlots(held, workers ?? 1, leftBy)
      const peers = read?.peers
      const runtime = createLocality({
        jobs,
        unit: async tenant => claims(tenant, await owns(tenant)),
        system: ownsSystemOf(storage),
        stand: stand === undefined ? undefined : standClaiming(stand, claims),
        tenants: async () => ((await tenantsOf(directory, scanner)) ?? []).map(textOf),
        notices: noticesToHolder(storage, othersCommit),
        peers: () => peers,
        slots: () => read?.slots() ?? [],
        workers: workers ?? 1,
        after: (ms, run) => runTimeOf(ctx).after(ms, run, { background: true }),
      })
      new LocalityService(ctx, runtime)
      ctx.effect(() => () => runtime.close(), 'work-unit.locality')
      const gate: TenantGate = (tenant, ownerGone) => runtime.standFor(tenant, ownerGone)
      if (stand !== undefined) ctx.provide(TENANT_GATE_KEY, gate)
      ctx.effect(() => {
        const time = runTimeOf(ctx)
        const learnt = (): void => void read?.learn().catch(() => undefined)
        const first = time.after(0, beat, { background: true })
        const periodic = every(time, tickMs, beat, { background: true })
        const slots = every(time, tickMs, learnt, { background: true })
        learnt()
        return () => {
          first()
          periodic()
          slots()
        }
      }, 'work-unit.beat')
    },
  },
})
