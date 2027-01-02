import type { Context } from '@deepseek-ai/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import { heldPlugin } from '@omne-harness/plugin-host-local'
import type { Outbound } from '@omne-harness/plugin-protocol'
import { heldPluginOf } from '../mcp/held-plugin.ts'
import { pluginItemKey } from '../mcp/placed-governed.ts'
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

/** The facts as this release has them: the version the loader would load now, and the secret the settings entry wrote for it, both read for that one plugin. */
export function releaseOutboundFacts(ctx: Context): OutboundFacts {
  return {
    async declared(tenant, plugin) {
      const assets = ctx.get(tenantAssetsKey) as TenantAssetsService | undefined
      if (assets === undefined) return unavailable('the assets of the tenant are not there now')
      const read = await heldPlugin(heldPluginPorts(assets), tenant, plugin)
      if (read.kind === 'unavailable')
        return unavailable('the plugins of the tenant cannot be read now')
      if (read.kind === 'not-held') return read
      return { kind: 'held', outbound: read.plugin.manifest.server?.outbound }
    },
    async secret(tenant, plugin, credential) {
      const id = tenantCodec.parse(tenant)
      if (!id.ok) return unavailable('the tenant is not one the settings know')
      const custody = ctx.get(settingsSecretCustodyKey, false)
      if (custody === undefined) return unavailable('the secret custody is not there now')
      const read = await heldPluginOf(ctx, id.value, plugin)
      if ('failure' in read) return unavailable('the plugins of the tenant cannot be read now')
      const held = read.ok === 'absent' ? {} : { held: read.ok.held }
      const used = custody.use(pluginItemKey(id.value, { plugin, ...held }, credential))
      if (used === 'missing') return { kind: 'missing' }
      if (typeof used === 'string') return unavailable(`the secret custody answered ${used}`)
      return { kind: 'value', value: used.value }
    },
  }
}
