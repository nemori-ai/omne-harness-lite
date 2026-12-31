import type { Context } from '@deepseek-ai/cordis'
import { z } from 'zod'
import {
  contractsFor,
  createHeldAssetReads,
  createTenantManagement,
  createTenantPublishing,
  emptyLayerStore,
} from '@omne-harness/assets'
import {
  createTenantLayerStore,
  createTenantPublisher,
  type AssetsLocal,
} from '@omne-harness/assets-local'
import {
  assetCategoriesKey,
  assetChangesKey,
  assetManagementKey,
  assetPublishingKey,
  heldAssetReadsKey,
} from '@omne-harness/assets-cordis-contract'
import {
  AssetChangesService,
  AssetManagementService,
  AssetPublishingService,
  HeldAssetReadsService,
} from '@omne-harness/assets-cordis-contract/cordis'
import { principalVerifierKey, tenantStandingKey } from '@omne-harness/identity/cordis'
import { storageKey, tenantDomainLookupKey } from '@omne-harness/sql-contract/cordis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { every } from '@omne-harness/time-source'
import { defineRow } from '../../row.ts'
import {
  tenantDomainRegistrationKey,
  type TenantDomainRegistration,
} from '../governance/tenant-domain-registration-service.ts'
import { runTimeOf } from '../../entry/time.ts'
import { releaseOf } from '../../entry/tool-release.ts'
import { localityKey, type Locality } from '../../locality/index.ts'
import { productionStorageCatalog } from '../storage/production-catalog.ts'
import { heldTenants } from '../work-unit/held-tenants.ts'
import { tenantJobsKey, type TenantJobsService } from '../work-unit/tenant-jobs.ts'
import { publishActing } from './acting.ts'
import { remoteFollower } from './remote.ts'
import { createAssetChangeFeed } from './changes.ts'
import { heldOnRegistry } from './held.ts'
import { publishStandingOf } from './held-standing.ts'
import { openTenantAssets, TenantAssetsHost } from './host.ts'
import { discardRetiredStagings } from './retired.ts'
import { provideTenantAssets, tenantAssetsKey } from './service.ts'
import { publisherOf } from './publisher.ts'

const positive = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER)

export const tenantAssetsRowConfig = z.strictObject({
  packageRoot: z.string().min(1),
  /** The name of this process among the workers that publish into the root; the first has none. */
  stagingArea: z
    .string()
    .regex(/^[A-Za-z0-9_-]+$/)
    .optional(),
  uploads: z
    .strictObject({
      idleSeconds: positive.default(3600),
      maxOpen: positive.default(8),
      partBytes: positive.default(524_288),
    })
    .prefault({}),
})

/** Sweeps idle uploads on a timer bound to the row's scope: of the tenants this process holds, where their assets are open. */
function sweepUploads(ctx: Context, host: TenantAssetsHost, idleMs: number): void {
  ctx.inject([tenantJobsKey], function uploadSweep(child) {
    const held = heldTenants(
      child.get(tenantJobsKey) as TenantJobsService,
      'upload-sweep',
      () => {},
    )
    const sweep = (): void => {
      void host
        .openedOf(held.tenants())
        .then(all => Promise.all(all.map(assets => assets.uploads.sweep())))
        .catch(() => undefined)
    }
    child.effect(() => {
      const stop = every(runTimeOf(child), Math.max(1000, Math.floor(idleMs / 2)), sweep, {
        background: true,
      })
      return () => {
        stop()
        held.withdraw()
      }
    }, 'tenant-assets.sweep-uploads')
  })
}

