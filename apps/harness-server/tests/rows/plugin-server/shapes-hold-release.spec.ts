// @module-tag slow
// Every declared shape on the server tree holds what its own example says, and names a field left out (C101, C102).
import { CATALOG, deployment, list, type Contract, type Registry } from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { misfit, shapeProblem, type Shape } from '@omne-harness/shape'
import { expect, it } from 'vitest'
import { onReleaseTree, toolCallsByRequest } from '../../support/release-tree.ts'

const contractsOf = (registry: Registry): readonly Contract[] => {
  const listing = list(registry, CATALOG, null, deployment)
  return listing.kind === 'read' ? listing.items.map(({ entry }) => entry.item as Contract) : []
}

/**
 * The item the example shows. An example is written as the whole member an author copies, so the item is its
 * `data`; the ones written as lines for a person are no data at all and are left to the eye.
 */
function exampleItem(example: string): unknown | undefined {
  let read: unknown
  try {
    read = JSON.parse(example)
  } catch {
    return undefined
  }
  if (typeof read !== 'object' || read === null) return undefined
  const member = read as Record<string, unknown>
  return 'point' in member && 'data' in member ? member['data'] : read
}

const requiredFields = (shape: Shape): readonly string[] =>
  shape.kind === 'object'
    ? Object.entries(shape.fields)
        .filter(([, field]) => field.optional !== true)
        .map(([name]) => name)
    : []

it(
  'every point of the server tree declares a shape that is well formed, and a member left short is named at that field',
  { tags: ['slow'], timeout: 300_000 },
  async () => {
    const exitCode = await onReleaseTree({ script: toolCallsByRequest(() => []) }, async tree => {
      const registry = (tree.scope.get(dynamisKey) as DynamisService).registry()
      const contracts = contractsOf(registry)
      expect(contracts.length, 'the catalog is read').toBeGreaterThan(40)

      const malformed = contracts
        .filter(contract => contract.item.shape !== undefined)
        .map(contract => [contract.name, shapeProblem(contract.item.shape as Shape)] as const)
        .filter(([, problem]) => problem !== null)
      expect(malformed, 'a declared shape that is not itself a well-formed one').toEqual([])

      let checked = 0
      const wrong: string[] = []
      for (const contract of contracts) {
        const shape = contract.item.shape as Shape | undefined
        const { example } = contract
        if (shape === undefined || example === undefined) continue
        const value = exampleItem(example)
        if (value === undefined || typeof value !== 'object' || value === null) continue
        const unfit = misfit(shape, value)
        if (unfit !== null) {
          wrong.push(`${contract.name}: its own example does not fit: ${JSON.stringify(unfit)}`)
          continue
        }
        checked += 1
        for (const field of requiredFields(shape)) {
          const short = { ...(value as Record<string, unknown>) }
          delete short[field]
          const said = misfit(shape, short)
          if (said?.at[0] !== field)
            wrong.push(`${contract.name}: without ${field} it does not name that field`)
        }
      }
      expect(wrong).toEqual([])
      console.log(`${String(checked)} points: the example fits, and every required field is named`)
      expect(checked, 'the points whose example is data are really checked').toBeGreaterThan(10)
    })
    expect(exitCode).toBe(0)
  },
)
