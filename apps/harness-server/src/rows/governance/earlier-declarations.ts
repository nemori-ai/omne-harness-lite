import { MAX_ASSET_PAGE } from '@omne-harness/assets'
import type { AssetsLocal } from '@omne-harness/assets-local'
import { canonicalText } from '@omne-harness/authorization'
import type {
  SettingDefinitions,
  SettingsDefinitionRef,
  SettingsTarget,
} from '@omne-harness/settings'
import type { createStandaloneSettingsOwner } from '@omne-harness/settings-local'
import type { ReleaseSettingsStored } from './settings-rebase.ts'
import { settingsDefinitionRef } from './tool-settings-rebase.ts'

export type UnsettledSettings = Readonly<{
  target: SettingsTarget
  name: string
  stored: ReleaseSettingsStored
  declared: SettingsDefinitionRef
}>
type Previous =
  | Readonly<{ kind: 'found'; definition: SettingDefinitions }>
  | Readonly<{ kind: 'absent'; isKnown?: true }>
  | Readonly<{ kind: 'unknown' }>
export type PreviousDeclarations = (
  each: Pick<UnsettledSettings, 'target' | 'stored' | 'declared'>,
) => Promise<Previous>
async function versionDeclaring(
  assets: Pick<AssetsLocal, 'listVersions' | 'readVersion'>,
  assetRef: string,
  definitionRef: SettingsDefinitionRef,
): Promise<Previous> {
  let after: string | null = null
  do {
    const page = await assets.listVersions({ assetRef, after, limit: MAX_ASSET_PAGE })
    if (page.kind !== 'page') return { kind: 'unknown' }
    for (const version of page.versions) {
      const read = await assets.readVersion({ assetRef, version })
      if (read.kind !== 'version') return { kind: 'unknown' }
      const { declaration } = read.version
      if (
        declaration.kind === 'declared' &&
        canonicalText(declaration.definitionRef) === canonicalText(definitionRef)
      )
        return { kind: 'found', definition: declaration.definition }
    }
    after = page.next
  } while (after !== null)
  return { kind: 'absent' }
}

export function previousDeclarations(
  sources: Readonly<{
    assets(): Promise<Pick<AssetsLocal, 'readHolding' | 'listVersions' | 'readVersion'> | undefined>
    targets: Pick<ReturnType<typeof createStandaloneSettingsOwner>, 'readTarget'>
  }>,
): PreviousDeclarations {
  return async ({ target, stored: { definitionRef } }) => {
    if (target.kind === 'asset') {
      const { holdingRef, scopeRef } = target
      const assets = await sources.assets()
      const held = await assets?.readHolding({ holdingRef, scopeRef })
      return assets === undefined || held?.kind !== 'holding'
        ? { kind: 'unknown' }
        : versionDeclaring(assets, held.holding.assetRef, definitionRef)
    }
    const read = await sources.targets.readTarget(target)
    if (read.kind !== 'found') return { kind: 'unknown' }
    const { before } = read
    return before !== undefined &&
      canonicalText(settingsDefinitionRef(before)) === canonicalText(definitionRef)
      ? { kind: 'found', definition: before }
      : { kind: 'absent' }
  }
}

/** Versions are only ever added and never rewritten, so what was found of them, or not found in them, holds until the
 * asset declares something else. Kept in this process, for as long as the target is unsettled. */
export function rememberingDeclarations(previous: PreviousDeclarations) {
  const known = new Map<string, Previous>()
  const keyOf = ({ target, stored, declared }: Parameters<PreviousDeclarations>[0]) =>
    canonicalText([target, stored.definitionRef, declared])
  return {
    async of(each: Parameters<PreviousDeclarations>[0]): Promise<Previous> {
      if (each.target.kind !== 'asset') return previous(each)
      const key = keyOf(each)
      const kept = known.get(key)
      if (kept !== undefined) return kept
      const found = await previous(each)
      if (found.kind !== 'unknown')
        known.set(key, found.kind === 'absent' ? { ...found, isKnown: true } : found)
      return found
    },
    forget: (each: UnsettledSettings) => void known.delete(keyOf(each)),
    keepOnly(unsettled: readonly UnsettledSettings[]): void {
      const keys = new Set(unsettled.map(keyOf))
      for (const key of known.keys()) if (!keys.has(key)) known.delete(key)
    },
  }
}
