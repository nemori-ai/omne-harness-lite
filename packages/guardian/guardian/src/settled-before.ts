import type { Facts, NotReviewed, Outcome, Raised } from '@omne-harness/guardian-contract'
import { contentOf } from './names.ts'
import type { GuardianPorts, Kept } from './ports.ts'

/** Kept long enough to see a row of them, and no more. */
export const LATELY = 32

export const notReviewed = (why: NotReviewed): Outcome => ({ kind: 'not-reviewed', why })

export const isUnfavourable = ({ review }: Kept): boolean =>
  review.state === 'concluded' &&
  (review.outcome.kind === 'judged'
    ? review.outcome.conclusion !== 'pass'
    : review.outcome.kind === 'unasked')
const isHeld = ({ review }: Kept): boolean =>
  review.state === 'concluded' &&
  review.outcome.kind === 'judged' &&
  review.outcome.conclusion === 'hold'
const hasFailed = ({ review }: Kept): boolean =>
  review.state === 'concluded' && review.outcome.kind === 'not-reviewed'
const isPause = (kept: Kept): boolean =>
  hasFailed(kept) &&
  kept.review.state === 'concluded' &&
  kept.review.outcome.kind === 'not-reviewed' &&
  kept.review.outcome.why === 'paused'
const goesToPerson = ({ review }: Kept): boolean =>
  review.state === 'concluded' &&
  (review.outcome.kind === 'unasked' ||
    (review.outcome.kind === 'judged' && review.outcome.conclusion === 'to-person'))

/** What is settled without asking: undefined, it is to be asked. */
export async function settledBefore(
  { reviews, clock, limits }: Pick<GuardianPorts, 'reviews' | 'clock' | 'limits'>,
  raised: Raised,
  facts: Facts,
  lately: readonly Kept[],
): Promise<Outcome | undefined> {
  const { doing } = raised
  if (
    doing.kind === 'call' &&
    facts.where === 'host' &&
    facts.scripts.some(({ text }) => text === null)
  )
    return { kind: 'unasked', why: 'script-not-read' } as const
  const content = contentOf(raised)
  if (lately.some(each => each.content === content && isUnfavourable(each)))
    return { kind: 'unasked', why: 'raised-again' } as const
  const row = lately.filter(each => !goesToPerson(each))
  const past = row.findIndex(each => !isHeld(each))
  if ((past < 0 ? row.length : past) >= limits.heldInARow)
    return { kind: 'unasked', why: 'held-often' } as const
  // What was not even tried in the pause says nothing of whether reviews come about again.
  const tried = (await reviews.latest(raised.at, LATELY)).filter(each => !isPause(each))
  const lost = tried.slice(0, limits.failedInARow)
  const isPaused =
    lost.length === limits.failedInARow &&
    lost.every(hasFailed) &&
    clock.now() - lost[0]!.atMs < limits.pauseMs
  return isPaused ? notReviewed('paused') : undefined
}
