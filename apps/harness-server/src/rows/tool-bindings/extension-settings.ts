import { capabilityId, type CapabilityId, type ManagedAsset } from '@omne-harness/assets'
import type { HeldSetting, HeldSettings, SettingWritten } from '@omne-harness/assets-tools'
import type { TenantId } from '@omne-harness/legal-identity'
import type { WriteOutcome } from '@omne-harness/settings'
import type { ActingSettings, ActingSettingView } from '../governance/acting-settings.ts'
import type { SecretItemInput, SecretView } from '../settings/ports.ts'

type Asset = Readonly<{ category: string; name: string }>
type Configured = Extract<HeldSetting, { kind: 'secret' }>['configured']

export type HeldSettingsInput = Readonly<{
  acting: ActingSettings
  principal: unknown
  tenant: TenantId
  /** The asset as the tenant holds it now, as the management face answers this caller. */
  describe(capability: CapabilityId): Promise<ManagedAsset>
  /** Whether one secret is set, as the settings row answers this caller; absent, that is not known. */
  secrets(): Readonly<{ presence(input: SecretItemInput): Promise<SecretView['own']> }> | undefined
}>

const SET: Readonly<Record<string, Configured>> = { available: 'yes', unset: 'no', revoked: 'no' }

const WRITTEN: Readonly<Record<Exclude<WriteOutcome['kind'], 'not-writable'>, SettingWritten>> = {
  written: 'written',
  'no-change': 'no-change',
  denied: 'denied',
  'not-visible': 'gone',
  invalid: 'invalid',
  conflict: 'conflict',
  unavailable: 'unavailable',
  unknown: 'unknown',
}

function ordinary(view: Extract<ActingSettingView, { kind: 'ordinary' }>): HeldSetting {
  const { editable, effective, byPerson, experiment } = view
  const held = byPerson === undefined ? 'yes' : 'by-person'
  const writable = experiment === undefined ? held : 'experiment'
  return {
    kind: 'ordinary',
    item: view.item,
    title: view.declaration.title,
    revision: view.revision,
    schema: view.valueSchema,
    own: view.own,
    effective: effective.value,
    source: effective.source,
    writable: editable.kind === 'yes' ? writable : editable.reason,
  }
}

function isIndependentName(name: string): boolean {
  const slash = name.indexOf('/')
  return slash > 0 && slash < name.length - 1
}

function standingOfDescribed(
  described: ManagedAsset | undefined,
): 'held' | 'not-held' | 'denied' | 'unavailable' {
  if (described?.kind === 'asset') return 'held'
  if (described?.kind === 'absent') return 'not-held'
  if (described?.kind === 'denied') return 'denied'
  return 'unavailable'
}

/** The settings port of OmneExtensions over the row face: for the tenant and the principal of one call. */
export function heldSettingsOf(input: HeldSettingsInput): HeldSettings {
  const { acting, principal, tenant } = input

  async function held(asset: Asset): Promise<'held' | 'not-held' | 'denied' | 'unavailable'> {
    if (asset.category === 'independent') return isIndependentName(asset.name) ? 'held' : 'not-held'
    const capability = capabilityId(asset.category, asset.name)
    if (!capability.ok) return 'not-held'
    return standingOfDescribed(await input.describe(capability.id).catch(() => undefined))
  }

  async function configured(asset: Asset, item: string): Promise<Configured> {
    try {
      const asked = { principal, tenant, asset, item } as SecretItemInput
      return SET[(await input.secrets()?.presence(asked)) ?? ''] ?? 'unknown'
    } catch {
      return 'unknown'
    }
  }

  async function rowOf(asset: Asset, view: ActingSettingView): Promise<HeldSetting> {
    if (view.kind === 'ordinary') return ordinary(view)
    const head = { item: view.item, title: view.declaration.title, revision: view.revision }
    return view.kind === 'permission' || view.kind === 'unsettled'
      ? { ...head, kind: view.kind }
      : { ...head, kind: 'secret', configured: await configured(asset, view.item) }
  }

  return Object.freeze({
    async list(asset) {
      const standing = await held(asset)
      if (standing !== 'held') return standing
      const read = await acting.list({ principal, tenant, asset })
      if (read === 'not-visible') return asset.category === 'independent' ? 'not-held' : []
      if (read === 'denied' || read === 'unavailable') return read
      const rows: HeldSetting[] = []
      for (const view of read)
        if (view.kind !== 'ordinary' || view.retired === undefined)
          rows.push(await rowOf(asset, view))
      return rows
    },
    async write({ asset, item, operation, revision, change }) {
      const written = await acting.write({
        principal,
        tenant,
        asset,
        item,
        operation,
        expectedRevision: revision,
        change,
      })
      return written.kind === 'not-writable' ? written.reason : WRITTEN[written.kind]
    },
  })
}
