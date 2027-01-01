import type { Context } from '@deepseek-ai/cordis'
import { assetManagementKey, assetPublishingKey } from '@omne-harness/assets-cordis-contract'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import type { PluginStock, StockAnswer } from '@omne-harness/plugin-access'
import {
  installStocked,
  stockedAt,
  stockOf,
  stockStanding,
  type StockedPlugin,
  type StockStanding,
} from '@omne-harness/plugin-host-local'
import { tenantAssetsKey } from '../tenant-assets/service.ts'
import { packageInStock } from './stock-files.ts'

const UNAVAILABLE = Object.freeze({ kind: 'unavailable' as const })

type Standing = StockStanding['kind']

const viewOf = (plugin: StockedPlugin, standing: Standing) => ({
  name: plugin.name,
  summary: plugin.summary,
  version: plugin.version,
  standing,
  places: plugin.places.map(({ side, point, key, id, title, code }) => ({
    side,
    point,
    key,
    code,
    ...(id !== null && id !== '' && { id }),
    ...(title !== null && title !== '' && { title }),
  })),
  needs: [...plugin.needs],
  hosts: [...plugin.hosts],
})

type Asker = Readonly<{ tenant: string; principal: unknown }>
type Found = Awaited<ReturnType<PluginStock['find']>>
type AskedInstall = Omit<Parameters<PluginStock['install']>[1], 'version'> &
  Readonly<{ version?: string }>

/** What one member that is data says on a point, and the plugin in stock it is of. */
export type StockedMember = Readonly<{
  plugin: string
  version: string
  standing: Standing
  key: string
  data: unknown
}>

export type StockForTenants = Readonly<{
  find: (asker: Asker, asked: Parameters<PluginStock['find']>[1]) => Promise<Found>
  dataOn: (
    asker: Asker,
    point: string,
  ) => Promise<
    | Readonly<{ kind: 'read'; members: readonly StockedMember[] }>
    | Readonly<{ kind: 'denied' | 'unavailable' }>
  >
  install: (asker: Asker, asked: AskedInstall) => Promise<StockAnswer>
  /** Whether an install was made under this operation; null when that cannot be told. */
  installed: (asker: Asker, operationId: string) => Promise<boolean | null>
}>

type Management = Parameters<typeof installStocked>[0]['management']

/** A tenant that nothing was ever written for holds nothing, which is not that it cannot be told. */
export function managementOf(ctx: Context): Management | undefined {
  const management = ctx.get(assetManagementKey, false)?.management
  if (management === undefined) return undefined
  const isNew = async (tenant: string) =>
    (await ctx.get(tenantAssetsKey, false)?.standing(tenant)) === 'unregistered'
  return {
    async describe(input) {
      const held = await management.describe(input)
      return held.kind === 'unavailable' && (await isNew(input.tenant)) ? { kind: 'absent' } : held
    },
    async recallById(input) {
      const before = await management.recallById(input)
      return before.kind === 'unavailable' && (await isNew(input.tenant))
        ? { kind: 'absent' }
        : before
    },
  }
}

/** The plugins this deployment carries, for whoever asks on behalf of a tenant: a person, or an agent. */
export function stockForTenants(ctx: Context): StockForTenants {
  const now = () => ({
    stock: stockOf((ctx.get(dynamisKey, false) as DynamisService | undefined)?.registry()),
    management: managementOf(ctx),
    publishing: ctx.get(assetPublishingKey, false),
  })
  async function standing(asker: Asker, asked: Parameters<PluginStock['find']>[1]) {
    const { stock, management } = now()
    if (stock.kind !== 'read' || management === undefined) return UNAVAILABLE
    const plugins = []
    for (const plugin of stockedAt(stock.plugins, asked)) {
      const { kind } = await stockStanding(management, plugin, asker)
      if (kind === 'denied' || kind === 'unavailable') return { kind }
      plugins.push({ plugin, standing: kind })
    }
    return { kind: 'read', plugins } as const
  }
  return {
    async find(asker, asked) {
      const read = await standing(asker, asked)
      if (read.kind !== 'read') return read
      return { kind: 'read', plugins: read.plugins.map(each => viewOf(each.plugin, each.standing)) }
    },
    async dataOn(asker, point) {
      const read = await standing(asker, { point })
      if (read.kind !== 'read') return read
      const members = read.plugins.flatMap(({ plugin, standing }) =>
        plugin.places
          .filter(place => place.point === point && place.data !== null)
          .map(({ key, data }) => ({
            plugin: plugin.name,
            version: plugin.version,
            standing,
            key,
            data,
          })),
      )
      return { kind: 'read', members }
    },
    async installed({ tenant, principal }, operationId) {
      const { management } = now()
      const before = await management?.recallById({ tenant, principal, operationId })
      if (before === undefined || before.kind === 'denied' || before.kind === 'unavailable')
        return null
      return before.kind === 'publish' && before.outcome.kind === 'published'
    },
    async install(asker, { operationId, name, version, replace }) {
      const { stock, management, publishing } = now()
      if (management === undefined || publishing === undefined) return UNAVAILABLE
      const choose = () => {
        if (stock.kind !== 'read') return UNAVAILABLE
        const plugin = stock.plugins.find(each => each.name === name)
        if (plugin === undefined) return { kind: 'not-stocked' as const }
        return version === undefined || version === plugin.version
          ? plugin
          : { kind: 'other-version' as const, stocked: plugin.version }
      }
      const ports = { management, publishing, open: packageInStock }
      return installStocked(ports, { ...asker, operationId, name, choose, replace })
    },
  }
}
