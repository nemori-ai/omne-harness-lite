import {
  admissionPassageOf,
  foldLoopRecord,
  nestedActionOf,
  type Access,
  type ActionId,
  type AgentExecutionId,
  type AgentLoopJournal,
  type Conclusion,
  type ExtensionInvocationResult,
  type LoopRecordView,
  type NestedActionAdmission,
  type NestedActionVerdict,
  type Subject,
} from '@omne-harness/agent-contract'
import type { ContentBlock } from '@omne-harness/content-block'
import { failureWords } from '@omne-harness/operation-result'
import type { AgentDependencies } from './construction.ts'
import { canonical } from './canonical.ts'
import { sourceHalt, type AdmissionAsk } from './engine/admission-steps.ts'
import { NOBODY_VETO } from './engine/card-steps.ts'
import {
  judgeNested,
  type NestedJudge,
  type NestedJudgment,
  type NestedSubject,
} from './engine/nested-judgment.ts'
import { GONE, parentBatchOf } from './engine/nested-steps.ts'
import { chainOf, concludeMember, effectOf, ended, type PassPorts } from './engine/passes.ts'
import { loopConsumer } from './engine/requests.ts'

type Dependencies<P> = AgentDependencies<P, ContentBlock>

export type DetachedNestedSources<P> = PassPorts<P> &
  Pick<Dependencies<P>, 'admission'> &
  Readonly<{
    toolRequests?: Pick<NonNullable<Dependencies<P>['toolRequests']>, 'describe'> | undefined
    loops: Pick<AgentLoopJournal<P>, 'loadLoop'>
  }>

const NOBODY_APPROVES = 'the program runs in the background: nobody can approve this call'
const denied = (reason: string): NestedActionVerdict => ({ kind: 'denied', reason })
const later = (diagnostic: string): NestedActionVerdict => ({ kind: 'unanswerable', diagnostic })
const refused = (reason: string): NestedJudgment<never> => ({
  kind: 'refused',
  by: 'admission',
  reason,
  category: null,
})

type Pass = LoopRecordView['passes'][number]
/** What the batch of the parent action fixed when it was judged. It never changes once the parent is out. */
type Pinned = Readonly<{ pass: Pass; batch: readonly ActionId[] }>
const PINNED_KEPT = 64

/** The parent as the record of its execution has it: out, with the placeholder of a call in the background. */
function pinnedOf(view: LoopRecordView, parent: ActionId): Pinned | NestedActionVerdict {
  const act = view.acts.find(item => item.action === parent)
  if (act === undefined || !act.sent) return denied('no action of this execution made this call')
  if (act.slot === null) return later('the call is not in the background yet')
  if (act.slot.kind !== 'background') return denied(GONE)
  const { pass, batch } = parentBatchOf(view, act.call, parent)
  return pass === undefined ? denied('the batch of this call fixed no chain') : { pass, batch }
}

type At<P> = Access<P> & Readonly<{ execution: AgentExecutionId }>
type Nested = Readonly<{ parent: ActionId; ordinal: number }>

/** The chain of the parent batch for one action with nobody to ask: a member that asks is answered no. */
async function chainEffect<P>(
  sources: DetachedNestedSources<P>,
  at: At<P>,
  pass: Pass,
  subject: NestedSubject,
  signal: AbortSignal,
): ReturnType<NestedJudge<never>['before']> {
  const { action } = subject
  const place = {
    id: `${action}/before_action`,
    action,
    position: 'before_action' as const,
    dimension: null,
    purpose: null,
  }
  const judged: Subject = subject
  const chain = chainOf(place, pass)
  const conclusions: Conclusion[] = []
  for (let member = 0; member < chain.members.length && !ended(chain, conclusions); member += 1) {
    const conclude = (given: ExtensionInvocationResult | null) =>
      concludeMember(sources, at, chain, member, action, judged, conclusions, true, signal, {
        rounds: [],
        given,
      })
    let concluded = await conclude(null)
    if ('ok' in concluded && concluded.ok.kind === 'ask') concluded = await conclude(NOBODY_VETO)
    if ('failure' in concluded || concluded.ok.kind !== 'final')
      return { kind: 'later', diagnostic: 'a member of the chain could not conclude now' }
    conclusions.push(concluded.ok.conclusion)
  }
  return { effect: effectOf(judged, conclusions) }
}

