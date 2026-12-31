import type { Context, Plugin } from '@deepseek-ai/cordis'
import { accessRegistryKey, defineAccessPlugin } from '@omne-harness/access-cordis-contract/cordis'
import { pluginProtocol } from '@omne-harness/plugin-protocol'
import { createPluginContribution } from './contribution.ts'
import type {
  KeptData,
  OperatorRows,
  PluginReports,
  PluginSource,
  PluginStock,
  PointQuestions,
  TargetTenantPrincipals,
} from './ports.ts'

export type PluginAccessPluginInput = Readonly<{
  principals: (ctx: Context) => TargetTenantPrincipals
  source: (ctx: Context) => PluginSource
  reports: (ctx: Context) => PluginReports
  data: (ctx: Context) => KeptData
  operatorRows?: (ctx: Context) => OperatorRows | undefined
  stock?: (ctx: Context) => PluginStock
  questions?: (ctx: Context) => PointQuestions
}>

const PLUGIN_ACCESS_PLUGIN = 'plugin-access'

/** Mounts plugin/v1 on the access registry of the tree. */
export function createPluginAccessPlugin(input: PluginAccessPluginInput): Plugin.Object {
  return {
    name: PLUGIN_ACCESS_PLUGIN,
    inject: [accessRegistryKey],
    apply(ctx: Context) {
      ctx.plugin(
        defineAccessPlugin({
          name: `${PLUGIN_ACCESS_PLUGIN}.contribution`,
          protocol: pluginProtocol,
          handlers: () =>
            createPluginContribution({
              principals: input.principals(ctx),
              source: input.source(ctx),
              reports: input.reports(ctx),
              data: input.data(ctx),
              ...(input.operatorRows?.(ctx) === undefined
                ? {}
                : { operatorRows: input.operatorRows(ctx) as OperatorRows }),
              ...(input.stock !== undefined && { stock: input.stock(ctx) }),
              ...(input.questions !== undefined && { questions: input.questions(ctx) }),
            }),
        }),
      )
    },
  }
}
