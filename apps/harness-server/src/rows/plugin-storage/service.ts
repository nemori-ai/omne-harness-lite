import { Service, type Context } from '@deepseek-ai/cordis'
import type { KeptAmount, KeptAnswer } from '@omne-harness/plugin-access'
import type { DataAnswer, PluginData } from '@omne-harness/plugin-storage-sql'

/**
 * How much each plugin keeps in a tenant, and the clear of all of it, for the rows that let a person or an agent see and delete it.
 * @owner apps/harness-server/src/rows/plugin-storage
 */
export abstract class PluginDataService extends Service {
  static readonly provide = 'pluginData'
  constructor(ctx: Context) {
    super(ctx, PluginDataService.provide)
  }
  abstract readonly describe: (tenant: string, plugin: string) => Promise<KeptAnswer<KeptAmount>>
  abstract readonly clear: (
    tenant: string,
    plugin: string,
  ) => Promise<KeptAnswer<Readonly<{ deleted: number }>>>
}
export const pluginDataKey = PluginDataService.provide

declare module '@deepseek-ai/cordis' {
  interface Context {
    pluginData: PluginDataService
  }
}

function kept<T>(answer: DataAnswer<T>): KeptAnswer<T> {
  if ('ok' in answer) return { kind: 'done', value: answer.ok }
  return 'unknown' in answer ? { kind: 'unknown' } : { kind: 'unavailable' }
}

class PluginDataImpl extends PluginDataService {
  readonly describe: PluginDataService['describe']
  readonly clear: PluginDataService['clear']
  constructor(ctx: Context, data: PluginData) {
    super(ctx)
    this.describe = async (tenant, plugin) => kept(await data.describe(tenant, plugin))
    this.clear = async (tenant, plugin) => kept(await data.clear(tenant, plugin))
  }
}

export function providePluginData(ctx: Context, data: PluginData) {
  return new PluginDataImpl(ctx, data)
}