async function officialAnswer<P>(
  sources: DetachedNestedSources<P>,
  at: At<P>,
  ask: AdmissionAsk,
  nested: Nested,
): ReturnType<NestedJudge<never>['admit']> {
  const passage = admissionPassageOf(ask.action)
  if ('failure' in passage) return refused('the position cannot be named')
  const admitted = await sources.admission.admit({
    ...at,
    ...ask,
    nested,
    advance: null,
    passage: passage.ok,
    permissions: [],
    decision: null,
  })
  if ('failure' in admitted) {
    const halt = sourceHalt(admitted.failure)
    return halt?.kind === 'undecidable'
      ? { decision: { kind: 'undecidable', diagnostic: halt.reason } }
      : {
          kind: 'later',
          diagnostic: `the admission could not answer: ${failureWords(admitted.failure)}`,
        }
  }
  return admitted.ok.kind === 'need-decision' ? refused(NOBODY_APPROVES) : { decision: admitted.ok }
}

function answerOf(judged: NestedJudgment<never>): NestedActionVerdict {
  switch (judged.kind) {
    case 'own':
      return judged.step
    case 'later':
      return later(judged.diagnostic)
    case 'refused':
      return denied(judged.reason)
    case 'decided': {
      const { decision } = judged
      if (decision.kind === 'deny') return denied(decision.reason)
      return decision.releaseTarget === undefined
        ? { kind: 'allowed' }
        : { kind: 'allowed', releaseTarget: decision.releaseTarget }
    }
  }
}

export type DetachedNestedAdmission<P> = NestedActionAdmission<P> &
  Readonly<{
    /** Whether the parent is out with the placeholder of a call in the background, so that this judge answers for it. */
    holds(
      at: Access<P> & Readonly<{ execution: AgentExecutionId; parent: ActionId }>,
    ): Promise<boolean>
  }>

/** AG-71: one evaluation for a call in the background: it waits for no person, opens no card and writes no record. */
export function createDetachedNestedAdmission<P>(
  sources: DetachedNestedSources<P>,
): DetachedNestedAdmission<P> {
  const kept = new Map<string, Pinned>()
  async function pinned(at: At<P>, parent: ActionId): Promise<Pinned | NestedActionVerdict> {
    const key = canonical([at.tenant, at.execution, parent])
    const known = kept.get(key)
    if (known !== undefined) return known
    const read = await sources.loops.loadLoop(at)
    if ('failure' in read)
      return later(`the record could not be read: ${failureWords(read.failure)}`)
    const folded = foldLoopRecord(read.ok.entries)
    if (!('ok' in folded)) return later('the record could not be read')
    const found = pinnedOf(folded.ok, parent)
    if ('kind' in found) return found
    kept.set(key, found)
    if (kept.size > PINNED_KEPT) kept.delete(kept.keys().next().value as string)
    return found
  }
  const judgeOf = (
    at: At<P>,
    action: ActionId,
    pass: Pass,
    nested: Nested,
    signal: AbortSignal,
  ): NestedJudge<never> => {
    const requests = sources.toolRequests
    const consumer = loopConsumer(at.execution, action)
    return {
      describe:
        requests === undefined
          ? undefined
          : asked => requests.describe({ ...at, ...asked, consumer }),
      undescribed: async failure => ({
        kind: 'later',
        diagnostic: `the tool could not be described: ${failureWords(failure)}`,
      }),
      before: subject => chainEffect(sources, at, pass, subject, signal),
      admit: ask => officialAnswer(sources, at, ask, nested),
    }
  }
  return {
    holds: async ({ principal, tenant, execution, parent }) =>
      !('kind' in (await pinned({ principal, tenant, execution }, parent))),
    async admit({ principal, tenant, execution, parent, ordinal, target, signal }) {
      const at = { principal, tenant, execution }
      const id = nestedActionOf(parent, ordinal)
      if ('failure' in id) return denied('the position cannot be named')
      const fixed = await pinned(at, parent)
      if ('kind' in fixed) return fixed
      const judge = judgeOf(at, id.ok, fixed.pass, { parent, ordinal }, signal)
      return answerOf(await judgeNested(judge, id.ok, target, fixed.batch))
    },
  }
}
