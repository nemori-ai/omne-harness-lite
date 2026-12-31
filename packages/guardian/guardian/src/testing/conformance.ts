import type { At, Review } from '@omne-harness/guardian-contract'
import type { Kept, Reviews } from '../ports.ts'

const AT: At = { tenant: 'tenant-1', session: 'session-1' }
const REVIEWING: Review = { state: 'reviewing', attempt: 1, until: 15_000 }
const HELD: Review = {
  state: 'concluded',
  outcome: { kind: 'judged', risk: 'high', basis: 'none', conclusion: 'hold' },
}
const kept = (id: string, change: Partial<Kept> = {}): Kept => ({
  id,
  line: 'line-1',
  last: 'word-1',
  content: 'content-1',
  act: 'Shell execute',
  model: 'some/model',
  criteria: '1',
  atMs: 1,
  review: HELD,
  ...change,
})

type Check = Readonly<{ name: string; run(open: () => Promise<Reviews>): Promise<void> }>
function same(found: unknown, expected: unknown, what: string): void {
  if (JSON.stringify(found) !== JSON.stringify(expected))
    throw new Error(`${what}: ${JSON.stringify(found)} instead of ${JSON.stringify(expected)}`)
}

/** What every store of reviews holds, whatever it is made of. */
export const reviewsConformance: readonly Check[] = [
  {
    name: 'a review is kept once under its name, and goes on only from what is kept',
    async run(open) {
      const reviews = await open()
      const first = kept('a', { review: REVIEWING })
      same(await reviews.read(AT, 'a'), null, 'before it is kept')
      same(await reviews.keep(AT, REVIEWING, first), false, 'a step on what is not there')
      same(await reviews.read(AT, 'a'), null, 'after a step on what is not there')
      same(await reviews.keep(AT, null, first), true, 'the first of its name')
      same(await reviews.read(AT, 'a'), first, 'as it was kept')
      same(await reviews.keep(AT, null, kept('a')), false, 'a second first')
      const again: Review = { ...REVIEWING, attempt: 2 }
      same(await reviews.keep(AT, again, kept('a')), false, 'a step on another state')
      same(await reviews.read(AT, 'a'), first, 'after the steps that were refused')
      same(await reviews.keep(AT, REVIEWING, kept('a')), true, 'the step that follows')
      same(await reviews.read(AT, 'a'), kept('a'), 'after it')
    },
  },
  {
    name: 'the outcomes come latest first, and what is still under way is none',
    async run(open) {
      const reviews = await open()
      const ids = async (most: number) =>
        (await reviews.lately(AT, 'line-1', 'word-1', most)).map(({ id }) => id)
      await reviews.keep(AT, null, kept('late', { atMs: 9 }))
      await reviews.keep(AT, null, kept('early', { atMs: 3 }))
      await reviews.keep(AT, null, kept('same-time', { atMs: 9 }))
      await reviews.keep(AT, null, kept('open', { atMs: 10, review: REVIEWING }))
      await reviews.keep(AT, null, kept('other-line', { atMs: 11, line: 'line-2' }))
      await reviews.keep(AT, null, kept('other-word', { atMs: 12, last: 'word-2' }))
      same(await ids(9), ['same-time', 'late', 'early'], 'of the line since the last word')
      same(await ids(1), ['same-time'], 'no more than asked for')
      const all = (await reviews.latest(AT, 3)).map(({ id }) => id)
      same(all, ['other-word', 'other-line', 'same-time'], 'of the tenant')
    },
  },
  {
    name: 'one tenant sees nothing of another',
    async run(open) {
      const reviews = await open()
      const other: At = { ...AT, tenant: 'tenant-2' }
      await reviews.keep(AT, null, kept('a'))
      same(await reviews.read(other, 'a'), null, 'the review of another tenant')
      same(await reviews.lately(other, 'line-1', 'word-1', 9), [], 'the line of another tenant')
      same(await reviews.latest(other, 9), [], 'the outcomes of another tenant')
      same(await reviews.keep(other, null, kept('a', { atMs: 2 })), true, 'the same name there')
      same(await reviews.read(AT, 'a'), kept('a'), 'after the other wrote its own')
    },
  },
]
