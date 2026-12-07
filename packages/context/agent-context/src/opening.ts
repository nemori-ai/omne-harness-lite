import {
  OPENING_INSTRUCTIONS_JOINT,
  type Failure,
  type Opening,
  type RequestPreparation,
} from '@omne-harness/agent-contract'
import { fail, succeed } from '@omne-harness/operation-result'
import {
  decodeCandidateRef,
  decodePositionRef,
  openingWithout,
  type Access,
  type AssemblyCall,
  type AssemblyOperations,
  type ContextTarget,
  type DurableEvidence,
  type HistoryEvidence,
  type OpeningView,
} from '@omne-harness/request-context-contract'
import type { ContextHolderParts } from '@omne-harness/request-context-cordis-contract'
import { placeOf, type ContextMaterials } from './materials.ts'
import { digest, tenantText } from './records.ts'
import type { StagedGroups } from './staging.ts'
import { failureOfAssembly, failureOfRead, unavailable, type Answer } from './translate.ts'

type Input<P> = Parameters<RequestPreparation<P>['prepareOpening']>[0]

/** An opening names no model of the session and declares no tool: those groups are not read. */
export const OPENING_ENDS: Pick<StagedGroups<unknown>, 'model' | 'tools'> = Object.freeze({
  model: { kind: 'unavailable', diagnostic: 'an opening goes to the live model it names' },
  tools: { kind: 'unavailable', diagnostic: 'an opening declares no tool' },
})

export type OpeningPreparationParts<P> = Readonly<{
  closed(): boolean
  parts: ContextHolderParts<P>
  materials: ContextMaterials
  groups(input: Input<P>, history: HistoryEvidence): Promise<Answer<StagedGroups<P>>>
  staged<T>(
    tenant: string,
    access: Access<P>,
    target: ContextTarget,
    call: AssemblyCall<P>,
    groups: StagedGroups<P>,
    run: (operations: AssemblyOperations<P>) => Promise<Answer<T>>,
  ): Promise<Answer<T>>
}>

/** A refusal of access stays a failure; anything else that keeps an opening from being read makes it unavailable. */
function unread(failure: Failure) {
  if (failure.kind === 'denied') return fail(failure)
  const reason =
    failure.kind === 'unavailable'
      ? `${failure.owner}: ${failure.diagnostic}`
      : failure.kind === 'invalid'
        ? `${failure.field}: ${failure.reason}`
        : failure.kind
  return succeed<Opening>({ kind: 'unavailable', reason })
}

function ready(view: OpeningView, record: DurableEvidence): Opening {
  const { history, measurement, compaction, instructions, placeholders } = view.coverage
  return {
    kind: 'ready',
    instructions: view.instructions,
    history: view.history.map(({ role, text }) => ({ role, text })),
    coverage: {
      history: {
        epoch: history.epoch,
        read: history.read,
        delivered: history.delivered,
        tokens: history.tokens,
      },
      measurement,
      compaction,
      instructions,
      placeholders,
      record,
    },
  }
}

export function createOpeningPreparation<P>(
  given: OpeningPreparationParts<P>,
): RequestPreparation<P>['prepareOpening'] {
  const denied = { kind: 'denied', action: 'prepare-opening' } as const
  return async input => {
    if (given.closed()) return fail(unavailable('agent-context-closed'))
    const access: Access<P> = { principal: input.principal, tenant: input.tenant }
    const tenant = tenantText(input.tenant)
    if (tenant === null) return fail(denied)
    const resolved = await given.parts.resolveHistory({ access, evidence: input.history })
    if (resolved.kind !== 'value')
      return unread(failureOfRead(resolved, 'history-holder', 'prepare-opening'))
    const target = resolved.value.target
    if (tenantText(target.tenant) !== tenant) return fail(denied)
    const candidate = decodeCandidateRef(input.action)
    const position = decodePositionRef(`position_${digest(input.position)}`)
    if ('failure' in candidate)
      return fail({ kind: 'invalid', field: 'action', reason: candidate.failure.reason })
    if ('failure' in position)
      return fail({ kind: 'invalid', field: 'position', reason: position.failure.reason })
    const groups = await given.groups(input, resolved.value)
    if ('failure' in groups) return unread(groups.failure)
    const call = {
      access,
      candidate: candidate.ok,
      position: position.ok,
      purpose: 'main' as const,
    }
    const place = placeOf(tenant, target, input.advance)
    const request = {
      recipient: input.recipient,
      instructions: { own: input.instructions, joint: OPENING_INSTRUCTIONS_JOINT },
    }
    const answer = await given.staged(tenant, access, target, call, groups.ok, async operations => {
      const derived = await operations.open(call, request)
      if (!('view' in derived)) return { failure: failureOfAssembly(derived) }
      // No compaction is assembled for an opening: a history past the limits is left out.
      const view =
        derived.kind === 'fits' ? derived.view : openingWithout(derived.view, 'unavailable')
      return { ok: ready(view, given.materials.mint('coverage', place, view.coverage)) }
    })
    return 'ok' in answer ? succeed(answer.ok) : unread(answer.failure)
  }
}
