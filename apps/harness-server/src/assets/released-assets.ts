import type { CategoryView, KeyBinding } from '@omne-harness/assets'
import type { AssetsReleaseItem } from '@omne-harness/assets-local'
import { releaseSearchConfigurations, WEB_SEARCH_CATEGORY } from '../rows/web-search/category.ts'
import { searchConfigurationItems } from '../rows/web-search/installation.ts'
import { SEARCH_KEYS } from '../rows/web-search/credentials.ts'
import type { OfficialHolding } from './official-holdings.ts'

/** The assets the release itself holds for every tenant, by category. They are there while their category is. */
export type ReleasedCategory = Readonly<{
  category: string
  keys: KeyBinding
  holdings(): readonly Readonly<{
    name: string
    holding: Extract<OfficialHolding, { kind: 'declared' }>
  }>[]
  items(tenantRef: string): readonly AssetsReleaseItem[]
}>
export const RELEASED_CATEGORIES: readonly ReleasedCategory[] = [
  {
    category: WEB_SEARCH_CATEGORY,
    keys: SEARCH_KEYS,
    holdings: releaseSearchConfigurations,
    items: searchConfigurationItems,
  },
]
const released = (category?: string) =>
  RELEASED_CATEGORIES.filter(each => category === undefined || each.category === category)
export const releasedHoldings = (category?: string) =>
  released(category).flatMap(each => each.holdings())

/** What the keys of a category are bound to, as the category says; undefined: its assets keep none that are. */
export const keysOf =
  (view: () => Pick<CategoryView, 'lookup'> | undefined) =>
  (category: string): KeyBinding | undefined =>
    view()?.lookup(category, null)?.keys ?? released(category)[0]?.keys
