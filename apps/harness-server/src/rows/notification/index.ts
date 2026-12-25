import type { Context } from '@deepseek-ai/cordis'
import { z } from 'zod'
import { scopeOfLayer } from '@omne-harness/assets'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { instantSchema, tenantIdSchema, type Instant } from '@omne-harness/notification-contract'
import {
  CHANNEL_EXAMPLE,
  NOTIFICATION_CHANNELS_POINT,
  NOTIFICATION_SOURCES_POINT,
  SOURCE_EXAMPLE,
  notificationCatalogKey,
  notificationChangesKey,
  notificationDemandKey,
  notificationChannelsKey,
  notificationDestinationsKey,
  notificationInboxKey,
  notificationSendingKey,
  notificationSourcesKey,
  notificationStandingKey,
  notificationSubscriptionsKey,
} from '@omne-harness/notification-cordis-contract/cordis'
import { notificationPolicySchema } from '@omne-harness/notification-local'
import { createNotificationLocalPlugin } from '@omne-harness/notification-local/cordis'
import { OFFICIAL_SKILLS as NOTIFICATION_SKILLS } from '@omne-harness/notification-tools'
import { GUEST_FORMS_POINT } from '@omne-harness/plugin-host-local'
import { CHANNELS_GIVES, channelGuestForm } from './guest-channel.ts'
import { outboundNotifierExemplar } from './exemplar.ts'
import { SOURCES_GIVES, sourceGuestForm } from './guest-source.ts'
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
import {
  runtimeContextTenantBlocksKey,
  runtimeContextTenantScopeKey,
} from '@omne-harness/runtime-context-cordis-contract/cordis'
import { instantTextOf, runTimeOf } from '../../entry/time.ts'
import { tenantScopePrincipalsKey } from '../../entry/tenant-scope-principals.ts'
import { NOTIFICATION_PRINCIPAL_KEY } from '../../entry/notification-principal.ts'
import { TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY } from '../../entry/tenant-domain-scanner.ts'
import { localityKey, type HeldJob, type Locality } from '../../locality/index.ts'
import { defineRow } from '../../row.ts'
import {
  tenantDomainRegistrationKey,
  type TenantDomainRegistration,
} from '../governance/tenant-domain-registration-service.ts'
import { productionStorageCatalog } from '../storage/production-catalog.ts'
import { callOrigin } from '../tool-bindings/live-calls.ts'
import { bringOfficialSkills } from '../skills/official-skills.ts'
import { createNotificationAuthority } from './authority.ts'
import { namedWorkOf, workReadsOf } from '../session-provider/work-port.ts'
import { referencesOf } from './session-side.ts'
import { subscriptionCreators } from './creators.ts'
import { createTenantBindings, NOTIFICATION_PARTICIPANTS, type Combination } from './binding.ts'
import { OWNER_POSTS } from './owner-source.ts'
import { zoneOf } from './zone.ts'
import {
  createStandingItemsReader,
  pullTroublesContribution,
  standingContribution,
} from './standing.ts'

export const notificationConfig = z.strictObject({ policy: notificationPolicySchema })

const nowOf = (ctx: Context) => (): Instant =>
  instantSchema.parse(instantTextOf(ctx, 'notification'))

/** The storage combination of the notification participant, from the catalogue of the running code. */
export async function notificationCombination(): Promise<Combination> {
  const catalog = await productionStorageCatalog()
  const manifest = combinationManifest({ catalog, participants: NOTIFICATION_PARTICIPANTS })
  if (manifest.kind !== 'manifest') throw new Error('notification combination is not registrable')
  const digest = manifestDigest(manifest.manifest)
  return {
    combinationVersion: `harness-notification/${digest.slice(0, 16)}`,
    manifestDigest: digest,
  }
}

