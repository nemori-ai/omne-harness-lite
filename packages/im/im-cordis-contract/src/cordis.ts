import { Service, type Context } from '@deepseek-ai/cordis'
import { declare, list, type Registry } from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { scopeOfLayer } from '@omne-harness/assets'
import type { ImAccounts, ImBriefs, ImExchanges, ImProvider } from '@omne-harness/im-contract'
import { IM_PROVIDERS_POINT, imProvidersContract } from './points.ts'

/** @owner packages/im/im-cordis-contract */
export abstract class ImExchangesService extends Service {
  static readonly provide = 'imExchanges'
  constructor(ctx: Context) {
    super(ctx, ImExchangesService.provide)
  }
  abstract readonly exchanges: ImExchanges
  abstract readonly accounts: ImAccounts
  abstract readonly briefs: ImBriefs
}
export const imExchangesKey = ImExchangesService.provide

export type PlacedProvider = Readonly<{
  platform: string
  provider: ImProvider
  /** Whether the deployment itself brought it: only then may it speak for what a person pressed. */
  ofDeployment: boolean
}>
const placed = (read: ReturnType<typeof list<ImProvider>>): readonly PlacedProvider[] => {
  if (read.kind !== 'read') return []
  const inConflict = new Set(read.conflicts.map(group => group[0]?.key))
  return read.items.flatMap(({ entry }) =>
    inConflict.has(entry.key)
      ? []
      : [{ platform: entry.key, provider: entry.item, ofDeployment: entry.scope.length === 0 }],
  )
}
/** The platforms a tenant can use now: read at every use, so one that is put or withdrawn is there or gone at once. */
export const providersFor = (registry: Registry, tenant: string): readonly PlacedProvider[] =>
  placed(list<ImProvider>(registry, IM_PROVIDERS_POINT, null, scopeOfLayer('tenant', tenant)))

/** Puts the rules of the point on the tree of the server. */
export const imPointsPlugin = {
  name: 'im-points',
  inject: [dynamisKey],
  apply(ctx: Context) {
    ;(ctx.get(dynamisKey) as DynamisService).put([declare(imProvidersContract)])
  },
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    imExchanges: ImExchangesService
  }
}
