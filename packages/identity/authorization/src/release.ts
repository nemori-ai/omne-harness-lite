import type { DurableEvidence } from '@omne-harness/exchange-refs'
import type { GateRef, GrantLayer, GrantRef } from './grant.ts'
import type { InquiryPolicy, UndecidedPolicy } from './inquiry.ts'
import type { ReviewFact } from './review.ts'

export type GateVerdict =
  | Readonly<{
      kind: 'allowed'
      revision: string
      /** The session layer took part in the verdict: the release then lives with the session. */
      layer: GrantLayer
    }>
  | Readonly<{ kind: 'prohibited'; revision: string }>
  /** `by`: a person set it to be asked, where it is not the default of who made it. */
  | Readonly<{ kind: 'decision-required'; revision: string; by?: 'person' }>
  | Readonly<{ kind: 'unavailable' }>

export type SessionGrant = Readonly<{ basis: string; source: DurableEvidence; target?: string }>

export function sessionGrantOf(
  grants: readonly SessionGrant[],
  action: Readonly<{ target?: string; revision: string }>,
): SessionGrant | null {
  return (
    grants.find(
      grant =>
        grant.basis === action.revision &&
        (grant.target === undefined || grant.target === action.target),
    ) ?? null
  )
}

export type SessionFacts =
  | Readonly<{
      kind: 'read'
      revision: string
      policy: InquiryPolicy
      policySource: DurableEvidence
      /** The source of a once authorization that matches this action item by item. */
      once: DurableEvidence | null
      /** A session authorization of this gate, with the verdict revision it was given under. */
      sessionGrant: SessionGrant | null
    }>
  | Readonly<{ kind: 'unavailable' }>

export type ReleaseFacts = Readonly<{
  /** The call only carries another action; only a prohibition of the carrier itself counts. */
  carrier: boolean
  verdict: GateVerdict
  session: SessionFacts
  holders: Readonly<{ tenant: string; session: string }>
  gate: GateRef
  /** The ceiling the gate's owner gives it: at `ask`, a grant for the session and skipping the ask are asking a person. */
  ceiling?: 'ask' | 'deny' | undefined
  dispatcherGrant?: GrantRef | null
  /** Of this very action, once it was looked at; without it the answer may be that it has to be. */
  review?: ReviewFact
}>

export type ReleaseBasis = Readonly<{ verdict: string; session: string | null }>

export type ReleaseDecision =
  | Readonly<{ kind: 'release'; by: 'carrier'; basis: ReleaseBasis }>
  | Readonly<{
      kind: 'release'
      by: 'verdict' | 'once' | 'session' | 'carried' | 'skip-ask'
      basis: ReleaseBasis
      grant: GrantRef
    }>
  | Readonly<{
      kind: 'release'
      by: 'review'
      basis: ReleaseBasis
      grant: Extract<GrantRef, { via: 'review' }>
      said: string
    }>
  | Readonly<{ kind: 'review'; basis: ReleaseBasis }>
  | Readonly<{ kind: 'ask'; basis: ReleaseBasis; said?: string }>
  | Readonly<{
      kind: 'refuse'
      reason: 'prohibited' | 'inquiry-policy' | 'nobody-to-ask' | 'held-back'
      basis: ReleaseBasis
      said?: string
    }>
  | Readonly<{ kind: 'unavailable'; missing: 'verdict' | 'session' }>

/** Whether what lets one action through also lets through the like of another session it dispatched. */
const IS_LASTING: Readonly<Record<Extract<ReleaseDecision, { kind: 'release' }>['by'], boolean>> = {
  carrier: false,
  verdict: true,
  once: false,
  session: true,
  carried: true,
  'skip-ask': true,
  review: false,
}
export const isCarriedOn = (by: keyof typeof IS_LASTING): boolean => IS_LASTING[by]

export const carriedGrantOf = (decision: ReleaseDecision): GrantRef | null =>
  decision.kind === 'release' && 'grant' in decision && isCarriedOn(decision.by)
    ? decision.grant
    : null

type AskedSession = Extract<SessionFacts, { kind: 'read' }>

