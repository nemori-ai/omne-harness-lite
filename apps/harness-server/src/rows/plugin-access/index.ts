import { isAbsolute } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { accessRegistryKey } from '@omne-harness/access-cordis-contract/cordis'
import { assetChangesKey } from '@omne-harness/assets-cordis-contract'
import type { AssetChangesService } from '@omne-harness/assets-cordis-contract/cordis'
import { principalIssuerKey } from '@omne-harness/identity/cordis'
import {
  combineSources,
  createPluginReports,
  type KeptData,
  type TargetTenantPrincipals,
} from '@omne-harness/plugin-access'
import { createPluginAccessPlugin } from '@omne-harness/plugin-access/cordis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { PROTOCOL_EXAMPLE, PROTOCOL_GIVES } from './protocol-form.ts'
import { GUEST_FORMS_POINT, type GuestForm } from '@omne-harness/plugin-host-local'
import { guestItem } from '@omne-harness/server-entry'
import { PROTOCOLS } from '@omne-harness/server-entry/cordis'
import { z } from 'zod'
import { runTimeOf } from '../../entry/time.ts'
import { defineRow } from '../../row.ts'
import { memberActingOfCall } from '../server-entry/identity.ts'
import { createDevDirectorySource } from './dev-directory.ts'
import { tenantAssetsKey, type TenantAssetsService } from '../tenant-assets/service.ts'
import { createHeldSource } from './held-source.ts'
import { pluginReportsKey, providePluginReports, tellingReports } from './reports-service.ts'
import { pluginDataKey, type PluginDataService } from '../plugin-storage/service.ts'
import { localOperatorRows } from './operator-rows.ts'
import { stockForTenants } from '../plugin-host/stock-service.ts'
import { authorQuestionsKey } from '../tool-bindings/author-questions.ts'

export const pluginAccessConfig = z.strictObject({
  devDirectory: z
    .string()
    .refine(isAbsolute, 'the plugin dev directory is an absolute path')
    .optional(),
  reportsPerTenant: z.number().int().min(1).max(1024).default(32),
  /** Given on a deployment of one person who is also its operator: people may add the operator rows of plugins. */
  operatorRows: z
    .strictObject({
      stateRoot: z.string().refine(isAbsolute),
      settingsFile: z.string().refine(isAbsolute),
      directory: z.string().refine(isAbsolute),
    })
    .optional(),
})

/** How a protocol the code of a plugin wrote becomes an item of the point of protocols. */
const protocolGuestForm: GuestForm = (made, context) => guestItem(made, context)

function principals(ctx: Context): TargetTenantPrincipals {
  const actForMember = memberActingOfCall(ctx)
  return {
    async actingFor(login, tenant) {
      const issued = await actForMember(login, tenant)
      return issued.outcome === 'issued' ? { ok: issued.principal } : { refused: issued.outcome }
    },
  }
}

/** What each plugin keeps, read from the plugin-storage row at each call; while that row is not there it is unavailable. */
function keptData(ctx: Context): KeptData {
  const now = () => ctx.get(pluginDataKey) as PluginDataService | undefined
  const gone = { kind: 'unavailable' } as const
  return {
    describe: async ({ tenant }, name) => (await now()?.describe(tenant, name)) ?? gone,
    clear: async ({ tenant }, name) => (await now()?.clear(tenant, name)) ?? gone,
  }
}

/** plugin/v1 for clients. The plugins are those the tenant holds as assets, and those of the dev directory the operator names, if any. */
export const pluginAccessRow = defineRow({
  row: 'plugin-access',
  implementation: 'real',
  swap: 'rerun',
  manifest: {
    provides: [pluginReportsKey],
    injects: [accessRegistryKey, principalIssuerKey],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'none' },
  plugin: {
    name: 'plugin-access',
    inject: [accessRegistryKey, principalIssuerKey],
    Config: pluginAccessConfig,
    apply(ctx: Context, raw: unknown) {
      const { devDirectory, reportsPerTenant, operatorRows } = pluginAccessConfig.parse(raw)
      const logger = ctx.logger('plugin-access')
      const dev = createDevDirectorySource({
        root: devDirectory,
        time: runTimeOf(ctx),
        warn: line => logger.warn(line),
      })
      ctx.effect(() => () => dev.close(), 'plugin-access.dev-directory.close')
      const held = createHeldSource({
        assets: () => ctx.get(tenantAssetsKey) as TenantAssetsService | undefined,
        changes: () => ctx.get(assetChangesKey) as AssetChangesService | undefined,
      })
      ctx.effect(() => () => held.close(), 'plugin-access.held.close')
      const source = combineSources([dev, held])
      const telling = tellingReports(createPluginReports({ perTenant: reportsPerTenant }))
      const { reports } = telling
      providePluginReports(ctx, telling)
      ctx.inject([dynamisKey], child => {
        const guestForm = {
          point: GUEST_FORMS_POINT,
          key: PROTOCOLS,
          id: '',
          scope: [],
          rank: 0,
          digest: `${PROTOCOLS}@plugin-access`,
          item: {
            form: protocolGuestForm,
            gives: PROTOCOL_GIVES,
            example: PROTOCOL_EXAMPLE,
            trial:
              'Publish it, then call /api/<name>/v<major>/<operation> with the login of this tenant.',
          },
        }
        ;(child.get(dynamisKey) as DynamisService).put([guestForm])
      })
      ctx.plugin(
        createPluginAccessPlugin({
          principals,
          source: () => source,
          reports: () => reports,
          data: () => keptData(ctx),
          operatorRows: () =>
            operatorRows === undefined ? undefined : localOperatorRows(operatorRows),
          stock: () => stockForTenants(ctx),
          questions: () => ({
            ask: async (asker, asked) =>
              (await ctx.get(authorQuestionsKey, false)?.points.ask(asker, asked)) ?? {
                kind: 'unavailable',
              },
          }),
        }),
      )
    },
  },
})
