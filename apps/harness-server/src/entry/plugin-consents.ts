import type { Context } from '@deepseek-ai/cordis'
import { ask } from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import {
  PLUGIN_CATEGORY,
  PORTS_POINT,
  type PortConsent,
  type PortItem,
} from '@omne-harness/plugin-host-local'
import type { PluginManifest, PortStanding } from '@omne-harness/plugin-protocol'
import { tenantAssetSettingsKey } from '../rows/governance/tenant-settings-service.ts'
import type { CategoryGate } from './category-gates.ts'

/** What a person allows a plugin before its code is given what is said and found in a session: through a port, or as the input of a loop extension. */
export const SESSION_CONTENT_CONSENT: PortConsent = Object.freeze({
  id: 'session-content',
  title: '看会话里的内容',
  description:
    '允许后，{name} 看得到工具查回来的结果和你说的话，也能在 agent 每一步之后给结果配上别的样子。',
})

export const MODELS_CONSENT: PortConsent = Object.freeze({
  id: 'use-models',
  title: '用你启用的模型',
  description: '允许后，{name} 可以把内容发给你启用的模型，费用算你的。',
})

export type ConsentOfPort = (port: string) => PortConsent | undefined

/** The port of now, as a plugin of any tenant finds it: the ports are lent by the deployment. */
export const consentOfPort =
  (ctx: Context): ConsentOfPort =>
  port => {
    const registry = (ctx.get(dynamisKey) as DynamisService | undefined)?.registry()
    const found = registry && ask<PortItem>(registry, PORTS_POINT, port, [])
    return found?.kind === 'one' ? found.entry.item.consent : undefined
  }

/** What a person is asked to allow a plugin, by the ports its manifest needs: each thing once. */
export function consentsOf(
  { server }: Pick<PluginManifest, 'server'>,
  ofPort: ConsentOfPort,
): readonly PortConsent[] {
  const asked = (server?.needs ?? []).flatMap(need => ofPort(need) ?? [])
  return [...new Map(asked.map(consent => [consent.id, consent])).values()]
}

/** A consent as a gate of the plugin: nobody waits where it is judged, so it stands or it does not. */
export const consentGate = ({ id, title, description }: PortConsent): CategoryGate => ({
  id,
  title,
  description,
  default: 'deny',
  standing: true,
})

/** Whether a person lets the plugin have this now: the setting of the plugin the tenant holds, under what the organization allows. */
export async function consentStanding(
  ctx: Context,
  tenantRef: string,
  plugin: string,
  consent: string,
): Promise<PortStanding> {
  const tenant = tenantCodec.parse(tenantRef)
  const settings = ctx.get(tenantAssetSettingsKey, false)
  if (!tenant.ok || settings === undefined) return 'unreadable'
  const asset = { category: PLUGIN_CATEGORY, name: plugin }
  const items = await settings
    .items({ tenant: tenant.value, asset })
    .catch(() => 'unknown' as const)
  if (items === 'unknown') return 'unreadable'
  const found = items.find(({ item }) => item === consent)
  // A gate a plugin declares under this id can be asked at, and is let through with its tools: only one that takes leave alone is a consent.
  if (found?.kind !== 'permission' || found.choices.some(({ value }) => value === 'ask'))
    return 'not-allowed'
  if (found.effective.kind === 'undeclared') return 'unreadable'
  return found.effective.kind === 'value' && found.effective.value === 'auto'
    ? 'allowed'
    : 'not-allowed'
}
