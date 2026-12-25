/**
 * @module-tag slow
 * Every merge starts half a dozen git processes.
 */
import { join } from 'node:path'
import fc from 'fast-check'
import { afterAll, beforeAll, expect, it } from 'vitest'
import {
  bytesOf,
  contentOf,
  type MergeAnswer,
  type MergeRequest,
} from '@omne-harness/file-view-contract'
import {
  brokenBy,
  DRAFT_ACTS,
  type DraftAct,
  type Tally,
} from '@omne-harness/file-view-contract/testing'
import { createGitCopies } from '@omne-harness/workspace-copies-git'
import { scratch } from './scratch.ts'

let place: Awaited<ReturnType<typeof scratch>>
beforeAll(async () => {
  place = await scratch()
})
afterAll(() => place.clear())

const SIDES = { left: 'draft', right: 'now', both: 'both' } as const

/** The engine asked as a source of files asks it: the draft is the left side, the file as it is now the right. */
async function merge(request: MergeRequest): Promise<MergeAnswer> {
  const copies = createGitCopies({ scratchDirectory: join(place.base, 'merging') })
  const answer = await copies.mergeFile({
    base: bytesOf(request.base),
    left: bytesOf(request.draft),
    right: bytesOf(request.now),
  })
  if (answer.kind !== 'merged' && answer.kind !== 'overlapping')
    throw new Error(JSON.stringify(answer))
  const changes = answer.changes.map(({ base, left, right, by }) => ({
    base,
    draft: left,
    now: right,
    by: SIDES[by],
  }))
  if (answer.kind === 'merged')
    return { kind: 'merged', content: contentOf(answer.content), changes }
  const overlaps = answer.overlaps.map(({ base, left, right }) => ({
    base,
    draft: left,
    now: right,
  }))
  return { kind: 'overlapping', overlaps, changes }
}

const act = fc.oneof(
  ...DRAFT_ACTS.map(({ name, weight }) => ({
    weight,
    arbitrary: fc.record<DraftAct>({
      name: fc.constant(name),
      at: fc.nat(11),
      how: fc.nat(5),
      more: fc.nat(2),
    }),
  })),
)
const acts = fc.array(act, { maxLength: 80, size: 'max' })

it.each([
  ['a draft keeps what it promises when this engine merges it', { isApart: false }],
  ['nobody is asked when the person and the others write in different places', { isApart: true }],
])('%s', { timeout: 120_000 }, async (_what, { isApart }) => {
  const tally: Tally = {}
  await fc.assert(
    fc.asyncProperty(acts, async each => {
      expect(await brokenBy(each, { merge, isConditional: true, isApart }, tally)).toEqual([])
    }),
    { numRuns: 120 },
  )
  expect(tally['has others'] ?? 0).toBeGreaterThan(20)
  if (!isApart) expect(tally['overlapping'] ?? 0).toBeGreaterThan(20)
})