const undecided = (policy: UndecidedPolicy, basis: ReleaseBasis, said?: string) => {
  const told = said === undefined ? {} : { said }
  return policy.onAsk === 'deny'
    ? ({ kind: 'refuse', reason: policy.denial ?? 'inquiry-policy', basis, ...told } as const)
    : ({ kind: 'ask', basis, ...told } as const)
}

function reviewed(
  review: ReviewFact | undefined,
  policy: Extract<InquiryPolicy, { onAsk: 'review' }>,
  { policySource: source }: AskedSession,
  holder: string,
  basis: ReleaseBasis,
): ReleaseDecision {
  if (review === undefined) return { kind: 'review', basis }
  switch (review.kind) {
    case 'pass': {
      const grant = { via: 'review', holder, source, review: review.record } as const
      return { kind: 'release', by: 'review', basis, grant, said: review.said }
    }
    case 'hold':
      return { kind: 'refuse', reason: 'held-back', basis, said: review.said }
    case 'to-person':
    case 'not-reviewed':
      return undecided(policy.undecided, basis, review.said)
    case 'no-reviewer':
      return undecided(policy.undecided, basis)
  }
}

function withoutGrant(
  { ceiling, verdict, review }: ReleaseFacts,
  session: AskedSession,
  holder: string,
  basis: ReleaseBasis,
): ReleaseDecision {
  const { policy, policySource } = session
  switch (policy.onAsk) {
    case 'deny':
    case 'ask-human':
      return undecided({ ...policy, onAsk: policy.onAsk }, basis)
    case 'review':
      return ceiling !== undefined ||
        (verdict.kind === 'decision-required' && verdict.by === 'person')
        ? undecided(policy.undecided, basis)
        : reviewed(review, policy, session, holder, basis)
    case 'skip-ask': {
      if (ceiling === 'ask')
        return policy.denial === undefined
          ? { kind: 'ask', basis }
          : { kind: 'refuse', reason: policy.denial, basis }
      const grant = { via: 'skip-ask', holder, source: policySource } as const
      return { kind: 'release', by: 'skip-ask', basis, grant }
    }
  }
}

function askSession(facts: ReleaseFacts, session: AskedSession, revision: string): ReleaseDecision {
  const { gate, ceiling, dispatcherGrant = null } = facts
  const holder = facts.holders.session
  const basis = { verdict: revision, session: session.revision }
  if (session.once !== null) {
    const grant = { via: 'once', holder, source: session.once } as const
    return { kind: 'release', by: 'once', basis, grant }
  }
  if (ceiling === 'ask') return withoutGrant(facts, session, holder, basis)
  const granted = session.sessionGrant
  if (granted?.basis === revision) {
    const { target: _landing, ...whole } = gate
    const held = granted.target === undefined ? whole : { ...whole, target: granted.target }
    const grant = { via: 'session-grant', holder, gate: held, source: granted.source } as const
    return { kind: 'release', by: 'session', basis, grant }
  }
  if (dispatcherGrant !== null)
    return { kind: 'release', by: 'carried', basis, grant: dispatcherGrant }
  return withoutGrant(facts, session, holder, basis)
}

// The four steps in their fixed order (packages/identity/SPEC.md, 人工决定与询问处理).
export function decideRelease(facts: ReleaseFacts): ReleaseDecision {
  const { verdict, session, holders, gate } = facts
  if (verdict.kind === 'unavailable') return { kind: 'unavailable', missing: 'verdict' }
  const { revision } = verdict
  const basis = { verdict: revision, session: null }
  if (verdict.kind === 'prohibited') return { kind: 'refuse', reason: 'prohibited', basis }
  if (facts.carrier) return { kind: 'release', by: 'carrier', basis }
  if (verdict.kind === 'allowed') {
    const { layer } = verdict
    const holder = layer === 'tenant' ? holders.tenant : holders.session
    const grant = { via: 'verdict', layer, holder, gate, revision } as const
    return { kind: 'release', by: 'verdict', basis, grant }
  }
  if (session.kind === 'unavailable') return { kind: 'unavailable', missing: 'session' }
  return askSession(facts, session, revision)
}
