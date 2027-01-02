import { Service, type Context } from '@deepseek-ai/cordis'
import { list, type Registry } from '@omne-harness/dynamis'
import { scopeOfLayer } from '@omne-harness/assets'
import type { ImAccounts, ImBriefs, ImExchanges, ImProvider } from '@omne-harness/im-contract'
import { IM_PROVIDERS_POINT } from './points.ts'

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
const held = new WeakMap<ImProvider, ImProvider | null>()
/** Whatever way it came there: what a tenant brought never links, never shows a card, and is not there where it can be heard in no other way. */
function ofTenant(provider: ImProvider): ImProvider | null {
  const known = held.get(provider)
  if (known !== undefined) return known
  const { connect: _connect, card: _card, recard: _recard, ...rest } = provider
  const bare =
    provider.pull === undefined ? null : { ...rest, about: { ...rest.about, buttons: false } }
  held.set(provider, bare)
  return bare
}
const placed = (read: ReturnType<typeof list<ImProvider>>): readonly PlacedProvider[] => {
  if (read.kind !== 'read') return []
  const inConflict = new Set(read.conflicts.map(group => group[0]?.key))
  return read.items.flatMap(({ entry: { key, item, scope } }) => {
    const ofDeployment = scope.length === 0
    const provider = ofDeployment ? item : ofTenant(item)
    return inConflict.has(key) || provider === null
      ? []
      : [{ platform: key, provider, ofDeployment }]
  })
}
/** The platforms a tenant can use now: read at every use, so one that is put or withdrawn is there or gone at once. */
export const providersFor = (registry: Registry, tenant: string): readonly PlacedProvider[] =>
  placed(list<ImProvider>(registry, IM_PROVIDERS_POINT, null, scopeOfLayer('tenant', tenant)))

declare module '@deepseek-ai/cordis' {
  interface Context {
    imExchanges: ImExchangesService
  }
}
