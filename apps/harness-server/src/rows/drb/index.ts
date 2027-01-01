import type { Context } from '@deepseek-ai/cordis'
import { z } from 'zod'
import { scopeOfLayer } from '@omne-harness/assets'
import {
  instantSchema,
  tenantIdSchema,
  type DrbServices,
  type TenantId,
} from '@omne-harness/drb-contract'
import {
  drbChangesKey,
  drbKey,
  drbPortsKey,
  drbResourcesKey,
  type DrbChangesService,
} from '@omne-harness/drb-cordis-contract/cordis'
import { drbPersistenceParticipant } from '@omne-harness/drb-local'
import { createDrbLocalPlugin } from '@omne-harness/drb-local/cordis'
import { OFFICIAL_SKILLS as DRB_SKILLS } from '@omne-harness/drb-tools'
import { dynamisKey } from '@omne-harness/dynamis-cordis/cordis'
import {
  combinationManifest,
  manifestDigest,
  type SqlStorage,
  type TenantDomainLookup,
} from '@omne-harness/sql-contract'
import { storageKey, tenantDomainLookupKey } from '@omne-harness/sql-contract/cordis'
import { instantTextOf, runTimeOf } from '../../entry/time.ts'
import { defineRow } from '../../row.ts'
import {
  tenantDomainRegistrationKey,
  type TenantDomainRegistration,
} from '../governance/tenant-domain-registration-service.ts'
import { productionStorageCatalog } from '../storage/production-catalog.ts'
import { createDomainBindings, type Combination } from '../storage/tenant-bindings.ts'
import { localityKey, type Locality } from '../../locality/index.ts'
import { bringOfficialSkills } from '../skills/official-skills.ts'
import { usesAtHolder } from './held.ts'
import { createDrbMaintenance } from './maintenance.ts'
import { HEEDED } from '../work-unit/heeded.ts'

export const drbConfig = z.strictObject({
  /** How long one question to a resource kind may take before its member answers that the basis is unavailable. */
  kindTimeoutMs: z.number().int().min(1).max(600_000),
  /** How long till a tenant whose idle pass or settle retry left something is passed again; a pass that did not answer waits this long first, then twice as long each time, up to eight times. */
  retryMs: z.number().int().min(1000).max(2_147_483_647).default(300_000),
})
const RETRY_CAP_ROUNDS = 8
const PARTICIPANTS = [drbPersistenceParticipant]

/** The storage combination of the DRB participant, from the catalogue of the running code. */
export async function drbCombination(): Promise<Combination> {
  const catalog = await productionStorageCatalog()
  const manifest = combinationManifest({ catalog, participants: PARTICIPANTS })
  if (manifest.kind !== 'manifest') throw new Error('DRB combination is not registrable')
  const digest = manifestDigest(manifest.manifest)
  return { combinationVersion: `harness-drb/${digest.slice(0, 16)}`, manifestDigest: digest }
}

const nowOf = (ctx: Context) => () => instantSchema.parse(instantTextOf(ctx, 'drb'))

/** The provider of DRB for every tenant, each tenant's DRBs in its own transaction domain.
 * It re-runs on a swap: `drbChanges` holds its listeners, which a new implementation would not take over. */
export const drbRow = defineRow({
  row: 'drb',
  implementation: 'real',
  swap: 'rerun',
  manifest: {
    provides: [drbKey, drbResourcesKey, drbPortsKey, drbChangesKey],
    injects: [storageKey, dynamisKey, tenantDomainLookupKey],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'body', phase: 'composition' },
  Config: drbConfig,
  async body(ctx, raw) {
    const { kindTimeoutMs, retryMs } = drbConfig.parse(raw)
    const logger = ctx.logger('drb')
    const bindings = createDomainBindings<TenantId>(
      {
        storage: ctx.get(storageKey) as SqlStorage,
        lookup: ctx.get(tenantDomainLookupKey) as TenantDomainLookup,
        registration: () =>
          ctx.get(tenantDomainRegistrationKey) as TenantDomainRegistration | undefined,
        combination: drbCombination,
        // DRB has no work of its own to look for in every tenant, so it never lists them.
        listing: async () => ({ kind: 'unavailable', diagnostic: 'DRB lists no tenants' }),
        report: (tenant, reason) => logger.warn('no DRB storage for tenant %s: %s', tenant, reason),
      },
      PARTICIPANTS,
      text => tenantIdSchema.parse(text),
    )
    const provider = ctx.plugin(createDrbLocalPlugin(), {
      sql: { bind: tenant => bindings.bind(tenant) },
      clock: { now: nowOf(ctx) },
      kindTimeoutMs,
      report: (error: unknown) => logger.warn('DRB work failed: %s', String(error)),
      scopeOf: (tenant: TenantId) => scopeOfLayer('tenant', tenant),
      at: usesAtHolder,
    })
    await provider.await()
    await bringOfficialSkills(ctx, 'drb-official-skills', DRB_SKILLS)
    ctx.inject([drbKey, drbChangesKey, localityKey], child => {
      child.effect(() => {
        const locality = child.get(localityKey) as Locality
        const maintenance = createDrbMaintenance(runTimeOf(child), {
          services: () => child.get(drbKey) as DrbServices | undefined,
          holds: tenant => job.holding(tenant),
          retryMs,
          retryCapMs: retryMs * RETRY_CAP_ROUNDS,
          warn: message => logger.warn(message),
        })
        const idOf = (tenant: string) => tenantIdSchema.safeParse(tenant).data
        const opened = (tenant: string): void => {
          const id = idOf(tenant)
          if (id !== undefined) maintenance.open(id)
        }
        const written = (tenant: string): void => {
          const id = idOf(tenant)
          if (id !== undefined) maintenance.written(id)
        }
        const job = locality.job('drb-maintenance', (tenant, reason) => {
          if (reason === 'gained') opened(tenant)
          else if (reason === 'resubscribed') written(tenant)
        })
        const signal = locality.signal('drb.noticed', { participants: HEEDED.DRBS })
        const unnotice = signal.subscribe(written)
        const changes = child.get(drbChangesKey) as DrbChangesService
        const unsubscribe = changes.subscribe((tenant, write) => maintenance.written(tenant, write))
        const unlisten = child.on('drb-cordis-contract/users-changed', (tenant, how) =>
          maintenance.users(tenant, how),
        )
        return () => {
          unlisten()
          unsubscribe()
          unnotice()
          signal.withdraw()
          job.withdraw()
          maintenance.stop()
        }
      }, 'drb.maintenance')
    })
    return {
      async stop() {
        await provider.dispose()
        return { kind: 'settled' }
      },
    }
  },
})
