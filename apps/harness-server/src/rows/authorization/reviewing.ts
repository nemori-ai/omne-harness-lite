import type {
  ActionReviewer,
  ReviewAnswer,
  ReviewFact,
  ReviewSubject,
} from '@omne-harness/authorization'
import type { TimeSource } from '@omne-harness/time-source'
import { z } from 'zod'
import type { ToolCallReviewed } from '../../entry/tool-action-resolution.ts'

type Settled = Extract<ReviewAnswer, { kind: 'settled' }>['fact']

const text = z.string().min(1)
const record = z.strictObject({ owner: text, record: text, revision: text, digest: text })
const fact = z.union([
  z.strictObject({ kind: z.enum(['pass', 'hold', 'to-person']), record, said: text }),
  z.strictObject({ kind: z.literal('not-reviewed'), why: text, said: text }),
])

/** Nobody looked. It is told as that, never as a risk that was found. */
const notReviewed = (why: string, how: string): Settled => ({
  kind: 'not-reviewed',
  why,
  said: `没审成：${how}。这不是说它危险。`,
})
export const NOT_IN_TIME = notReviewed('time-ran-out', '审查没在时限内答话')
const GONE = notReviewed('reviewer-gone', '审查这一项此刻不在')
const THREW = notReviewed('reviewer-gone', '审查中途出了错')
/** What the call does could not be told to whoever looks. */
export const UNTOLD = notReviewed('call-not-readable', '这次调用要做什么，此刻读不出来')
const UNREADABLE = notReviewed('answer-not-readable', '审查的答复读不出来')

/** How long an answer may take that says no more than whether the review is done. */
const ANSWERS_WITHIN_MS = 10_000

export type Reviewed = Readonly<{ kind: 'reviewing'; settled: Promise<void> }> | ReviewFact

/** Whatever is wrong with the reviewer lets nothing through: it comes out as nobody having looked. */
export async function reviewedBy(
  reviewer: ActionReviewer | null | undefined,
  subject: ReviewSubject,
  time: Pick<TimeSource, 'after'>,
): Promise<Reviewed> {
  if (reviewer === null || reviewer === undefined) return GONE
  const asked = (async () => reviewer.review(subject))().catch(() => null)
  const { promise: late, resolve } = Promise.withResolvers<'late'>()
  const cancel = time.after(ANSWERS_WITHIN_MS, () => resolve('late'))
  const answer: unknown = await Promise.race([asked, late])
  cancel()
  if (answer === 'late') return NOT_IN_TIME
  if (typeof answer !== 'object' || answer === null) return THREW
  const {
    kind,
    settled,
    fact: came,
  } = answer as Partial<Record<'kind' | 'settled' | 'fact', unknown>>
  if (kind === 'reviewing' && settled instanceof Promise)
    return {
      kind: 'reviewing',
      settled: settled.then(
        () => undefined,
        () => undefined,
      ),
    }
  const read = fact.safeParse(came)
  return kind === 'settled' && read.success ? read.data : UNREADABLE
}

const STILL: Reviewed = { kind: 'reviewing', settled: new Promise(() => {}) }

/** A server that stops takes its rows away one by one: nothing is decided any more, and what came of a review is found again after the start. */
export async function whileServing(
  isStopping: () => boolean,
  ask: () => Promise<Reviewed>,
): Promise<Reviewed> {
  if (isStopping()) return STILL
  const answer = await ask()
  return isStopping() ? STILL : answer
}

/** What the admission has to have an action looked at. */
export type Reviewing = ToolCallReviewed &
  Readonly<{ ask(subject: ReviewSubject): Promise<Reviewed> }>
