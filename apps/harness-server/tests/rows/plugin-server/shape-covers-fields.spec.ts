// @module-tag slow
// A point's shape names every field its own `fields` names: a shape that forgets one refuses a member that is right (C101).
import { CATALOG, deployment, list, type Contract, type Registry } from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import type { Shape } from '@omne-harness/shape'
import { expect, it } from 'vitest'
import { onReleaseTree, toolCallsByRequest } from '../../support/release-tree.ts'

const contractsOf = (registry: Registry): readonly Contract[] => {
  const listing = list(registry, CATALOG, null, deployment)
  return listing.kind === 'read' ? listing.items.map(({ entry }) => entry.item as Contract) : []
}

it(
  'every point whose shape is an object names in it every field its own fields name',
  { tags: ['slow'], timeout: 300_000 },
  async () => {
    const exitCode = await onReleaseTree({ script: toolCallsByRequest(() => []) }, async tree => {
      const registry = (tree.scope.get(dynamisKey) as DynamisService).registry()
      const contracts = contractsOf(registry)
      expect(contracts.length, 'the catalog is read').toBeGreaterThan(40)

      const missing: string[] = []
      let checked = 0
      for (const contract of contracts) {
        const shape = contract.item.shape as Shape | undefined
        if (shape === undefined || shape.kind !== 'object') continue
        checked += 1
        const named = new Set(Object.keys(shape.fields))
        for (const field of Object.keys(contract.item.fields))
          if (!named.has(field)) missing.push(`${contract.name}: its shape forgets ${field}`)
      }
      expect(missing, 'a shape that forgets a field refuses a member that is right').toEqual([])
      console.log(`${String(checked)} object shapes: each names every field of its point`)
      expect(checked).toBeGreaterThan(10)
    })
    expect(exitCode).toBe(0)
  },
)
