import {
  goalKey,
  outdatedProposals,
  sessionOfKey,
  type GoalRecord,
  type GoalRefusal,
  type Outcome,
  type Proposed,
} from '@omne-harness/goal-contract'
import { done, refused, UNAVAILABLE, type Answer } from './answers.ts'
import type { Decided, Described } from './decide.ts'
import type { GoalsDependencies } from './goals.ts'

type Settle = (
  tenant: string,
  key: ReturnType<typeof goalKey>,
  decide: (current: GoalRecord | null) => Promise<Decided | Answer<never> | null>,
) => Promise<Answer<GoalRecord | null>>

/** Describes a proposal on what stands, and keeps the call that puts its card up in that goal's record; a session without a goal has none to keep it in. */
export async function keepProposal(
  settle: Settle,
  input: Readonly<{
    tenant: string
    session: string
    asks: Readonly<{ card: string; reference: string }> | undefined
    describe(current: GoalRecord | null): Described
  }>,
): Promise<Outcome<Proposed, GoalRefusal>> {
  const { tenant, session, asks, describe } = input
  let proposed: Proposed | undefined
  const kept = await settle(tenant, goalKey(session), async current => {
    const described = describe(current)
    if ('refusal' in described) return refused(described.refusal)
    proposed = described.proposed
    if (current === null || asks === undefined) return null
    const others = current.proposals.filter(({ card }) => card !== asks.card)
    const proposals = [...others, { ...asks, base: proposed.base }]
    return { kind: 'next', record: { ...current, proposals } }
  })
  if (kept.kind !== 'done') return kept
  return proposed === undefined ? UNAVAILABLE : done(proposed)
}

/** Closes the cards of proposals that can no longer be confirmed, then forgets them. One that cannot be closed now stays owed. */
export function createCardClosing({ store, cards, hints }: GoalsDependencies) {
  return async (tenant: string, record: GoalRecord): Promise<GoalRecord> => {
    const outdated = outdatedProposals(record)
    if (outdated.length === 0) return record
    const session = sessionOfKey(record.session)
    const closed = new Set<string>()
    for (const { card, reference } of outdated) {
      const answer = await Promise.resolve()
        .then(() => cards.close(tenant, session, reference))
        .catch(() => 'unknown' as const)
      if (answer === 'closed') closed.add(card)
    }
    if (closed.size < outdated.length) hints.wake(tenant)
    if (closed.size === 0) return record
    const next = {
      ...record,
      proposals: record.proposals.filter(({ card }) => !closed.has(card)),
    }
    const { session: key, version: expected } = record
    const saved = await store.commit(tenant, { session: key, expected, next })
    return saved.kind === 'committed' && saved.value.kind === 'written'
      ? saved.value.record
      : record
  }
}
