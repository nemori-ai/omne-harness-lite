import { Service, type Context } from '@deepseek-ai/cordis'
import type {
  SettingDefinitions,
  SettingsBasis,
  SettingsDefinitionRef,
  SettingsFailure,
  SettingsTarget,
  SettingsViewRequest,
} from '@omne-harness/settings'
import { independentTarget } from './independent-settings.ts'
import type { TenantGovernanceHost } from './tenant-host.ts'
import { settingsDefinitionRef } from './tool-settings-rebase.ts'
import { setValuesIn, type SetLayers, type SetValues } from './tenant-settings-write.ts'

export type IndependentBinding = Readonly<{
  request: SettingsViewRequest
  target: SettingsTarget
  definitionRef: SettingsDefinitionRef
}>

/**
 * Reads a tenant's independent targets as the tenant's catalog reader, for the rows that decide with
 * their own independent settings (calendar environment, schedule consent). The read opens the group
 * first; it grants no write and no read to a person.
 * @owner apps/harness-server/src/rows/governance
 */
export abstract class TenantIndependentSettingsService extends Service {
  static readonly provide = 'tenantIndependentSettings'
  constructor(ctx: Context) {
    super(ctx, TenantIndependentSettingsService.provide)
  }
  abstract readonly bindingOf: (
    tenantRef: string,
    definition: SettingDefinitions,
  ) => IndependentBinding
  abstract readonly read: (
    tenantRef: string,
    request: SettingsViewRequest,
  ) => Promise<SettingsBasis | SettingsFailure | undefined>
  /** Every layer that set one definition for the tenant, the outermost first, with its locks, by a read that commits nothing. */
  abstract readonly layersOf: (
    tenantRef: string,
    definition: SettingDefinitions,
  ) => Promise<SetLayers>
  /** What the tenant set of one definition, by the same read. */
  abstract readonly valuesOf: (
    tenantRef: string,
    definition: SettingDefinitions,
  ) => Promise<SetValues>
}
export const tenantIndependentSettingsKey = TenantIndependentSettingsService.provide

declare module '@deepseek-ai/cordis' {
  interface Context {
    tenantIndependentSettings: TenantIndependentSettingsService
  }
}

class TenantIndependentSettingsImpl extends TenantIndependentSettingsService {
  readonly bindingOf: TenantIndependentSettingsService['bindingOf']
  readonly read: TenantIndependentSettingsService['read']
  readonly layersOf: TenantIndependentSettingsService['layersOf']
  readonly valuesOf: TenantIndependentSettingsService['valuesOf']
  constructor(
    ctx: Context,
    options: Readonly<{ host: Pick<TenantGovernanceHost, 'settings'>; deploymentRef: string }>,
  ) {
    super(ctx)
    this.bindingOf = (tenantRef, definition) => {
      const target = independentTarget(definition, tenantRef)
      return {
        target,
        definitionRef: settingsDefinitionRef(definition),
        request: {
          deploymentRef: options.deploymentRef,
          mode: 'management',
          targets: [target],
          selectionRef: null,
        },
      }
    }
    this.read = async (tenantRef, request) =>
      (await options.host.settings(tenantRef))?.read(request)
    this.layersOf = async (tenantRef, definition) => {
      const settings = await options.host.settings(tenantRef)
      return settings?.layersOf(independentTarget(definition, tenantRef)) ?? 'unknown'
    }
    this.valuesOf = async (tenantRef, definition) =>
      setValuesIn(await this.layersOf(tenantRef, definition))
  }
}

export function provideTenantIndependentSettings(
  ctx: Context,
  options: Readonly<{ host: Pick<TenantGovernanceHost, 'settings'>; deploymentRef: string }>,
) {
  return new TenantIndependentSettingsImpl(ctx, options)
}
