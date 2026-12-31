import { reviewsConformance } from '@omne-harness/guardian/testing'
import { describe, expect, it } from 'vitest'
import participant from '../../src/storage/participant.ts'
import reader from '../../src/storage/read.ts'
import { inProcessReviews } from './in-process.ts'

const AT = { tenant: 'tenant-1', session: 'session-1' }
const kept = {
  id: 'a',
  line: 'line-1',
  last: 'word-1',
  content: 'content-1',
  act: 'Shell execute',
  model: 'some/model',
  criteria: '1',
  atMs: 1,
  review: { state: 'concluded', outcome: { kind: 'unasked', why: 'held-often' } },
} as const

describe('the reviews over SQL', () => {
  it.each(reviewsConformance)('$name', async ({ run }) => {
    await expect(run(async () => inProcessReviews().reviews)).resolves.toBeUndefined()
  })

  it('throw where nobody can say what is kept: that is never nothing, and never refused', async () => {
    const broken: Parameters<typeof inProcessReviews>[0] = {}
    const { reviews } = inProcessReviews(broken)
    expect(await reviews.keep(AT, null, kept)).toBe(true)
    for (const now of ['unreadable', 'other-key'] as const) {
      broken.now = now
      await expect(reviews.read(AT, 'a')).rejects.toThrow('cannot be read')
      await expect(reviews.lately(AT, 'line-1', 'word-1', 3)).rejects.toThrow('cannot be read')
      await expect(reviews.latest(AT, 3)).rejects.toThrow('cannot be read')
    }
    broken.now = 'unknown'
    await expect(reviews.keep(AT, kept.review, { ...kept, atMs: 2 })).rejects.toThrow('unknown')
    const nowhere = { ...AT, tenant: 'nowhere' }
    await expect(reviews.read(nowhere, 'a')).rejects.toThrow('no storage')
    await expect(reviews.keep(nowhere, null, kept)).rejects.toThrow('no storage')
  })

  it('fail over a row that is no review instead of skipping it', async () => {
    const { reviews, database } = inProcessReviews()
    await reviews.keep(AT, null, kept)
    database('tenant-1').exec(`UPDATE gd_reviews SET record = '{"id":"a"}'`)
    await expect(reviews.read(AT, 'a')).rejects.toThrow()
    await expect(reviews.latest(AT, 3)).rejects.toThrow()
  })

  it('give no more than a hundred, whatever is asked for', async () => {
    const { reviews } = inProcessReviews()
    for (let n = 0; n < 101; n += 1)
      await reviews.keep(AT, null, { ...kept, id: `r${String(n)}`, atMs: n })
    expect(await reviews.latest(AT, 1000)).toHaveLength(100)
  })
})

it('no script and no read but those there are is run', () => {
  expect(participant.execute({ script: 'drop' }, {} as never)).toMatchObject({ kind: 'failed' })
  expect(reader.read({ read: 'drop', args: [] }, {} as never)).toMatchObject({ kind: 'failed' })
})
