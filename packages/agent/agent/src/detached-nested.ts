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
import type { AgentDependencies } from './construction.ts'
import { canonical } from './canonical.ts'
import { sourceHalt } from './engine/admission-steps.ts'
import { NOBODY_VETO } from './engine/card-steps.ts'
import { GONE, REWRITTEN, originalOf, parentBatchOf } from './engine/nested-steps.ts'
import {
  chainOf,
  concludeMember,
  effectOf,
  ended,
  rewrittenArguments,
  vetoReason,
  type PassPorts,
} from './engine/passes.ts'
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
  async function pinned(
    at: Access<P> & Readonly<{ execution: AgentExecutionId }>,
    parent: ActionId,
  ): Promise<Pinned | NestedActionVerdict> {
    const key = canonical([at.tenant, at.execution, parent])
    const known = kept.get(key)
    if (known !== undefined) return known
    const read = await sources.loops.loadLoop(at)
    if ('failure' in read) return later(`the record could not be read: ${read.failure.kind}`)
    const folded = foldLoopRecord(read.ok.entries)
    if (!('ok' in folded)) return later('the record could not be read')
    const found = pinnedOf(folded.ok, parent)
    if ('kind' in found) return found
    kept.set(key, found)
    if (kept.size > PINNED_KEPT) kept.delete(kept.keys().next().value as string)
    return found
  }
  return {
    holds: async ({ principal, tenant, execution, parent }) =>
      !('kind' in (await pinned({ principal, tenant, execution }, parent))),
    async admit({ principal, tenant, execution, parent, ordinal, target, signal }) {
      const at = { principal, tenant, execution }
      const id = nestedActionOf(parent, ordinal)
      if ('failure' in id) return denied('the position cannot be named')
      const action = id.ok
      const fixed = await pinned(at, parent)
      if ('kind' in fixed) return fixed
      const original = originalOf(action, target)
      if (original === null) return denied('the arguments are not JSON')
      if (sources.toolRequests === undefined) return denied('no tool request source')
      const effectiveArguments = target.arguments
      const described = await sources.toolRequests.describe({
        ...at,
        action,
        original,
        effectiveArguments,
        consumer: loopConsumer(execution, action),
      })
      if ('failure' in described) {
        const halt = sourceHalt(described.failure)
        return halt?.kind === 'undecidable'
          ? denied(halt.reason)
          : later(`the tool could not be described: ${described.failure.kind}`)
      }
      if (described.ok.kind === 'answered') return denied(described.ok.text)
      const { definition } = described.ok
      if (canonical(definition.adoption) !== canonical(target.definition))
        return denied('the tool is not the one named')
      const place = {
        id: `${action}/before_action`,
        action,
        position: 'before_action' as const,
        dimension: null,
        purpose: null,
      }
      const subject = {
        action,
        original,
        effectiveArguments,
        definition,
        batch: fixed.batch,
      } as unknown as Subject
      const chain = chainOf(place, fixed.pass)
      const conclusions: Conclusion[] = []
      for (
        let member = 0;
        member < chain.members.length && !ended(chain, conclusions);
        member += 1
      ) {
        const conclude = (given: ExtensionInvocationResult | null) =>
          concludeMember(sources, at, chain, member, action, subject, conclusions, true, signal, {
            rounds: [],
            given,
          })
        let concluded = await conclude(null)
        if ('ok' in concluded && concluded.ok.kind === 'ask')
          concluded = await conclude(NOBODY_VETO)
        if ('failure' in concluded || concluded.ok.kind !== 'final')
          return later('a member of the chain could not conclude now')
        conclusions.push(concluded.ok.conclusion)
      }
      const effect = effectOf(subject, conclusions)
      if (effect.route === 'vetoed') return denied(vetoReason(effect))
      const rewritten = rewrittenArguments(effect)
      if (rewritten !== null && rewritten !== effectiveArguments) return denied(REWRITTEN)
      const passage = admissionPassageOf(action)
      if ('failure' in passage) return denied('the position cannot be named')
      const admitted = await sources.admission.admit({
        ...at,
        action,
        original,
        effectiveArguments,
        definition: target.definition,
        nested: { parent, ordinal },
        advance: null,
        passage: passage.ok,
        permissions: [],
        decision: null,
      })
      if ('failure' in admitted) {
        const halt = sourceHalt(admitted.failure)
        return halt?.kind === 'undecidable'
          ? denied(halt.reason)
          : later(`the admission could not answer: ${admitted.failure.kind}`)
      }
      const decision = admitted.ok
      switch (decision.kind) {
        case 'allow':
          return decision.releaseTarget === undefined
            ? { kind: 'allowed' }
            : { kind: 'allowed', releaseTarget: decision.releaseTarget }
        case 'deny':
          return denied(decision.reason)
        case 'need-decision':
          return denied(NOBODY_APPROVES)
        case 'unavailable':
          return later(decision.diagnostic)
        case 'undecidable':
          return denied(decision.diagnostic)
      }
    },
  }
}
