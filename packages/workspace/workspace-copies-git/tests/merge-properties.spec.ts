/**
 * @module-tag slow
 * Every case starts half a dozen git processes.
 */
import { join } from 'node:path'
import fc from 'fast-check'
import { expect, it } from 'vitest'
import type { LineSpan } from '@omne-harness/line-changes'
import type { FileMerge } from '@omne-harness/workspace-contract'
import { createGitCopies } from '@omne-harness/workspace-copies-git'
import { scratch, versions } from './scratch.ts'

/** Few different lines, many of them alike, as braces and empty lines are: where merge engines come apart. */
const line = fc.constantFrom('}', '', '  }', 'a', 'b', 'c', 'd', 'e\r')
const content = fc
  .tuple(fc.array(line, { maxLength: 14 }), fc.boolean())
  .map(([lines, isEnded]) => lines.join('\n') + (isEnded && lines.length > 0 ? '\n' : ''))

const edit = fc.record({
  at: fc.nat(14),
  removes: fc.nat(3),
  adds: fc.array(fc.oneof(line, fc.constantFrom('x', 'y')), { maxLength: 3 }),
})

type Edit = Readonly<{ at: number; removes: number; adds: readonly string[] }>

const edited = (base: string, edits: readonly Edit[]) => {
  const lines = base.split('\n')
  for (const { at, removes, adds } of edits) lines.splice(at % (lines.length + 1), removes, ...adds)
  return lines.join('\n')
}

const three = fc
  .tuple(content, fc.array(edit, { maxLength: 3 }), fc.array(edit, { maxLength: 3 }))
  .map(([base, left, right]) => ({ base, left: edited(base, left), right: edited(base, right) }))

const linesIn = (text: string) => text.match(/[^\n]*\n|[^\n]+$/gu) ?? []
const at = (text: string, { start, count }: LineSpan) =>
  linesIn(text)
    .slice(start, start + count)
    .join('')

const swapped = (merge: FileMerge) => {
  const other = { left: 'right', right: 'left', both: 'both' } as const
  const flip = <T extends { left: LineSpan; right: LineSpan }>(each: T) => ({
    ...each,
    left: each.right,
    right: each.left,
  })
  if (merge.kind === 'merged')
    return { ...merge, changes: merge.changes.map(each => ({ ...flip(each), by: other[each.by] })) }
  if (merge.kind === 'overlapping')
    return {
      ...merge,
      overlaps: merge.overlaps.map(flip),
      changes: merge.changes.map(each => ({ ...flip(each), by: other[each.by] })),
    }
  return merge
}

it('gives every change of either side a place, says the same from either side, and never fails', async () => {
  const place = await scratch()
  const copies = createGitCopies({ scratchDirectory: join(place.base, 'merging') })
  const seen = { merged: 0, overlapping: 0 }
  try {
    await fc.assert(
      fc.asyncProperty(three, async ({ base, left, right }) => {
        const merge = await copies.mergeFile(versions(base, left, right))
        if (merge.kind !== 'merged' && merge.kind !== 'overlapping')
          throw new Error(JSON.stringify(merge))
        seen[merge.kind]++
        expect(swapped(await copies.mergeFile(versions(base, right, left)))).toEqual(merge)

        const places =
          merge.kind === 'merged' ? merge.changes : [...merge.overlaps, ...merge.changes]
        for (const [side, text] of [
          ['left', left],
          ['right', right],
        ] as const) {
          let rebuilt = ''
          let from = 0
          for (const each of [...places].sort((a, b) => a.base.start - b.base.start)) {
            rebuilt +=
              at(base, { start: from, count: each.base.start - from }) + at(text, each[side])
            from = each.base.start + each.base.count
          }
          expect(rebuilt + at(base, { start: from, count: Infinity })).toBe(text)
        }
        if (merge.kind === 'overlapping')
          for (const each of merge.overlaps)
            expect(at(left, each.left)).not.toBe(at(right, each.right))
        else
          for (const each of merge.changes)
            expect(at(new TextDecoder().decode(merge.content), each.merged)).toBe(
              each.by === 'right' ? at(right, each.right) : at(left, each.left),
            )
      }),
      { numRuns: 400 },
    )
  } finally {
    await place.clear()
  }
  expect(seen.merged).toBeGreaterThan(40)
  expect(seen.overlapping).toBeGreaterThan(40)
}, 600_000)
