import { listAssets, MAX_ASSET_PAGE, type AssetEntry } from '@omne-harness/assets'
import type { AssetLayers } from '../tenant-assets/layers.ts'

/** Every entry of one category in these layers; undefined when a layer cannot be listed whole. */
export async function entriesOf(
  layers: Pick<AssetLayers, 'sources'>,
  category: string,
): Promise<readonly AssetEntry[] | undefined> {
  const entries: AssetEntry[] = []
  let after: string | null = null
  do {
    const answer = await listAssets(layers.sources, { category, after, limit: MAX_ASSET_PAGE })
    if (answer.state !== 'read' || answer.page.completeness === 'partial') return undefined
    entries.push(...answer.page.items)
    after = answer.page.next
  } while (after !== null)
  return entries
}
