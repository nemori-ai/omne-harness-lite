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
  type Outcome,
  type Raised,
  type Review,
  type ReviewEvent,
  type Told,
} from '@omne-harness/guardian-contract'
import { contentOf, reviewName } from './names.ts'
import type { GuardianPorts, Kept, Reply, Words } from './ports.ts'
import { isUnfavourable, LATELY, notReviewed, settledBefore } from './settled-before.ts'
import { createWaiting } from './waiting.ts'

const toldAs = (id: string | null, outcome: Outcome): Told => ({
  id,
  outcome,
  said: toldOf(outcome),
})
const settledAs = (id: string | null, outcome: Outcome): Answer => ({
  kind: 'settled',
  told: toldAs(id, outcome),
})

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

type Work = Readonly<{ at: At; given: Case; model: string; kept: Omit<Kept, 'review'> }>

export type Guardian = ActionReviews &
  Readonly<{
    /** Takes nothing new, and tells whoever waits that nobody looked. What is under way is found again later. */
    close(): Promise<void>
  }>

export function createGuardian(ports: GuardianPorts): Guardian {
  const { reviews, clock, limits, decisions } = ports
  const { running, runs, wake } = createWaiting(clock)
  let isClosed = false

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
        : await begin(work, raised, lately, until)
    if (next?.state === 'concluded') return settledAs(id, next.outcome)
    if (next === null) return settledAs(id, notReviewed('reviews-not-readable'))
    const one = runs(id, next.until - clock.now(), () => void goesOn(work, { kind: 'time-up' }))
    return { kind: 'reviewing', settled: one.settled }
  }

  async function begin(work: Work, raised: Raised, lately: readonly Kept[], until: number) {
    const settled = await settledBefore(ports, raised, work.given.facts, lately)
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