export const tenantAssetsRow = defineRow({
  row: 'tenant-assets',
  implementation: 'real',
  swap: 'rerun',
  manifest: {
    provides: [
      tenantAssetsKey,
      assetPublishingKey,
      assetManagementKey,
      assetChangesKey,
      heldAssetReadsKey,
    ],
    injects: [
      storageKey,
      tenantDomainLookupKey,
      principalVerifierKey,
      tenantStandingKey,
      assetCategoriesKey,
    ],
    sameProviderGroup: null,
  },
  contracts: { [heldAssetReadsKey]: `${heldAssetReadsKey}/1` },
  forExternalRows: [heldAssetReadsKey],
  lifecycle: { kind: 'body', phase: 'composition' },
  async body(ctx, raw) {
    const config = tenantAssetsRowConfig.parse(raw)
    const release = releaseOf(ctx)
    const categories = ctx.assetCategories.view
    const changes = createAssetChangeFeed()
    const logger = ctx.logger('tenant-assets')
    const held = heldOnRegistry(
      () => ctx.assetCategories,
      message => logger.warn(message),
      () => (ctx.get(dynamisKey) as DynamisService | undefined)?.registry(),
    )
    ctx.on('dynamis-cordis/changed', () => held.registryChanged())
    const idleMs = config.uploads.idleSeconds * 1000
    const store = {
      storage: ctx.storage,
      materials: await productionStorageCatalog(async () => release),
      packageRoot: config.packageRoot,
      stagingArea: config.stagingArea,
      owns: (tenant: string) =>
        (ctx.get(localityKey) as Locality | undefined)?.ownsTenant(tenant) ?? Promise.resolve(true),
      categories,
      uploads: { idleMs, maxOpen: config.uploads.maxOpen, partBytes: config.uploads.partBytes },
      changed: changes.changed,
      heldOf: held.heldOf,
    }
    ctx.inject([localityKey], function retiredStagings(child) {
      const workers = (child.get(localityKey) as Locality).workers()
      void discardRetiredStagings(config.packageRoot, workers).catch((error: unknown) =>
        logger.warn(`retired staging areas: ${String(error)}`),
      )
    })
    const host = new TenantAssetsHost({
      domains: ctx.tenantDomainLookup,
      open: domain => openTenantAssets(store, domain),
      async register(tenant) {
        const registration = ctx.get(tenantDomainRegistrationKey) as
          | TenantDomainRegistration
          | undefined
        return (await registration?.ensure({ tenant }))?.kind === 'ready'
      },
      warn: text => logger.warn(text),
    })
    const layerSources = held.sourcesOf(tenantRef => host.open(tenantRef))
    const official = () => ctx.assetCategories.official()
    provideTenantAssets(ctx, {
      open: tenantRef => host.open(tenantRef),
      standing: tenantRef => host.standing(tenantRef),
      layerSources,
      official,
      heldNames: held.namesOf,
    })
    const layerStoreOf = (tenant: string, assets: AssetsLocal | undefined) =>
      assets === undefined
        ? undefined
        : createTenantLayerStore(
            assets,
            tenant,
            contractsFor(categories, tenant),
            layerSources(tenant),
            category => held.placed(category, tenant),
            capability => held.placedItem(capability, tenant),
            category => categories.elsewhereOf(category, tenant),
          )
    const acting = publishActing({
      verifier: ctx.principalVerifier,
      standing: ctx.tenantStanding,
      warn: text => logger.warn(text),
    })
    const publishing = createTenantPublishing({
      acting,
      categories,
      standing: async (tenant, capability) => publishStandingOf(ctx, capability, tenant),
      async publisherOf(tenant) {
        const assets = await host.openForWriting(tenant)
        return assets === undefined ? undefined : createTenantPublisher(assets, tenant)
      },
      whoPublishes: publisherOf,
    })
    new AssetPublishingService(ctx, publishing)
    const managed = {
      acting,
      categories,
      publishing,
      storeOf: async (tenant: string) => {
        const store = layerStoreOf(tenant, await host.open(tenant))
        if (store !== undefined || (await host.standing(tenant)) !== 'unregistered') return store
        return emptyLayerStore(layerSources(tenant))
      },
      writableStoreOf: async (tenant: string) =>
        layerStoreOf(tenant, await host.openForWriting(tenant)),
      official,
    }
    new AssetManagementService(ctx, createTenantManagement(managed))
    new HeldAssetReadsService(ctx, createHeldAssetReads(managed))
    new AssetChangesService(ctx, changes)
    // Another process may commit to a tenant's domain too: what this process placed of the tenant's holdings is a
    // view of the tenant, read again at its commit notices and where a run adopts (`remoteFollower` says when to tell).
    const resync = async (opened: readonly AssetsLocal[]): Promise<void> => {
      for (const assets of opened) await assets.syncHeld().catch(() => 'missed')
    }
    const remotely = remoteFollower({
      openedOf: tenant => host.openedOf([tenant]),
      changed: changes.changed,
    })
    const allRemotely = (): Promise<void> => host.opened().then(resync).finally(changes.changedAll)
    ctx.inject([localityKey], function tenantAssetsFollowed(child) {
      const locality = child.get(localityKey) as Locality
      child.effect(
        () => locality.view('tenant-assets', { tenant: remotely, all: allRemotely }).withdraw,
        'tenant-assets.followed',
      )
    })
    sweepUploads(ctx, host, idleMs)
    ctx.effect(
      () => () => {
        changes.close()
        void host.close()
      },
      'tenant-assets.close',
    )
    return {
      async stop() {
        changes.close()
        await host.close()
        return { kind: 'settled' }
      },
    }
  },
})
