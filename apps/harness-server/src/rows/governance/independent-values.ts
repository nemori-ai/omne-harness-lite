import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { evaluateSettings, type SettingDefinitions } from '@omne-harness/settings'
import type { TenantIndependentSettingsService } from './independent-settings-service.ts'

/** The values a tenant holds of one definition now; one that cannot be read is not there. */
export async function independentValuesOf(
  settings: TenantIndependentSettingsService | undefined,
  tenant: TenantId,
  definition: SettingDefinitions,
): Promise<ReadonlyMap<string, unknown>> {
  const text = tenantCodec.encode(tenant)
  if (settings === undefined || !text.ok) return new Map()
  const binding = settings.bindingOf(text.value, definition)
  const basis = await settings.read(text.value, binding.request)
  if (basis === undefined || !('views' in basis)) return new Map()
  const view = basis.views.find(each => each.target.scopeRef === text.value)
  if (view?.state === undefined) return new Map()
  const result = evaluateSettings({ definition: view.definition, sources: view.state.sources })
  if (result.kind !== 'complete') return new Map()
  return new Map(
    result.entries.flatMap(entry =>
      entry.value.kind === 'value' ? [[entry.itemId, entry.value.value] as const] : [],
    ),
  )
}
