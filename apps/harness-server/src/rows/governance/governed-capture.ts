import type { CategoryAsker, CategoryView } from '@omne-harness/assets'
import type { CaptureScope } from '@omne-harness/assets-local'

export type GovernedCapture = () => CaptureScope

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
