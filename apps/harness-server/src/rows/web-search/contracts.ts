import type { TenantId } from '@omne-harness/legal-identity'
import type { SecretBindingKey, SettingsHoldingRef } from '@omne-harness/settings'
import type { WebSearchCodec } from '@omne-harness/tool-host-local/web'
import type { HeldSearchConfiguration } from './category.ts'
export type SearchConfigurationSelection = SettingsHoldingRef &
  Readonly<{ holdingRef: string; tenant: string }>
export type SearchEngineBinding = Readonly<{
  key: string
  generation: string
  codec: WebSearchCodec
}>
export type SearchConfigurationBinding = Readonly<{
  tenant: TenantId
  holding: SettingsHoldingRef
  holdingRef: string
  selection: SearchConfigurationSelection
  asset: string
  version: string
  revision: string
  digest: string
  configuration: HeldSearchConfiguration
  engine: SearchEngineBinding
  credential: Readonly<{
    key: SecretBindingKey
    header: string
    target: string
    scheme?: 'bearer'
  }> | null
}>
export type SearchConfigurationResolution =
  | Readonly<{ kind: 'resolved'; binding: SearchConfigurationBinding }>
  | Readonly<{ kind: 'unavailable'; reason: string }>
export type SearchConfigurations = Readonly<{
  resolve(
    input: Readonly<{ tenant: TenantId; selection?: SearchConfigurationSelection }>,
  ): Promise<SearchConfigurationResolution>
  /** The configuration whose service reads the pages a site withholds, where the tenant turned that on. */
  reading(tenant: TenantId): Promise<SearchConfigurationBinding | undefined>
}>
