import {
  admissionPassageOf,
  foldLoopRecord,
  loopNamedCallOf,
  type LoopAct,
  type LoopData,
  type Access,
  type ActionToolCall,
  type ActionQualification,
  type ActionQualificationRequest,
  type AgentActionQualification,
  type AgentLoopJournal,
  type ConsumerRef,
  type Failure,
  type LoopNested,
  type LoopRecordRead,
  type LoopRecordView,
  type NestedActionTarget,
} from '@omne-harness/agent-contract'
import type { ContentBlock } from '@omne-harness/content-block'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { ToolDefinition } from '@omne-harness/tool-contract'
import type { AgentDependencies } from './construction.ts'
import { canonical } from './canonical.ts'
import { askedIndex, askedReply, proposedAction, type ActCall } from './engine/model-call.ts'
import type { ModelResult } from './model-result.ts'
import { originalOf } from './engine/nested-steps.ts'
import { conclusionsOf, effectOf, rewrittenArguments } from './engine/passes.ts'
import { askLiveRoute, routedTo } from './engine/live-route.ts'
import {
  gatedToolCall,
  loopAction,
  loopConsumer,
  loopDetached,
  loopToolCall,
  type LoopToolCall,
} from './engine/requests.ts'

type Dependencies<P> = AgentDependencies<P, ContentBlock>
export type AgentActionQualificationSources<P> = Readonly<{
  entries: Pick<Dependencies<P>['entries'], 'receivedOf'>
  materials: Pick<Dependencies<P>['materials'], 'read'>
  toolRequests?: Pick<NonNullable<Dependencies<P>['toolRequests']>, 'describe'> | undefined
  /** Names the tool action a call of a model by its name is judged as; without it no such call qualifies. */
  namedCalls?: Pick<NonNullable<Dependencies<P>['namedCalls']>, 'gate' | 'live'> | undefined
  loops: Pick<AgentLoopJournal<P>, 'loadLoop'>
}>
const unavailable = (): Outcome<never, Failure> =>
  fail({
    kind: 'unavailable',
    owner: 'agentActionQualification',
    diagnostic: 'The original action source is unavailable.',
  })
const denied = (): Outcome<never, Failure> => fail({ kind: 'denied', action: 'qualify-action' })
const same = (left: unknown, right: unknown) => canonical(left) === canonical(right)

async function qualifyTool<P>(
  source: AgentActionQualificationSources<P>['toolRequests'],
  input: ActionQualificationRequest<P>,
  consumer: ConsumerRef,
  original: ActionToolCall,
): Promise<Outcome<ToolDefinition, Failure>> {
  if (source === undefined) return unavailable()
  const described = await source.describe({ ...input, original, consumer })
  if ('failure' in described) return described
  if (described.ok.kind !== 'tool' || !same(described.ok.definition.adoption, input.definition))
    return denied()
  return succeed(described.ok.definition)
}

type Fixed<P> = Omit<ActionQualificationRequest<P>, 'principal' | 'tenant'>

const observed = <P>(input: ActionQualificationRequest<P>, fixed: Fixed<P>, read: LoopRecordRead) =>
  succeed({
    version: 1,
    request: { ...fixed, tenant: input.tenant },
    agentDefinition: structuredClone(read.definition),
    revision: read.revision,
    history: structuredClone(read.history),
  } satisfies ActionQualification)

async function qualifyNested<P>(
  sources: AgentActionQualificationSources<P>,
  input: ActionQualificationRequest<P>,
  fixed: Fixed<P>,
  record: Readonly<{ read: LoopRecordRead; view: LoopRecordView }>,
  position: LoopNested,
): Promise<Outcome<ActionQualification, Failure>> {
  const { read, view } = record
  const parent = view.acts.find(act => act.action === position.parent)
  const asked = read.entries.find(
    entry =>
      entry.kind === 'nested-asked' &&
      entry.parent === position.parent &&
      entry.ordinal === position.ordinal,
  )
  const before = view.passes.find(
    pass =>
      pass.call === position.call &&
      pass.point === 'before_action' &&
      pass.action === position.action,
  )
  if (position.verdict !== null || !parent?.sent || parent.slot !== null || parent.held)
    return denied()
  if (asked?.kind !== 'nested-asked' || before?.outcome !== 'go') return denied()
  const target = asked.request as NestedActionTarget
  const original = originalOf(position.action, target)
  if (
    original === null ||
    !same(original, fixed.original) ||
    target.arguments !== fixed.effectiveArguments ||
    !same(target.definition, fixed.definition)
  )
    return denied()
  const consumer = loopConsumer(input.execution, input.action)
  const described = await qualifyTool(sources.toolRequests, input, consumer, original)
  return 'failure' in described ? described : observed(input, fixed, read)
}

// The action is one of a batch the loop record asked and judged no verdict for yet, a tool the decider called for
// itself, or a program's action at a position under a parent still out, not answered yet.
type Proposed<P> = (
  input: ActionQualificationRequest<P>,
  request: LoopData,
  index: number,
) => Promise<Outcome<ActCall | null, Failure>>

const REPLIES_KEPT = 64

