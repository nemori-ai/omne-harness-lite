// @module-tag slow
// What every category of the release says to whoever writes one of its own (C105, C203).
import { assetCategoriesKey } from '@omne-harness/assets-cordis-contract'
import type { AssetCategoriesService } from '@omne-harness/assets-cordis-contract/cordis'
import { shapeProblem, type Shape } from '@omne-harness/shape'
import { expect, it } from 'vitest'
import { savedTenant } from '../../r9/support.ts'
import { onReleaseTree, toolCallsByRequest } from '../../support/release-tree.ts'

type Listing = Readonly<{
  category: string
  creation?: 'none' | 'data' | 'directory'
  display?: Readonly<{ when?: string; trial?: string; authoring?: string }>
}>

const said = (value: unknown): boolean => typeof value === 'string' && value.trim() !== ''

it(
  'every category a person can make one of says when to use it, how to try one, what one looks like, and one to copy',
  { tags: ['slow'], timeout: 300_000 },
  async () => {
    const exitCode = await onReleaseTree({ script: toolCallsByRequest(() => []) }, async tree => {
      const tenant = savedTenant(tree.home)
      const categories = tree.scope.get(assetCategoriesKey) as AssetCategoriesService
      const listed = categories.view.list(tenant) as readonly Listing[]
      expect(listed.length, 'the release has its categories').toBeGreaterThan(10)

      const wrong: string[] = []
      let checked = 0
      for (const listing of listed) {
        const { category } = listing
        const contract = categories.view.lookup(category, tenant)
        if (contract === undefined) {
          wrong.push(`${category}: it is listed but has no body contract`)
          continue
        }
        const display = listing.display ?? {}
        // A category nobody can make one of through here says so; the rest owe an author every piece.
        if (listing.creation === 'none') continue
        checked += 1
        if (!said(display.when)) wrong.push(`${category}: it does not say when to use it`)
        if (!said(display.trial)) wrong.push(`${category}: it does not say how to try one`)
        if (!said(display.authoring)) wrong.push(`${category}: it gives no one to copy`)
        const shape = (contract as { shape?: Shape }).shape
        if (shape === undefined) {
          wrong.push(`${category}: it does not say what one looks like`)
          continue
        }
        const problem = shapeProblem(shape)
        if (problem !== null) wrong.push(`${category}: its shape is not well formed: ${problem}`)
      }
      expect(wrong).toEqual([])
      console.log(`${String(checked)} categories a person can make one of: each says all four`)
      expect(checked).toBeGreaterThan(5)
    })
    expect(exitCode).toBe(0)
  },
)
