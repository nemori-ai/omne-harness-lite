// @module-tag slow
// The first look at one entry fits in 4 KB; what does not fit is asked for by path (C109).
//
// It asks the tool the way the binding does, without a Run: the Run of a tool call does not reach its
// terminal on this tree today (see the plan's out-of-circle findings), and that defect is not this one.
import { callFailureText } from '@omne-harness/tool-contract/provider'
import { CATALOG, deployment, list, type Contract, type Registry } from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { answerExtensionPoints, attachExtensionSight } from '@omne-harness/plugin-tools'
import { createExtensionSights } from '../../../src/rows/tool-bindings/extension-points.ts'
import { expect, it } from 'vitest'
import { savedTenant } from '../../r9/support.ts'
import { onReleaseTree, toolCallsByRequest } from '../../support/release-tree.ts'

const FIRST_ANSWER_BYTES = 4096

const bytesOf = (text: string): number => new TextEncoder().encode(text).length

const pointNames = (registry: Registry): readonly string[] => {
  const listing = list(registry, CATALOG, null, deployment)
  return listing.kind === 'read'
    ? listing.items.map(({ entry }) => (entry.item as Contract).name)
    : []
}

it(
  'every point of the release answers a first look that fits in 4 KB',
  { tags: ['slow'], timeout: 300_000 },
  async () => {
    const exitCode = await onReleaseTree({ script: toolCallsByRequest(() => []) }, async tree => {
      const service = tree.scope.get(dynamisKey) as DynamisService
      const registry = service.registry()
      const names = pointNames(registry)
      expect(names.length, 'the catalog is read').toBeGreaterThan(40)

      const sights = createExtensionSights({
        registry: () => service.registry(),
        reportsOf: async () => undefined,
        onChanged: () => () => undefined,
        process: 'test',
      })
      const sight = sights.of(savedTenant(tree.home))
      const controller = new AbortController()
      const scope = attachExtensionSight({ context: { signal: controller.signal } } as never, sight)
      void scope

      const over: string[] = []
      let largest = 0
      let largestName = ''
      for (const name of names) {
        const answer = await answerExtensionPoints({ command: 'show', params: { name } } as never, {
          signal: controller.signal,
        })
        const text =
          'ok' in answer ? answer.ok : callFailureText('OmneExtensionPoints', answer.failure)
        const size = bytesOf(text)
        if (size > largest) {
          largest = size
          largestName = name
        }
        if (size > FIRST_ANSWER_BYTES) over.push(`${name}: ${String(size)} bytes`)
      }
      sights.close()
      expect(over, 'a first look that does not fit: cut it, let the rest be asked for').toEqual([])
      console.log(
        `${String(names.length)} points looked at; the largest is ${largestName} at ${String(largest)} bytes of ${String(FIRST_ANSWER_BYTES)}`,
      )
    })
    expect(exitCode).toBe(0)
  },
)