// A received reply never changes: kept by tenant, execution and attempt, the oldest let go first.
function proposedFrom<P>(sources: AgentActionQualificationSources<P>): Proposed<P> {
  const kept = new Map<string, ModelResult>()
  return async (input, request, index) => {
    const asked = askedIndex(request, index)
    if (asked === null) return succeed(null)
    const key = canonical([input.tenant, input.execution, asked.model, asked.attempt])
    let reply = kept.get(key)
    if (reply === undefined) {
      const read = await askedReply(sources, input, asked)
      if ('failure' in read) return read
      if (read.ok === null) return succeed(null)
      reply = read.ok
      kept.set(key, reply)
      if (kept.size > REPLIES_KEPT) kept.delete(kept.keys().next().value as string)
    }
    return succeed(proposedAction(reply, asked.model, asked.id))
  }
}

/** The tool action a call the loop makes for itself is judged as: its own tool call, or the gate of a call of a model by its name, a live call on the model it went to, asked again as when it was issued. */
async function ownCall<P>(
  gates: AgentActionQualificationSources<P>['namedCalls'],
  access: Access<P>,
  asked: Extract<LoopRecordView['calls'][number], { kind: 'asked' }>,
): Promise<Outcome<LoopToolCall | null, Failure>> {
  const named = loopNamedCallOf(asked.target, asked.request)
  if (named === null || gates === undefined)
    return succeed(loopToolCall(asked.call, asked.target, asked.request))
  const route = await askLiveRoute(gates.live.bind(gates), access, named)
  if (route !== null && 'failure' in route) return route
  const judged = route?.ok.kind === 'live' ? routedTo(named, route.ok.route) : named
  return succeed(gatedToolCall(asked.call, gates.gate(judged)))
}

async function qualifyLoop<P>(
  sources: AgentActionQualificationSources<P>,
  input: ActionQualificationRequest<P>,
  fixed: Fixed<P>,
  proposedOf: Proposed<P>,
): Promise<Outcome<ActionQualification, Failure>> {
  const read = await sources.loops.loadLoop(input)
  if ('failure' in read) return read
  const folded = foldLoopRecord(read.ok.entries)
  if (!('ok' in folded)) return unavailable()
  const passage = admissionPassageOf(input.action)
  const live =
    folded.ok.state.kind === 'open' &&
    same(read.ok.executionAttachment, input.advance) &&
    'ok' in passage &&
    passage.ok === input.passage
  const nested = folded.ok.nested.find(item => item.action === input.action)
  if (live && nested !== undefined)
    return qualifyNested(sources, input, fixed, { read: read.ok, view: folded.ok }, nested)
  const act = folded.ok.acts.find(item => item.action === input.action)
  const asked =
    act === undefined
      ? folded.ok.calls.find(
          call =>
            call.kind === 'asked' &&
            (call.target.kind === 'tool' || call.target.kind === 'model') &&
            [loopAction(call.call), loopDetached(call.call)].includes(input.action),
        )
      : folded.ok.calls[act.call - 1]
  if (!live || asked?.kind !== 'asked' || (act !== undefined && act.verdict !== null))
    return denied()
  const { target } = asked
  const index = folded.ok.acts.filter(item => item.call === asked.call).indexOf(act as LoopAct)
  const proposed =
    target.kind === 'act' ? await proposedOf(input, asked.request, index) : succeed(null)
  if ('failure' in proposed) return proposed
  const own = proposed.ok === null ? await ownCall(sources.namedCalls, input, asked) : null
  if (own !== null && 'failure' in own) return unavailable()
  const call = proposed.ok ?? own?.ok ?? null
  if (call === null || !same(call.original, fixed.original)) return denied()
  const consumer = loopConsumer(input.execution, input.action)
  const described = await qualifyTool(sources.toolRequests, input, consumer, call.original)
  if ('failure' in described) return described
  // The arguments admission judges are the ones the before-call pass left: recomputed from its recorded conclusions.
  const serves = act?.action ?? null
  const before = folded.ok.passes.find(
    pass => pass.call === asked.call && pass.point === 'before_action' && pass.action === serves,
  )
  if (before?.outcome !== 'go') return denied()
  const subject = {
    action: input.action,
    original: call.original,
    effectiveArguments: call.effectiveArguments,
    definition: described.ok,
    batch: target.kind === 'act' ? target.actions : [input.action],
  }
  const effect = effectOf(subject, conclusionsOf(read.ok.entries, before))
  if ((rewrittenArguments(effect) ?? call.effectiveArguments) !== fixed.effectiveArguments)
    return denied()
  return observed(input, fixed, read.ok)
}

export function createAgentActionQualification<P>(
  sources: AgentActionQualificationSources<P>,
): AgentActionQualification<P> {
  const proposedOf = proposedFrom(sources)
  return {
    async qualify(raw) {
      try {
        const {
          principal,
          tenant,
          execution,
          action,
          passage,
          advance,
          original,
          effectiveArguments,
          definition,
        } = raw
        const fixed = structuredClone({
          execution,
          action,
          passage,
          advance,
          original,
          effectiveArguments,
          definition,
        })
        return await qualifyLoop(sources, { ...fixed, principal, tenant }, fixed, proposedOf)
      } catch {
        return unavailable()
      }
    },
  }
}
