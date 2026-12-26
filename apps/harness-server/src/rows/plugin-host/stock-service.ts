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

export type StockForTenants = Readonly<{
  find: (asker: Asker, asked: Parameters<PluginStock['find']>[1]) => Promise<Found>
  install: (asker: Asker, asked: AskedInstall) => Promise<StockAnswer>
}>

/** The plugins this deployment carries, for whoever asks on behalf of a tenant: a person, or an agent. */
export function stockForTenants(ctx: Context): StockForTenants {
  const now = () => ({
    stock: stockOf((ctx.get(dynamisKey, false) as DynamisService | undefined)?.registry()),
    management: ctx.get(assetManagementKey, false)?.management,
    publishing: ctx.get(assetPublishingKey, false),
  })
  return {
    async find(asker, asked) {
      const { stock, management } = now()
      if (stock.kind !== 'read' || management === undefined) return UNAVAILABLE
      const plugins = []
      for (const plugin of stockedAt(stock.plugins, asked)) {
        const standing = await stockStanding(management, plugin, asker)
        if (standing.kind === 'denied' || standing.kind === 'unavailable')
          return { kind: standing.kind }
        plugins.push(viewOf(plugin, standing.kind))
      }
      return { kind: 'read', plugins }
    },
    async install(asker, { operationId, name, version, replace }) {
      const { stock, management, publishing } = now()
      if (stock.kind !== 'read' || management === undefined || publishing === undefined)
        return UNAVAILABLE
      const plugin = stock.plugins.find(each => each.name === name)
      if (plugin === undefined) return { kind: 'not-stocked' }
      if (version !== undefined && version !== plugin.version)
        return { kind: 'other-version', stocked: plugin.version }
      const ports = { management, publishing, open: packageInStock }
      const done = await installStocked(ports, { ...asker, operationId, plugin, replace })
      if (done.kind !== 'installed') return done
      const standing = await stockStanding(management, plugin, asker).catch(() => UNAVAILABLE)
      return { ...done, enabled: standing.kind !== 'disabled' }
    },
  }
}
