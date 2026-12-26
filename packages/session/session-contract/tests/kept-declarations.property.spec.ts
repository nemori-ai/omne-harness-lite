import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { loopSelections, type DeclarationChange } from '../src/index.ts'
import { keptChanges, keptRecords } from '../src/kept-declarations.ts'
import { creation, evidence } from '../src/testing.ts'

const basis = evidence('basis')
const name = fc.constantFrom('a', 'b', 'c')
const material = (value: number) => ({ schema: basis, value }) as never
const change: fc.Arbitrary<DeclarationChange> = fc.oneof(
  fc.record({ kind: fc.constant('loop'), name, authorization: fc.constant(basis) }),
  fc.record({ kind: fc.constant('title'), value: name, authorization: fc.constant(basis) }),
  fc.record({ kind: fc.constant('workspace'), value: name, basis: fc.constant(basis) }),
  fc.record({ kind: fc.constantFrom('declaration', 'recovery-input'), item: name, value: name }),
  fc.record({ kind: fc.constant('context-registration'), registration: fc.constant(basis) }),
  fc.uniqueArray(name, { minLength: 1 }).chain(blocks =>
    fc.nat().map(value => ({
      kind: 'context-step-commit',
      updates: blocks.map(block => ({ block, value: material(value) })),
    })),
  ),
) as never
const changes = fc.array(change, { maxLength: 30 })

const last = (all: readonly DeclarationChange[], kind: DeclarationChange['kind']) =>
  all.findLast(item => item.kind === kind)
const isNamed = (
  item: DeclarationChange,
): item is Extract<DeclarationChange, { kind: 'declaration' | 'recovery-input' }> =>
  item.kind === 'declaration' || item.kind === 'recovery-input'
const blockIn = (all: readonly DeclarationChange[], block: string) => {
  for (const item of all.toReversed())
    if (item.kind === 'context-step-commit')
      for (const update of item.updates) if (update.block === block) return update.value
  return null
}

describe('what a thread keeps of its changes when a session follows another', () => {
  it('answers every later read as the whole list does', () => {
    fc.assert(
      fc.property(changes, all => {
        const kept = keptChanges(all)
        expect(last(kept, 'title')).toBe(last(all, 'title'))
        const of = { creation: creation() }
        expect(loopSelections({ ...of, changes: kept })).toEqual(
          loopSelections({ ...of, changes: all }),
        )
        for (const kind of ['workspace', 'context-registration'] as const)
          expect(kept.filter(item => item.kind === kind)).toEqual(
            all.filter(item => item.kind === kind),
          )
        for (const block of ['a', 'b', 'c']) expect(blockIn(kept, block)).toBe(blockIn(all, block))
        const named = Map.groupBy(all.filter(isNamed), ({ kind, item }) => `${kind} ${item}`)
        expect(new Set(kept.filter(isNamed))).toEqual(
          new Set([...named.values()].map(items => items.at(-1))),
        )
        expect(kept.filter(({ kind }) => kind === 'title').length).toBeLessThanOrEqual(1)
        expect(kept.filter(({ kind }) => kind === 'loop').length).toBeLessThanOrEqual(2)
        expect(all.filter(item => kept.includes(item))).toEqual(kept)
        expect(keptChanges(kept)).toEqual(kept)
      }),
    )
  })

  it('does not grow with the steps: one commit a block and scope at most', () => {
    fc.assert(
      fc.property(fc.array(fc.tuple(change, name), { maxLength: 40 }), pairs => {
        const records = pairs.map(([declaration, scope]) => ({ scope, declaration }))
        const steps = keptRecords(records).filter(
          ({ declaration }) => declaration.kind === 'context-step-commit',
        )
        expect(steps.length).toBeLessThanOrEqual(9)
        const ofScope = (all: typeof records | typeof steps, scope: string) =>
          all.flatMap(item => (item.scope === scope ? [item.declaration] : []))
        for (const scope of ['a', 'b', 'c'])
          for (const block of ['a', 'b', 'c'])
            expect(blockIn(ofScope(steps, scope), block)).toBe(
              blockIn(ofScope(records, scope), block),
            )
      }),
    )
  })
})
