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
} from '@omne-harness/drb-cordis-contract/cordis'
import { drbPersistenceParticipant } from '@omne-harness/drb-local'
import { createDrbLocalPlugin } from '@omne-harness/drb-local/cordis'
import { dynamisKey } from '@omne-harness/dynamis-cordis/cordis'
import {
  placeScheduleFeature,
  scheduleProgramsKey,
  type ScheduleProgramsService,
} from '@omne-harness/schedule-cordis-contract/cordis'
import {
  combinationManifest,
  manifestDigest,
  type SqlStorage,
  type TenantDomainLookup,
  type TenantDomains,
} from '@omne-harness/sql-contract'
import {
  storageKey,
  tenantDomainLookupKey,
  tenantDomainsKey,
} from '@omne-harness/sql-contract/cordis'
import { TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY } from '../../entry/tenant-domain-scanner.ts'
import { instantTextOf } from '../../entry/time.ts'
import { defineRow } from '../../row.ts'
import {
  tenantDomainRegistrationKey,
  type TenantDomainRegistration,
} from '../governance/tenant-domain-registration-service.ts'
import { productionStorageCatalog } from '../storage/production-catalog.ts'
import { createDomainBindings, type Combination } from '../storage/tenant-bindings.ts'
import { DRB_IDLE_FEATURE, idleCheckProgram } from './idle-check.ts'
import { DRB_SETTLE_FEATURE, settleRetryProgram } from './settle-retry.ts'
import type { SweepReads } from './sweep.ts'

export const drbConfig = z.strictObject({
  /** How long one question to a resource kind may take before its member answers that the basis is unavailable. */
  kindTimeoutMs: z.number().int().min(1).max(600_000),
})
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
    injects: [storageKey, dynamisKey, tenantDomainLookupKey, TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'body', phase: 'composition' },
  Config: drbConfig,
  async body(ctx, raw) {
    const { kindTimeoutMs } = drbConfig.parse(raw)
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
    })
    await provider.await()
    ctx.inject([scheduleProgramsKey, drbKey], child => {
      const reads: SweepReads = {
        services: () => child.get(drbKey) as DrbServices | undefined,
        async listing() {
          const directory = child.get(tenantDomainsKey) as TenantDomains<unknown> | undefined
          if (directory === undefined)
            return { kind: 'unavailable', diagnostic: 'no tenant listing' }
          return directory.enumerate({ principal: child.get(TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY) })
        },
      }
      const programs = child.get(scheduleProgramsKey) as ScheduleProgramsService
      programs.register(idleCheckProgram(reads))
      programs.register(settleRetryProgram(reads))
      placeScheduleFeature(child, DRB_IDLE_FEATURE)
      placeScheduleFeature(child, DRB_SETTLE_FEATURE)
    })
    return {
      async stop() {
        await provider.dispose()
        return { kind: 'settled' }
      },
    }
  },
})
