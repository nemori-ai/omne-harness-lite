// 放行判断的最后一步，对全部输入逐格比（packages/identity/SPEC.md「人工决定与询问处理」的两张表）。
import { describe, expect, it } from 'vitest'
import {
  carriedGrantOf,
  decideRelease,
  grantLayerOf,
  grantRefText,
  parseGrantRef,
  type GateVerdict,
  type GrantRef,
  type InquiryPolicy,
  type ReleaseDecision,
  type ReleaseFacts,
  type ReviewFact,
  type SessionFacts,
} from '@omne-harness/authorization'

const at = (record: string) => ({ owner: 'o', record, revision: '1', digest: 'd' })
const MODE = at('mode')
const gate = { capability: 'c', key: 'k' }
const holders = { tenant: 't', session: 'w' }

const VERDICTS: readonly GateVerdict[] = [
  { kind: 'unavailable' },
  { kind: 'prohibited', revision: '7' },
  { kind: 'allowed', revision: '7', layer: 'tenant' },
  { kind: 'allowed', revision: '7', layer: 'session' },
  { kind: 'decision-required', revision: '7' },
  { kind: 'decision-required', revision: '7', by: 'person' },
]
const UNDECIDED = [{ onAsk: 'ask-human' }, { onAsk: 'deny', denial: 'nobody-to-ask' }] as const
const record = at('review')
const JUDGED = (['pass', 'hold', 'to-person'] as const).map(kind => ({ kind, record, said: kind }))
const REVIEWS: readonly (ReviewFact | undefined)[] = [
  undefined,
  ...JUDGED,
  { kind: 'not-reviewed', why: 'time-ran-out', said: 'nobody looked' },
  { kind: 'no-reviewer' },
]
const CARRIED: GrantRef = { via: 'skip-ask', holder: 'h', source: at('theirs') }

type Input = Omit<ReleaseFacts, 'session' | 'review'>
const INPUTS: readonly (readonly [Input, (policy: InquiryPolicy) => SessionFacts])[] = [
  false,
  true,
].flatMap(carrier =>
  VERDICTS.flatMap(verdict =>
    ([undefined, 'ask', 'deny'] as const).flatMap(ceiling =>
      [null, CARRIED].flatMap(dispatcherGrant =>
        [null, at('once')].flatMap(once =>
          [null, '7', '6'].map(basis => {
            const input = {
              carrier,
              verdict,
              holders,
              gate,
              dispatcherGrant,
              ...(ceiling === undefined ? {} : { ceiling }),
            }
            const session = (policy: InquiryPolicy): SessionFacts => ({
              kind: 'read',
              revision: '3',
              policy,
              policySource: MODE,
              once,
              sessionGrant: basis === null ? null : { basis, source: at('grant') },
            })
            return [input, session] as const
          }),
        ),
      ),
    ),
  ),
)
const review = (undecided: (typeof UNDECIDED)[number]): InquiryPolicy => ({
  onAsk: 'review',
  undecided,
})
const plain = (decision: ReleaseDecision): unknown =>
  decision.kind === 'ask' || decision.kind === 'refuse'
    ? { ...decision, said: undefined }
    : decision
const EVERY = INPUTS.flatMap(([input, session]) =>
  UNDECIDED.flatMap(undecided =>
    REVIEWS.map(fact => {
      const decide = (policy: InquiryPolicy, given?: ReviewFact) =>
        decideRelease({
          ...input,
          session: session(policy),
          ...(given === undefined ? {} : { review: given }),
        })
      return {
        input,
        undecided,
        fact,
        got: decide(review(undecided), fact),
        today: decide(undecided),
        skipped: decide({ ...undecided, onAsk: 'skip-ask' }),
      }
    }),
  ),
)

describe('the last step, where a person would have to decide and another may look first', () => {
  it('lets nothing through that skipping the ask would not let through as well (ID-61)', () => {
    expect(EVERY).toHaveLength(2 * 6 * 3 * 2 * 2 * 3 * 2 * 6)
    for (const { got, skipped } of EVERY)
      if (got.kind === 'release') expect(skipped.kind).toBe('release')
  })

  it('is what asking a person is where nobody looks, or nobody came to look (ID-62)', () => {
    for (const { got, today, fact } of EVERY)
      if (fact?.kind === 'no-reviewer') expect(got).toEqual(today)
      else if (fact?.kind === 'not-reviewed') expect(plain(got)).toEqual(plain(today))
  })

  it('answers as the table says in every cell it comes to', () => {
    for (const { input, undecided, fact, got, today } of EVERY) {
      const isOpen = today.kind === (undecided.onAsk === 'deny' ? 'refuse' : 'ask')
      const isLast = isOpen && input.verdict.kind === 'decision-required'
      const isBounded = input.ceiling !== undefined || 'by' in input.verdict
      if (!isLast || isBounded) {
        expect(got).toEqual(today)
        continue
      }
      const basis = { verdict: '7', session: '3' }
      if (fact === undefined) expect(got).toEqual({ kind: 'review', basis })
      else if (fact.kind === 'pass')
        expect(got).toEqual({
          kind: 'release',
          by: 'review',
          basis,
          grant: { via: 'review', holder: 'w', source: MODE, review: record },
          said: 'pass',
        })
      else if (fact.kind === 'hold')
        expect(got).toEqual({ kind: 'refuse', reason: 'held-back', basis, said: 'hold' })
      else if (fact.kind === 'no-reviewer') expect(got).toEqual(today)
      else expect(got).toEqual({ ...today, said: fact.said })
    }
  })

  it('never asks again once it was told, and never asks where nobody attends (I-13)', () => {
    for (const { got, fact, undecided } of EVERY) {
      if (fact !== undefined) expect(got.kind).not.toBe('review')
      if (undecided.onAsk === 'deny') expect(got.kind).not.toBe('ask')
    }
  })

  it('gives a grant that is read back as it was written, belongs to the session and goes to nobody else', () => {
    const released = EVERY.flatMap(({ got }) =>
      got.kind === 'release' && got.by === 'review' ? [got] : [],
    )
    expect(released.length).toBeGreaterThan(0)
    for (const got of released) {
      expect(parseGrantRef(grantRefText(got.grant))).toEqual(got.grant)
      expect(grantLayerOf(got.grant)).toBe('session')
      expect(carriedGrantOf(got)).toBeNull()
    }
  })
})
