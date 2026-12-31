// @module-tag slow
// Opens a real SQLite storage with its worker threads for every case.
import { reviewsConformance } from '@omne-harness/guardian/testing'
import { afterEach, describe, expect, it } from 'vitest'
import { openSqlWorld, type SqlWorld } from './world.ts'

describe('the reviews in a real storage hold what every store of them holds', () => {
  const open: SqlWorld[] = []
  afterEach(async () => {
    await Promise.all(open.splice(0).map(world => world.close()))
  })
  const opened = async (root?: string) => {
    const world = await openSqlWorld(root === undefined ? {} : { root })
    open.push(world)
    return world
  }

  it.each(reviewsConformance)('$name', async ({ run }) => {
    await expect(run(async () => (await opened()).reviews)).resolves.toBeUndefined()
  })

  it('a review outlives the process that kept it', async () => {
    const first = await opened()
    const at = { tenant: 'tenant-1', session: 'session-1' }
    const kept = {
      id: 'a',
      line: 'line-1',
      last: 'word-1',
      content: 'content-1',
      act: 'Shell execute',
      model: 'some/model',
      criteria: '1',
      atMs: 1,
      review: { state: 'reviewing', attempt: 1, until: 9 },
    } as const
    await first.reviews.keep(at, null, kept)
    await first.close()
    open.length = 0
    expect(await (await opened(first.root)).reviews.read(at, 'a')).toEqual(kept)
  })
})
