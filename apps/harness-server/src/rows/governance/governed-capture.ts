import type { CategoryAsker, CategoryView } from '@omne-harness/assets'
import type { CaptureScope } from '@omne-harness/assets-local'
import type { SettingsTarget } from '@omne-harness/settings'
import type { StandaloneCaptureScope } from '@omne-harness/settings-local'

export type GovernedCapture = () => CaptureScope
/** The targets the governance of a tenant has declarations of: what its catalog is read against, and nothing else the tenant holds. */
export type GovernedScope = () => Readonly<{
  assets: CaptureScope
  independent: StandaloneCaptureScope
}>

export const governedTargets =
  (targets: () => readonly SettingsTarget[]): GovernedScope =>
  () => {
    const named = targets()
    return {
      assets: {
        excluded: [],
        within: named.flatMap(target => (target.kind === 'asset' ? [target.holdingRef] : [])),
      },
      independent: { within: named.filter(target => target.kind === 'independent') },
    }
  }

/** Every holding is a settings candidate, except those of categories whose contract declares no settings. */
export function governedCapture(
  categories: Pick<CategoryView, 'list' | 'lookup'>,
  asker: CategoryAsker,
): GovernedCapture {
  return () => ({
    excluded: categories
      .list(asker)
      .map(listing => listing.category)
      .filter(category => categories.lookup(category, asker)?.settings === undefined),
  })
}

export const NAMED_TARGETS: CaptureScope = Object.freeze({ excluded: Object.freeze([]) })
