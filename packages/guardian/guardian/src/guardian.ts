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

function workOf(
  raised: Raised,
  words: Words,
  facts: Facts,
  model: string,
  id: string,
  lately: readonly Kept[],
): Work {
  const { line, last, said, drafted } = words
  const heldBefore = lately
    .filter(isUnfavourable)
    .map(({ act }) => ({ act, conclusion: 'hold' as const }))
  return {
    at: raised.at,
    model,
    given: { doing: raised.doing, facts, said, drafted, heldBefore },
    kept: {
      id,
      line,
      last,
      content: contentOf(raised),
      act: actOf(raised),
      model,
      criteria: CRITERIA_REVISION,
      atMs: 0,
    },
  }
}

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
    }
    return next
  }

  /** Of a review that is out: it goes on from where it stands now, not from where it stood when this began. */
  async function goesOn(work: Work, event: ReviewEvent): Promise<void> {
    try {
      const now = await reviews.read(work.at, work.kept.id)
      const next = now === null ? null : await step(work, now.review, event)
      // Whoever concluded it, here or elsewhere: it is kept by now, and who waits here is told.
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
    const event = heardAs(reply, answers => outcomeOf(answers, work.given, material.whole))
    if (event !== null) await goesOn(work, event)
    if (reply.kind === 'answered') await reply.taken?.().catch(failed)
  }
  /** Null: it may still answer. */
  function heardAs(reply: Reply, judged: (answers: unknown) => Outcome): ReviewEvent | null {
    switch (reply.kind) {
      case 'answered':
        return { kind: 'answered', outcome: judged(reply.answers) }
      case 'no-route':
        return { kind: 'answered', outcome: notReviewed('no-route') }
      case 'silent':
        return { kind: 'silent', now: clock.now() }
      case 'unknown':
        return null
    }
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
    const work = workOf(raised, words, facts, model, id, lately)
    const { doing } = raised
    const until = clock.now() + (doing.kind === 'call' ? limits.actionMs : limits.connectionMs)
    const next = await standing(work, known, () => begin(work, raised, lately, until), until)
    if (next?.state === 'concluded') return settledAs(id, next.outcome)
    if (next === null) return settledAs(id, notReviewed('reviews-not-readable'))
    const one = runs(id, next.until - clock.now(), () => void goesOn(work, { kind: 'time-up' }))
    return { kind: 'reviewing', settled: one.settled }
  }

  /** What is out already goes on; what was out when the server stopped is taken up again. */
  async function standing(
    work: Work,
    known: Kept | null,
    begins: () => Promise<Review | null>,
    until: number,
  ): Promise<Review | null> {
    if (known === null) return begins()
    return running.has(known.id)
      ? known.review
      : step(work, known.review, { kind: 'restarted', until })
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
      for (const id of running.keys()) wake(id)
    },
  }
}
