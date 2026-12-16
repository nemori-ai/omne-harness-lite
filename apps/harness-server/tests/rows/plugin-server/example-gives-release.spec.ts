// @module-tag slow
// Every point whose example is code and has no guest form: what that code gives must fit that point's
// shape. A point with a guest form is left out on purpose: there the example shows what a plugin
// writes, and the form makes the host's item from it, so the two sides are different by design.
import { CATALOG, deployment, list, type Contract, type Registry } from '@omne-harness/dynamis'
import { GUEST_FORMS_POINT } from '@omne-harness/plugin-host-local'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { misfit, misfitText, type Shape } from '@omne-harness/shape'
import { expect, it } from 'vitest'
import { onReleaseTree, toolCallsByRequest } from '../../support/release-tree.ts'

const REACT = Object.freeze({ createElement: (...args: unknown[]) => ({ args }) })

const contractsOf = (registry: Registry): readonly Contract[] => {
  const listing = list(registry, CATALOG, null, deployment)
  return listing.kind === 'read' ? listing.items.map(({ entry }) => entry.item as Contract) : []
}

type Member = Readonly<{ module?: string; export?: string }>

/** The file an example carries, when it carries one: its first line is the member, then `<file>:`, then that file. */
function codeOf(example: string): Readonly<{ member: Member; code: string }> | undefined {
  const lines = example.split('\n')
  let member: Member
  try {
    member = JSON.parse(lines[0] ?? '') as Member
  } catch {
    return undefined
  }
  if (member.module === undefined) return undefined
  const at = lines.findIndex(
    line => line.startsWith(member.module ?? '\u0000') && line.endsWith(':'),
  )
  return at < 0 ? undefined : { member, code: lines.slice(at + 1).join('\n') }
}

it(
  'every point whose example is code: what the code gives fits the shape of its point',
  { tags: ['slow'], timeout: 300_000 },
  async () => {
    const exitCode = await onReleaseTree({ script: toolCallsByRequest(() => []) }, async tree => {
      const registry = (tree.scope.get(dynamisKey) as DynamisService).registry()
      const contracts = contractsOf(registry)
      expect(contracts.length, 'the catalog is read').toBeGreaterThan(40)

      const formed = new Set(
        (list(registry, GUEST_FORMS_POINT, null, deployment).kind === 'read'
          ? list(registry, GUEST_FORMS_POINT, null, deployment)
          : { items: [] }
        ).items?.map(({ entry }) => entry.key) ?? [],
      )
      const wrong: string[] = []
      let checked = 0
      for (const contract of contracts) {
        if (formed.has(contract.name)) continue
        const shape = contract.item.shape as Shape | undefined
        const read = contract.example === undefined ? undefined : codeOf(contract.example)
        if (read === undefined || shape === undefined) continue
        const given = Object.freeze({
          React: REACT,
          shell: Object.freeze({}),
          ports: {},
          files: {},
        })
        let gave: unknown
        try {
          const mod = (await import(
            /* @vite-ignore */ `data:text/javascript,${encodeURIComponent(read.code)}`
          )) as Readonly<Record<string, unknown>>
          const made = mod[read.member.export ?? '']
          if (typeof made !== 'function') {
            wrong.push(`${contract.name}: its example exports no ${read.member.export ?? ''}`)
            continue
          }
          gave = (made as (given: object) => unknown)(given)
        } catch (error) {
          wrong.push(`${contract.name}: its example threw: ${String(error).slice(0, 90)}`)
          continue
        }
        checked += 1
        const unfit = misfit(shape, gave)
        if (unfit !== null) wrong.push(`${contract.name}: ${misfitText(unfit)}`)
      }
      expect(wrong, 'a point whose own example does not fit its own shape').toEqual([])
      console.log(`${String(checked)} points whose example is code: each one fits`)
      expect(checked, 'the points whose example is code are really checked').toBeGreaterThan(5)
    })
    expect(exitCode).toBe(0)
  },
)
