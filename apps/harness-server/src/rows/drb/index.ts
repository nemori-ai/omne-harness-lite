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
import { dynamisKey } from '@omne-harness/dynamis-cordis/cordis'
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
import { rested } from '@omne-harness/time-source'
import { instantTextOf, runTimeOf } from '../../entry/time.ts'
import { defineRow } from '../../row.ts'
import {
  tenantDomainRegistrationKey,
  type TenantDomainRegistration,
} from '../governance/tenant-domain-registration-service.ts'
import { productionStorageCatalog } from '../storage/production-catalog.ts'
import { createDomainBindings, type Combination } from '../storage/tenant-bindings.ts'
import { createDrbMaintenance } from './maintenance.ts'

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
    injects: [storageKey, dynamisKey, tenantDomainLookupKey, TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY],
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
    })
    await provider.await()
    ctx.inject([drbKey, drbChangesKey, tenantDomainsKey], child => {
      child.effect(() => {
        const time = runTimeOf(child)
        const maintenance = createDrbMaintenance(time, {
          services: () => child.get(drbKey) as DrbServices | undefined,
          retryMs,
          retryCapMs: retryMs * RETRY_CAP_ROUNDS,
          warn: message => logger.warn(message),
        })
        const directory = child.get(tenantDomainsKey) as TenantDomains<unknown>
        const start = rested<'start'>(
          time,
          async () => {
            const listed = await directory.enumerate({
              principal: child.get(TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY),
            })
            if (listed.kind !== 'ready')
              throw new Error(`the tenants are not listed: ${listed.kind}`)
            for (const { tenant, domain } of listed.entries) {
              const parsed = tenantIdSchema.safeParse(tenant)
              if (domain.scope.kind === 'tenant' && parsed.success) maintenance.open(parsed.data)
            }
            return 'rest'
          },
          { retryMs, retryCapMs: retryMs * RETRY_CAP_ROUNDS, background: true },
        )
        start.wake('start')
        const changes = child.get(drbChangesKey) as DrbChangesService
        const unsubscribe = changes.subscribe((tenant, write) => maintenance.written(tenant, write))
        const unlisten = child.on('drb-cordis-contract/users-changed', (tenant, how) =>
          maintenance.users(tenant, how),
        )
        return () => {
          unlisten()
          unsubscribe()
          start.stop()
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
