import { MAX_ASSET_PAGE, type CategoryView } from '@omne-harness/assets'
import type { AssetsLocal } from '@omne-harness/assets-local'
import type {
  SettingsBasis,
  SettingsFailure,
  SettingsTarget,
  SettingsViewRequest,
} from '@omne-harness/settings'
import {
  reconcileToolSettings,
  type GovernedToolSettings,
  type ReleaseSettingsMaintenance,
} from './tool-settings-rebase.ts'

type Held = Pick<
  AssetsLocal,
  'listHeld' | 'readHeldCapability' | 'readHolding' | 'listVersions' | 'readVersion'
>
export type HeldSettingsMendInput = Readonly<{
  tenantRef: string
  assets(): Promise<Held | undefined>
  categories: Pick<CategoryView, 'list' | 'lookup'>
  releaseSettings: ReleaseSettingsMaintenance
  warn(message: string): void
}>

const named = (
  { category, name, assetRef }: Readonly<{ category: string; name: string; assetRef: string }>,
  holdingRef: string,
  scopeRef: string,
): GovernedToolSettings => ({
  name: `${category}:${name}`,
  assetRef,
  target: { kind: 'asset', holdingRef, scopeRef },
})

async function everyHeld(
  { tenantRef, categories }: HeldSettingsMendInput,
  assets: Held,
): Promise<readonly GovernedToolSettings[]> {
  const found: GovernedToolSettings[] = []
  for (const { category } of categories.list(tenantRef)) {
    if (categories.lookup(category, tenantRef)?.settings === undefined) continue
    let after: string | null = null
    do {
      const page = await assets.listHeld({ category, after, limit: MAX_ASSET_PAGE })
      if (page.kind === 'rejected') break
      for (const { name, assetRef, holdingRef } of page.items)
        found.push(named({ category, name, assetRef }, holdingRef, tenantRef))
      after = page.next
    } while (after !== null)
  }
  return found
}

async function heldAt(
  { tenantRef }: HeldSettingsMendInput,
  assets: Held,
  targets: readonly SettingsTarget[],
): Promise<readonly GovernedToolSettings[]> {
  const found: GovernedToolSettings[] = []
  for (const target of targets) {
    if (target.kind !== 'asset' || target.scopeRef !== tenantRef) continue
    const { holdingRef, scopeRef } = target
    const read = await assets.readHolding({ holdingRef, scopeRef })
    if (read.kind === 'holding') found.push(named(read.holding, holdingRef, scopeRef))
  }
  return found
}

/**
 * Reads the settings of a tenant, and where a new version of an asset declares other items than the one its stored values
 * are of, first brings those values onto it. Without that one such asset makes every reading it is part of fail.
 */
export function mendingRead(
  input: HeldSettingsMendInput,
  read: (request: SettingsViewRequest) => Promise<SettingsBasis | SettingsFailure>,
): typeof read {
  let mending: Promise<void> = Promise.resolve()
  async function mend(targets: readonly SettingsTarget[]): Promise<void> {
    const assets = await input.assets()
    if (assets === undefined) return
    const { releaseSettings, tenantRef, warn } = input
    const held =
      targets.length === 0 ? await everyHeld(input, assets) : await heldAt(input, assets, targets)
    for (const each of held)
      await reconcileToolSettings({ releaseSettings, assets, tenantRef, warn }, each)
  }
  return async request => {
    const first = await read(request)
    if (!('kind' in first) || first.reason !== 'definition_changed') return first
    const mended = mending.then(() => mend(request.targets)).catch(() => undefined)
    mending = mended
    await mended
    return read(request)
  }
}
