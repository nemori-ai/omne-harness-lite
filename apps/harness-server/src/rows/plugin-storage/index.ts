import type { Context } from '@deepseek-ai/cordis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { createSqlPluginData, pluginStoreParticipant } from '@omne-harness/plugin-storage-sql'
import {
  combinationManifest,
  manifestDigest,
  type SqlStorage,
  type TenantDomainLookup,
} from '@omne-harness/sql-contract'
import { storageKey, tenantDomainLookupKey } from '@omne-harness/sql-contract/cordis'
import { defineRow } from '../../row.ts'
import {
  tenantDomainRegistrationKey,
  type TenantDomainRegistration,
} from '../governance/tenant-domain-registration-service.ts'
import { createTenantBindings, type Combination } from '../media-storage-sql/binding.ts'
import { namedWorkOf, workReadsOf } from '../session-provider/work-port.ts'
import { productionStorageCatalog } from '../storage/production-catalog.ts'
import { blockFormEntry, sessionBlockFormEntry, valueRead } from './block-form.ts'
import { declarationFormEntry, pointsPortEntry } from './points.ts'
import { storagePortEntry } from './port.ts'
import { notesBoardExemplar } from './exemplar.ts'
import { pluginDataKey, providePluginData } from './service.ts'
import { blocksOf, keptKey } from './work-key.ts'

const PARTICIPANTS = [pluginStoreParticipant]

/** The storage combination of the plugin data participant, from the catalogue of the running code. */
export async function pluginCombination(): Promise<Combination> {
  const catalog = await productionStorageCatalog()
  const manifest = combinationManifest({ catalog, participants: PARTICIPANTS })
  if (manifest.kind !== 'manifest') throw new Error('plugin combination is not registrable')
  const digest = manifestDigest(manifest.manifest)
  return { combinationVersion: `harness-plugin/${digest.slice(0, 16)}`, manifestDigest: digest }
}

function pluginData(ctx: Context) {
  const logger = ctx.logger('plugin-storage')
  const storage = ctx.get(storageKey) as SqlStorage
  const bind = createTenantBindings({
    storage,
    lookup: ctx.get(tenantDomainLookupKey) as TenantDomainLookup,
    registration: () =>
      ctx.get(tenantDomainRegistrationKey) as TenantDomainRegistration | undefined,
    combination: pluginCombination,
    report: (tenant, reason) => logger.warn('no plugin storage for tenant %s: %s', tenant, reason),
    participants: PARTICIPANTS,
  })
  return createSqlPluginData({ storage, bind })
}

/** The data of each plugin over the SQL storage of the tree, lent to plugins as the port `storage` and read by the blocks they place; and the points a plugin declares, read through the port `points`. */
export const pluginStorageRow = defineRow({
  row: 'plugin-storage',
  implementation: 'real',
  swap: 'rerun',
  manifest: {
    provides: [pluginDataKey],
    injects: [dynamisKey, storageKey, tenantDomainLookupKey],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'none' },
  plugin: {
    name: 'plugin-storage',
    inject: [dynamisKey, storageKey, tenantDomainLookupKey],
    apply(ctx: Context) {
      const data = pluginData(ctx)
      providePluginData(ctx, data)
      const tree = ctx.get(dynamisKey) as DynamisService
      const registry = () => tree.registry()
      const kept = keptKey(caller => blocksOf(registry(), caller), namedWorkOf(workReadsOf(ctx)))
      tree.put([
        storagePortEntry(() => data, kept),
        blockFormEntry(valueRead(data)),
        sessionBlockFormEntry(valueRead(data)),
        pointsPortEntry(registry),
        declarationFormEntry(registry),
        notesBoardExemplar,
      ])
    },
  },
})
