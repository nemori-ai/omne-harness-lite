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
  /** Marks a key of the plugin host itself in a tenant, once: `already` when it was marked before. No plugin reads or clears these. */
  abstract readonly once: (
    tenant: string,
    owner: HostRecords,
    key: string,
  ) => Promise<'marked' | 'already' | 'unavailable'>
}
/** What the host keeps beside the data of the plugins; no plugin has one of these names, which have a dot. */
export type HostRecords = 'tool.continuations'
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

// Read then written: two marks of one key in this process go one after the other, so only the first is `marked`.
export function markedOnce(data: Pick<PluginData, 'get' | 'put'>): PluginDataService['once'] {
  const turns = new Map<string, Promise<unknown>>()
  const mark = async (tenant: string, owner: HostRecords, key: string) => {
    const seen = await data.get(tenant, owner, key)
    if (!('ok' in seen)) return 'unavailable' as const
    if (seen.ok.found) return 'already' as const
    return 'ok' in (await data.put(tenant, owner, key, true)) ? ('marked' as const) : 'unavailable'
  }
  return (tenant, owner, key) => {
    const name = JSON.stringify([tenant, owner, key])
    const next = (turns.get(name) ?? Promise.resolve()).then(() => mark(tenant, owner, key))
    const tail = next.catch(() => undefined)
    turns.set(name, tail)
    void tail.then(() => turns.get(name) === tail && turns.delete(name))
    return next.catch(() => 'unavailable' as const)
  }
}

class PluginDataImpl extends PluginDataService {
  readonly describe: PluginDataService['describe']
  readonly clear: PluginDataService['clear']
  readonly once: PluginDataService['once']
  constructor(ctx: Context, data: PluginData) {
    super(ctx)
    this.once = markedOnce(data)
    this.describe = async (tenant, plugin) => kept(await data.describe(tenant, plugin))
    this.clear = async (tenant, plugin) => kept(await data.clear(tenant, plugin))
  }
}

export function providePluginData(ctx: Context, data: PluginData) {
  return new PluginDataImpl(ctx, data)
}
