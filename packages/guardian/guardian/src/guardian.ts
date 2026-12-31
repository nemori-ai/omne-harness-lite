import { createHash } from 'node:crypto'
import { canonicalJson } from '@omne-harness/canonical-json'
import {
  atLeast,
  BASES,
  concludes,
  CRITERIA_REVISION,
  floorOf,
  materialOf,
  QUESTIONS,
  reviewStep,
  RISKS,
  toldOf,
  type ActionReviews,
  type Answer,
  type At,
  type Case,
  type Facts,
  type NotReviewed,
  type Outcome,
  type Raised,
  type Review,
  type ReviewEvent,
  type Told,
} from '@omne-harness/guardian-contract'
import type { GuardianPorts, Kept, Reply, Words } from './ports.ts'

const digest = (value: unknown) => createHash('sha256').update(canonicalJson(value)).digest('hex')
/** Kept long enough to see a row of them, and no more. */
const LATELY = 32

const notReviewed = (why: NotReviewed): Outcome => ({ kind: 'not-reviewed', why })
const toldAs = (id: string | null, outcome: Outcome): Told => ({
  id,
  outcome,
  said: toldOf(outcome),
})
const settledAs = (id: string | null, outcome: Outcome): Answer => ({
  kind: 'settled',
  told: toldAs(id, outcome),
})

/** Fewer of these and what was let through for one thing would count for another. The time is not one: it always moves. */
export const reviewName = (raised: Raised, { line, last }: Words, facts: Facts): string => {
  const { now: _moves, ...still } = facts
  return digest([raised.at.tenant, line, raised.raising, contentOf(raised), still, last])
}
/** The same thing done again is the same, by whichever command it is raised. */
export const contentOf = ({ doing, where }: Raised): string =>
  digest(doing.kind === 'connection' ? ['connection', doing.to] : [doing, where])

const isUnfavourable = ({ review }: Kept): boolean =>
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

const actOf = ({ doing }: Raised): string =>
  (doing.kind === 'connection'
    ? `连 ${doing.to}`
    : [doing.tool, doing.command, JSON.stringify(doing.arguments)].filter(Boolean).join(' ')
  ).slice(0, 200)

function outcomeOf(answers: unknown, given: Case, whole: boolean): Outcome {
  const chosen = (name: string): unknown => {
    const one = (answers as Readonly<Record<string, unknown>> | null)?.[name]
    return typeof one === 'object' && one !== null ? Reflect.get(one, 'choice') : undefined
  }
  const risk = RISKS.find(each => each === chosen('risk'))
  const basis = BASES.find(each => each === chosen('basis'))
  if (risk === undefined || basis === undefined) return notReviewed('answer-not-readable')
  const held = atLeast(risk, floorOf(given, whole))
  return { kind: 'judged', risk: held, basis, conclusion: concludes(held, basis) }
}

type Running = { readonly settled: Promise<void>; wake(): void; stop(): void }
type Work = Readonly<{ at: At; given: Case; model: string; kept: Omit<Kept, 'review'> }>

export type Guardian = ActionReviews &
  Readonly<{
    /** Takes nothing new, and tells whoever waits that nobody looked. What is under way is found again later. */
    close(): Promise<void>
  }>

