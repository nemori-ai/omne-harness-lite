import { assetsSettingsProjectionCommand } from '@omne-harness/assets-local'
import {
  createSettingsCatalog,
  standaloneSettingsProjectionCommand,
  type SettingsCatalogOptions,
} from '@omne-harness/settings-local'
import { createSettingsCatalogDestination } from '@omne-harness/settings-local/identity'
import { organizationSettingsSource } from './organization-settings.ts'
import { INDEPENDENT_SETTINGS_CONFIGURATION } from './independent-settings.ts'
import { HELD_SETTINGS_CONFIGURATION } from './held-settings-current.ts'
import { releaseToolTargets } from './tool-installation-assets.ts'
import { createSessionPermissionSettingsResolver } from './session-permission-settings.ts'
import { governanceStorageCombinations } from './storage-combinations.ts'
import {
  prepareTenantGovernance,
  type TenantGovernanceMode,
  type TenantGovernanceOptions,
} from './tenant-runtime.ts'
import { TENANT_SETTINGS_CONFIGURATION } from './tenant-settings-current.ts'
import { createTenantSettingsWrite } from './tenant-settings-write.ts'

const destination = 'harness.governance.settings-catalog'
const WRITE_DESTINATIONS = new Set([
  TENANT_SETTINGS_CONFIGURATION.destination,
  INDEPENDENT_SETTINGS_CONFIGURATION.destination,
  HELD_SETTINGS_CONFIGURATION.destination,
])

export function prepareTenantGovernanceWithSettings(
  options: Omit<TenantGovernanceOptions, 'settings'> &
    Pick<SettingsCatalogOptions, 'registry' | 'clock' | 'cursorLifetimeMs' | 'warn'> &
    Readonly<{ openMode?: () => Promise<TenantGovernanceMode | undefined> }>,
) {
  const { combinationVersion, manifestDigest } = governanceStorageCombinations(
    options.materials,
  ).settingsCatalog
  const coordination = {
    storage: options.storage,
    domain: options.domain,
    combinationVersion,
    manifestDigest,
    destination,
  }
  const catalog = createSettingsCatalog({
    ...coordination,
    deploymentRef: options.scope.deploymentId,
    verifier: options.identity.verifier,
    reservations: options.identity.reservations,
    required: [],
    registry: options.registry,
    registryTargets: () =>
      releaseToolTargets(options.permissionRelease?.(), options.scope.tenantRef),
    clock: options.clock,
    cursorLifetimeMs: options.cursorLifetimeMs,
    ...(options.warn === undefined ? {} : { warn: options.warn }),
    project: binding => [
      assetsSettingsProjectionCommand(binding, options.capture()),
      standaloneSettingsProjectionCommand(binding),
    ],
  })
  const settingsDestination = createSettingsCatalogDestination(coordination)
  const readSettings = (request: Parameters<typeof catalog.read>[1]) =>
    catalog.read(options.catalogPrincipal, request)
  const permissionRelease = options.permissionRelease
  const write = createTenantSettingsWrite({
    scope: options.scope,
    domain: options.domain,
    storage: options.storage,
    materials: options.materials,
    identity: options.identity,
    writer: options.catalogPrincipal,
    capture: options.capture,
    warn: options.warn,
    release: () => permissionRelease?.(),
    ...(options.permissionDeclared === undefined ? {} : { declared: options.permissionDeclared }),
    async epoch() {
      if (opening === undefined) {
        const mode = await (options.openMode?.() ?? 'provider')
        if (mode === undefined) return undefined
        opening ??= open(mode)
      }
      const runtime = await opening
      return runtime.kind === 'created' ? runtime.epoch : undefined
    },
  })
  const governance = prepareTenantGovernance({
    ...options,
    settings: createSessionPermissionSettingsResolver({
      declarations: () => options.permissionDeclarations?.() ?? [],
      async organizationSource(input) {
        return organizationSettingsSource(input)
      },
    }),
  })
  async function open(mode: TenantGovernanceMode) {
    const runtime = await governance.open(mode)
    if (runtime.kind !== 'created') {
      await write.close()
      await catalog.close()
      return runtime
    }
    return {
      ...runtime,
      async close() {
        const result = await runtime.close()
        if (result.kind === 'closed') {
          await write.close()
          await catalog.close()
        }
        return result
      },
    }
  }
  let opening: ReturnType<typeof open> | undefined
  return {
    readSettings,
    settings: {
      read: readSettings,
      layersOf: write.layersOf,
      writer: write.writer,
      changes: write.changes,
      secretWritten: write.secretWritten,
    },
    releaseSettings: { unsettled: write.unsettled, rebase: write.rebase },
    destination: {
      seal: (reservation: Parameters<typeof settingsDestination.seal>[0]) =>
        reservation.binding.owner !== 'settings'
          ? governance.destination.seal(reservation)
          : reservation.binding.destination === destination
            ? settingsDestination.seal(reservation)
            : WRITE_DESTINATIONS.has(reservation.binding.destination)
              ? write.destination.seal(reservation)
              : governance.destination.seal(reservation),
    },
    open: (mode: TenantGovernanceMode = 'provider') => (opening ??= open(mode)),
  }
}