export const notificationRow = defineRow({
  row: 'notification',
  implementation: 'real',
  swap: 'rerun',
  manifest: {
    provides: [
      notificationSendingKey,
      notificationInboxKey,
      notificationSubscriptionsKey,
      notificationDestinationsKey,
      notificationCatalogKey,
      notificationSourcesKey,
      notificationChannelsKey,
      notificationChangesKey,
      notificationDemandKey,
      notificationStandingKey,
    ],
    injects: [
      storageKey,
      dynamisKey,
      tenantDomainLookupKey,
      tenantDomainsKey,
      TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY,
      NOTIFICATION_PRINCIPAL_KEY,
    ],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'body', phase: 'composition' },
  Config: notificationConfig,
  async body(ctx, raw) {
    const { policy } = notificationConfig.parse(raw)
    const logger = ctx.logger('notification')
    const directory = ctx.get(tenantDomainsKey) as TenantDomains<unknown>
    const scanner: unknown = ctx.get(TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY)
    const bindings = createTenantBindings({
      storage: ctx.get(storageKey) as SqlStorage,
      lookup: ctx.get(tenantDomainLookupKey) as TenantDomainLookup,
      registration: () =>
        ctx.get(tenantDomainRegistrationKey) as TenantDomainRegistration | undefined,
      combination: notificationCombination,
      listing: () => directory.enumerate({ principal: scanner }),
      report: (tenant, reason) =>
        logger.warn('no notification storage for tenant %s: %s', tenant, reason),
    })
    // Pulling and delivering for a tenant is its tenant-wide work: one process of the deployment does it.
    let held: HeldJob | undefined
    ctx.inject([localityKey], child => {
      const locality = child.get(localityKey) as Locality
      child.effect(() => {
        const job = locality.job('notification', tenant => {
          const parsed = tenantIdSchema.safeParse(tenant)
          if (parsed.success) child.get(notificationChannelsKey, false)?.placeChanged(parsed.data)
        })
        held = job
        return () => {
          job.withdraw()
          held = undefined
        }
      }, 'notification.tenant-job')
    })
    const work = namedWorkOf(workReadsOf(ctx))
    const provider = ctx.plugin(createNotificationLocalPlugin(), {
      policy,
      sql: bindings,
      ports: {
        owns: tenant => held?.owns(tenant) ?? Promise.resolve(false),
        authority: createNotificationAuthority({
          async sessionOfTenant(tenant, session) {
            const at = await work.lineOf(tenant, session)
            return at.kind === 'unavailable' ? undefined : at.kind === 'line'
          },
        }),
        references: referencesOf(work),
        creators: subscriptionCreators(callOrigin(ctx)),
        standing: createStandingItemsReader<unknown>({
          scope: () => ctx.get(runtimeContextTenantScopeKey),
          principal: async tenant => ctx.get(tenantScopePrincipalsKey)?.forTenant(tenant) ?? null,
        }),
        zone: zoneOf(ctx),
        principal: ctx.get(NOTIFICATION_PRINCIPAL_KEY),
      },
      clock: { now: nowOf(ctx) },
      timers: runTimeOf(ctx),
      report: error => logger.warn('notification work failed: %s', String(error)),
      scopeOf: tenant => scopeOfLayer('tenant', tenant),
    })
    await provider.await()
    await bringOfficialSkills(ctx, 'notification-official-skills', NOTIFICATION_SKILLS)
    ctx.inject([notificationSourcesKey], child => {
      child.notificationSources.register(OWNER_POSTS)
    })
    ;(ctx.get(dynamisKey) as DynamisService).put([
      {
        point: GUEST_FORMS_POINT,
        key: NOTIFICATION_CHANNELS_POINT,
        id: '',
        scope: [],
        rank: 0,
        digest: `${NOTIFICATION_CHANNELS_POINT}@notification`,
        item: {
          form: channelGuestForm,
          gives: CHANNELS_GIVES,
          example: CHANNEL_EXAMPLE,
          trial:
            'Publish it, then let something notify this tenant: the channel is offered a copy.',
        },
      },
      {
        point: GUEST_FORMS_POINT,
        key: NOTIFICATION_SOURCES_POINT,
        id: '',
        scope: [],
        rank: 0,
        digest: `${NOTIFICATION_SOURCES_POINT}@notification`,
        item: {
          form: sourceGuestForm,
          gives: SOURCES_GIVES,
          example: SOURCE_EXAMPLE,
          trial:
            'Publish it, then what it watches is read and what it tells becomes a notification.',
        },
      },
      outboundNotifierExemplar,
    ])
    ctx.inject([runtimeContextTenantBlocksKey, notificationStandingKey], child => {
      const { blocked, pullTroubles } = child[notificationStandingKey]
      child[runtimeContextTenantBlocksKey].register(standingContribution(blocked))
      child[runtimeContextTenantBlocksKey].register(pullTroublesContribution(pullTroubles))
    })
    return {
      async stop() {
        await provider.dispose()
        return { kind: 'settled' }
      },
    }
  },
})