export function createGuardian(ports: GuardianPorts): Guardian {
  const { reviews, clock, limits, decisions } = ports
  const running = new Map<string, Running>()
  let isClosed = false

  async function settledBefore(
    raised: Raised,
    words: Words,
    facts: Facts,
    lately: readonly Kept[],
  ) {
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

  /** One step of a review and what comes of it; whoever was faster is read instead. */
  async function step(
    work: Work,
    known: Review | null,
    event: ReviewEvent,
  ): Promise<Review | null> {
    const { next, effects } = reviewStep(known, event, limits.attempts)
    for (const effect of effects) {
      if (effect.kind === 'keep' && next !== null) {
        const kept = { ...work.kept, atMs: clock.now(), review: next }
        if (!(await reviews.keep(work.at, known, kept)))
          return (await reviews.read(work.at, work.kept.id))?.review ?? null
      } else if (effect.kind === 'offer' && next?.state === 'reviewing')
        void offer(work, next, effect.attempt)
      else if (effect.kind === 'wake') wake(work.kept.id)
    }
    return next
  }

  /** Of a review that is out: it goes on from where it stands now, not from where it stood when this began. */
  async function goesOn(work: Work, event: ReviewEvent): Promise<void> {
    try {
      const now = await reviews.read(work.at, work.kept.id)
      const next = now === null ? null : await step(work, now.review, event)
      // Somebody else may have concluded it: whoever waits here is told all the same.
      if (next?.state === 'concluded') wake(work.kept.id)
    } catch (error) {
      failed(error)
    }
  }

  function wake(id: string): void {
    const one = running.get(id)
    running.delete(id)
    one?.stop()
    one?.wake()
  }

  function runs(id: string, forMs: number, late: () => void): Running {
    const known = running.get(id)
    if (known !== undefined) return known
    const { promise, resolve } = Promise.withResolvers<void>()
    const made = { settled: promise, wake: resolve, stop: clock.after(Math.max(forMs, 0), late) }
    running.set(id, made)
    return made
  }

  async function offer(work: Work, at: Extract<Review, { state: 'reviewing' }>, attempt: number) {
    const material = materialOf(work.given, limits)
    const { id } = work.kept
    const asked = {
      at: work.at,
      review: id,
      attempt,
      model: work.model,
      state: material.state,
      questions: QUESTIONS,
    }
    const signal = new AbortController()
    runs(id, at.until - clock.now(), () => {
      signal.abort()
      void goesOn(work, { kind: 'time-up' })
    })
    const reply: Reply = await decisions
      .ask(asked, signal.signal)
      .catch((): Reply => ({ kind: 'unknown' }))
    const outcome =
      reply.kind === 'answered'
        ? outcomeOf(reply.answers, work.given, material.whole)
        : reply.kind === 'no-route'
          ? notReviewed('no-route')
          : null
    const event: ReviewEvent | null =
      outcome !== null
        ? { kind: 'answered', outcome }
        : reply.kind === 'silent'
          ? { kind: 'silent', now: clock.now() }
          : null
    if (event !== null) await goesOn(work, event)
    if (reply.kind === 'answered') await reply.taken?.().catch(failed)
  }
  const failed = (error: unknown) =>
    ports.warn(`a review could not go on: ${error instanceof Error ? error.message : 'it threw'}`)

  async function looked(raised: Raised): Promise<Answer> {
    const { at } = raised
    const words = await ports.words.read(at)
    if (words === 'unavailable') return settledAs(null, notReviewed('words-not-readable'))
    const [facts, model] = await Promise.all([ports.facts.of(raised, words), ports.model(at)])
    if (model === 'unavailable') return settledAs(null, notReviewed('no-route'))
    const id = reviewName(raised, words, facts)
    const known = await reviews.read(at, id)
    if (known?.review.state === 'concluded') return settledAs(id, known.review.outcome)
    const lately = await reviews.lately(at, words.line, words.last, LATELY)
    const heldBefore = lately
      .filter(isUnfavourable)
      .map(({ act }) => ({ act, conclusion: 'hold' as const }))
    const { said, drafted } = words
    const work: Work = {
      at,
      model,
      given: { doing: raised.doing, facts, said, drafted, heldBefore },
      kept: {
        id,
        line: words.line,
        last: words.last,
        content: contentOf(raised),
        act: actOf(raised),
        model,
        criteria: CRITERIA_REVISION,
        atMs: 0,
      },
    }
    const { doing } = raised
    const until = clock.now() + (doing.kind === 'call' ? limits.actionMs : limits.connectionMs)
    const next =
      known !== null
        ? running.has(id)
          ? known.review
          : await step(work, known.review, { kind: 'restarted', until })
        : await begin(work, raised, words, facts, lately, until)
    if (next?.state === 'concluded') return settledAs(id, next.outcome)
    if (next === null) return settledAs(id, notReviewed('reviews-not-readable'))
    const one = runs(id, next.until - clock.now(), () => void goesOn(work, { kind: 'time-up' }))
    return { kind: 'reviewing', settled: one.settled }
  }

  async function begin(
    work: Work,
    raised: Raised,
    words: Words,
    facts: Facts,
    lately: readonly Kept[],
    until: number,
  ) {
    const settled = await settledBefore(raised, words, facts, lately)
    return step(work, null, {
      kind: 'raised',
      until,
      ...(settled === undefined ? {} : { settled }),
    })
  }

  return {
    async review(raised) {
      if (isClosed) return settledAs(null, notReviewed('reviewer-gone'))
      try {
        return await looked(raised)
      } catch (error) {
        failed(error)
        return settledAs(null, notReviewed('reviews-not-readable'))
      }
    },
    async close() {
      isClosed = true
      for (const id of [...running.keys()]) wake(id)
    },
  }
}
