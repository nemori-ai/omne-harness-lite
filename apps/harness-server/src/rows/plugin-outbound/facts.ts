import type { Context } from '@deepseek-ai/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import { PLUGIN_CATEGORY, heldPlugins } from '@omne-harness/plugin-host-local'
import type { Outbound } from '@omne-harness/plugin-protocol'
import { holdingKey } from '../../assets/official-holdings.ts'
import { tenantAssetSettingsKey } from '../governance/tenant-settings-service.ts'
import { heldPluginPorts } from '../plugin-host/held-ports.ts'
import { settingsSecretCustodyKey } from '../secret-custody/index.ts'
import { tenantAssetsKey, type TenantAssetsService } from '../tenant-assets/service.ts'

export type DeclaredRead =
  | Readonly<{ kind: 'held'; outbound: Outbound | undefined }>
  | Readonly<{ kind: 'not-held' }>
  | Readonly<{ kind: 'unavailable'; reason: string }>

export type SecretRead =
  | Readonly<{ kind: 'value'; value: string }>
  | Readonly<{ kind: 'missing' }>
  | Readonly<{ kind: 'unavailable'; reason: string }>

/** What the port reads of the tenant at each call: what the plugin it holds now declared, and the secret it set for one credential. */
export type OutboundFacts = Readonly<{
  declared(tenant: string, plugin: string): Promise<DeclaredRead>
  secret(tenant: string, plugin: string, credential: string): Promise<SecretRead>
}>

const unavailable = (reason: string) => ({ kind: 'unavailable' as const, reason })

/** The facts as this release has them: the version the loader would load now, and the secret the settings entry wrote for it. */
export function releaseOutboundFacts(ctx: Context): OutboundFacts {
  return {
    async declared(tenant, plugin) {
      const assets = ctx.get(tenantAssetsKey) as TenantAssetsService | undefined
      if (assets === undefined) return unavailable('the assets of the tenant are not there now')
      const read = await heldPlugins(heldPluginPorts(assets), tenant)
      if (read.kind !== 'read') return unavailable('the plugins of the tenant cannot be read now')
      const [one, ...more] = read.plugins.filter(each => each.name === plugin)
      if (one === undefined || more.length > 0) return { kind: 'not-held' }
      return { kind: 'held', outbound: one.manifest.server?.outbound }
    },
    async secret(tenant, plugin, credential) {
      const id = tenantCodec.parse(tenant)
      if (!id.ok) return unavailable('the tenant is not one the settings know')
      const declared = await ctx.get(tenantAssetSettingsKey, false)?.declared(id.value)
      if (declared === undefined || declared === 'unknown')
        return unavailable('the settings of the tenant cannot be read now')
      const [held, ...more] = declared.filter(
        each => each.ref.asset.category === PLUGIN_CATEGORY && each.ref.asset.name === plugin,
      )
      if (held === undefined) return { kind: 'missing' }
      if (more.length > 0) return unavailable('two settings answer for this plugin')
      const custody = ctx.get(settingsSecretCustodyKey, false)
      if (custody === undefined) return unavailable('the secret custody is not there now')
      const used = custody.use(
        holdingKey({ layer: 'tenant', tenant: id.value }, held.ref.holding, credential),
      )
      if (used === 'missing') return { kind: 'missing' }
      if (typeof used === 'string') return unavailable(`the secret custody answered ${used}`)
      return { kind: 'value', value: used.value }
    },
  }
}
