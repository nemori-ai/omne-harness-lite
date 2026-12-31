import type { ActionReviewer, ReviewAnswer, ReviewSubject } from '@omne-harness/authorization'
import {
  CRITERIA_REVISION,
  type Json,
  type Outcome,
  type Raised,
  type Told,
  toldOf,
} from '@omne-harness/guardian-contract'
import type { GuardianService } from '@omne-harness/guardian-cordis-contract/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'

const OWNER = '@omne-harness/guardian'
type Fact = Extract<ReviewAnswer, { kind: 'settled' }>['fact']

const GONE: Outcome = { kind: 'not-reviewed', why: 'reviewer-gone' }

/** The outcome in the words of the one who asked: it lets nothing through by itself. */
export function factOf({ id, outcome, said }: Told): Fact {
  if (outcome.kind === 'not-reviewed') return { kind: 'not-reviewed', why: outcome.why, said }
  if (id === null) return { kind: 'not-reviewed', why: 'reviews-not-readable', said }
  return {
    kind: outcome.kind === 'judged' ? outcome.conclusion : 'to-person',
    record: { owner: OWNER, record: id, revision: CRITERIA_REVISION, digest: id },
    said,
  }
}

function raisedAs(subject: ReviewSubject): Raised | null {
  const tenant = tenantCodec.encode(subject.tenant)
  if (!tenant.ok) return null
  const { session, raising, title, where, tool, command, target, running, declared } = subject
  const doing: Raised['doing'] =
    running !== undefined && target !== null
      ? { kind: 'connection', to: target, running }
      : { kind: 'call', tool, command, arguments: JSON.parse(subject.arguments) as Json }
  return {
    at: { tenant: tenant.value, session },
    raising,
    doing,
    where,
    title,
    ...(declared === undefined ? {} : { declared }),
  }
}

/** The one who looks, as identity asks for it. `guardian` is looked up at each asking: away, nobody looked. */
export const actionReviewer = (
  guardian: () => Pick<GuardianService, 'review'> | undefined,
): ActionReviewer => ({
  async review(subject) {
    const raised = raisedAs(subject)
    const at = guardian()
    if (raised === null || at === undefined) {
      const fact = factOf({ id: null, outcome: GONE, said: toldOf(GONE) })
      return { kind: 'settled', fact }
    }
    const answer = await at.review(raised)
    return answer.kind === 'reviewing' ? answer : { kind: 'settled', fact: factOf(answer.told) }
  },
})
