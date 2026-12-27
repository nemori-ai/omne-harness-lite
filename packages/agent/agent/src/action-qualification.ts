import {
  admissionPassageOf,
  foldLoopRecord,
  loopNamedCallOf,
  nestedPositionOf,
  type LoopAct,
  type LoopData,
  type Access,
  type ActionId,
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
  type Reply,
} from '@omne-harness/agent-contract'
import type { ContentBlock } from '@omne-harness/content-block'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { ToolDefinition } from '@omne-harness/tool-contract'
import type { AgentDependencies } from './construction.ts'
import { canonical } from './canonical.ts'
import { memberToolCall } from './engine/member-steps.ts'
import { askedIndex, askedReply, proposedAction } from './engine/model-call.ts'
import type { ModelResult } from './model-result.ts'
import { originalOf } from './engine/nested-judgment.ts'
import { conclusionsOf, effectOf, rewrittenArguments } from './engine/passes.ts'
import { resolveImplicitRoute } from './engine/live-route.ts'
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
  namedCalls?:
    | Pick<NonNullable<Dependencies<P>['namedCalls']>, 'gate' | 'live' | 'decisions'>
    | undefined
  loops: Pick<AgentLoopJournal<P>, 'loadLoop'>
  positions?: NestedPositions<P> | undefined
}>
export type NestedPositions<P> = Readonly<{
  awaits(
    input: Access<P> &
      Readonly<{
        parent: ConsumerRef
        ordinal: number
        definition: ToolDefinition
        effectiveArguments: string
      }>,
  ): Reply<boolean>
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

function detachedOriginal<P>(
  view: LoopRecordView,
  input: ActionQualificationRequest<P>,
  fixed: Fixed<P>,
  parent: ActionId,
): ActionToolCall | null {
  const act = view.acts.find(item => item.action === parent)
  const passage = admissionPassageOf(input.action)
  if (!act?.sent || act.slot?.kind !== 'background') return null
  if (!('ok' in passage) || passage.ok !== input.passage) return null
  const original = originalOf(input.action, {
    definition: fixed.definition,
    name: fixed.original.name,
    command: null,
    arguments: fixed.effectiveArguments,
  })
  return original !== null && same(original, fixed.original) ? original : null
}

async function qualifyDetached<P>(
  sources: AgentActionQualificationSources<P>,
  input: ActionQualificationRequest<P>,
  fixed: Fixed<P>,
  record: Readonly<{ read: LoopRecordRead; view: LoopRecordView }>,
  place: Readonly<{ parent: ActionId; ordinal: number }>,
): Promise<Outcome<ActionQualification, Failure>> {
  const { read, view } = record
  const original = detachedOriginal(view, input, fixed, place.parent)
  if (original === null) return denied()
  if (sources.positions === undefined) return unavailable()
  const consumer = loopConsumer(input.execution, input.action)
  const described = await qualifyTool(sources.toolRequests, input, consumer, original)
  if ('failure' in described) return described
  const { principal, tenant, execution, effectiveArguments } = input
  const held = await sources.positions.awaits({
    principal,
    tenant,
    parent: loopConsumer(execution, place.parent),
    ordinal: place.ordinal,
    definition: described.ok,
    effectiveArguments,
  })
  if ('failure' in held) return held
  return held.ok ? observed(input, fixed, read) : denied()
}

// The action is one of a batch the loop record asked and judged no verdict for yet, a tool the decider called for
// itself, or a program's action at a position under a parent still out, not answered yet.
type Proposed<P> = (
  input: ActionQualificationRequest<P>,
  request: LoopData,
  index: number,
) => Promise<Outcome<LoopToolCall | null, Failure>>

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
    const found = proposedAction(reply, asked.model, asked.id)
    if (found === null || found.original.kind !== 'tool_call') return succeed(null)
    return succeed({ original: found.original, effectiveArguments: found.effectiveArguments })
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
  const route = await resolveImplicitRoute(gates, access, named)
  if ('failure' in route) return route
  const judged = route.ok.kind === 'routed' ? route.ok.named : named
  return succeed(gatedToolCall(asked.call, gates.gate(judged)))
}

type LoopCallView = LoopRecordView['calls'][number]
type AskedLoopCall = Extract<LoopCallView, { kind: 'asked' }>

const judgedNow = <P>(
  read: LoopRecordRead,
  view: LoopRecordView,
  input: ActionQualificationRequest<P>,
) => {
  const passage = admissionPassageOf(input.action)
  return (
    view.state.kind === 'open' &&
    input.advance !== null &&
    same(read.executionAttachment, input.advance) &&
    'ok' in passage &&
    passage.ok === input.passage
  )
}

function askedOf(
  view: LoopRecordView,
  action: ActionQualificationRequest<unknown>['action'],
): Readonly<{ act: LoopAct | undefined; asked: AskedLoopCall }> | undefined {
  const act = view.acts.find(item => item.action === action)
  const asked =
    act === undefined
      ? view.calls.find(
          call =>
            call.kind === 'asked' &&
            (call.target.kind === 'tool' || call.target.kind === 'model') &&
            [loopAction(call.call), loopDetached(call.call)].includes(action),
        )
      : view.calls[act.call - 1]
  if (asked?.kind !== 'asked' || (act !== undefined && act.verdict !== null)) return undefined
  return { act, asked }
}

async function judgedCall<P>(
  sources: AgentActionQualificationSources<P>,
  input: ActionQualificationRequest<P>,
  view: LoopRecordView,
  { act, asked }: Readonly<{ act: LoopAct | undefined; asked: AskedLoopCall }>,
  proposedOf: Proposed<P>,
): Promise<Outcome<LoopToolCall | null, Failure>> {
  const index = view.acts.filter(item => item.call === asked.call).indexOf(act as LoopAct)
  const proposed =
    asked.target.kind === 'act' ? await proposedOf(input, asked.request, index) : succeed(null)
  if ('failure' in proposed || proposed.ok !== null) return proposed
  const own = await ownCall(sources.namedCalls, input, asked)
  return 'failure' in own ? unavailable() : own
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
  const view = folded.ok
  const record = { read: read.ok, view }
  const live = judgedNow(read.ok, view, input)
  const nested = view.nested.find(item => item.action === input.action)
  if (live && nested !== undefined) return qualifyNested(sources, input, fixed, record, nested)
  const detached = input.advance === null ? nestedPositionOf(input.action) : null
  if (detached !== null) return qualifyDetached(sources, input, fixed, record, detached)
  const own = live ? memberCallOf(record, input.action) : null
  if (own !== null) return qualifyCall(sources, input, fixed, { ...record, ...own })
  return live ? qualifyAsked(sources, input, fixed, record, proposedOf) : denied()
}

type Judged = Readonly<{
  act: LoopAct | undefined
  at: number
  batch: readonly ActionId[]
  call: LoopToolCall
}>

/** What a member of the end has done for it is judged from the request on record: no reply of a model holds it. */
function memberCallOf(
  { read, view }: Readonly<{ read: LoopRecordRead; view: LoopRecordView }>,
  action: ActionId,
): Judged | null {
  const act = view.acts.find(item => item.action === action && item.use !== undefined)
  const call = act?.verdict === null ? memberToolCall(read.entries, action) : null
  if (act === undefined || call === null) return null
  return { act, at: act.call, batch: [action], call }
}

async function qualifyAsked<P>(
  sources: AgentActionQualificationSources<P>,
  input: ActionQualificationRequest<P>,
  fixed: Fixed<P>,
  record: Readonly<{ read: LoopRecordRead; view: LoopRecordView }>,
  proposedOf: Proposed<P>,
): Promise<Outcome<ActionQualification, Failure>> {
  const found = askedOf(record.view, input.action)
  if (found === undefined) return denied()
  const call = await judgedCall(sources, input, record.view, found, proposedOf)
  if ('failure' in call) return call
  if (call.ok === null || !same(call.ok.original, fixed.original)) return denied()
  const { act, asked } = found
  const batch = asked.target.kind === 'act' ? asked.target.actions : [input.action]
  const judged = { act, at: asked.call, batch, call: call.ok }
  return qualifyCall(sources, input, fixed, { ...record, ...judged })
}

async function qualifyCall<P>(
  sources: AgentActionQualificationSources<P>,
  input: ActionQualificationRequest<P>,
  fixed: Fixed<P>,
  judged: Judged & Readonly<{ read: LoopRecordRead; view: LoopRecordView }>,
): Promise<Outcome<ActionQualification, Failure>> {
  const { read, view, act, at, batch, call } = judged
  const consumer = loopConsumer(input.execution, input.action)
  const described = await qualifyTool(sources.toolRequests, input, consumer, call.original)
  if ('failure' in described) return described
  // The arguments admission judges are the ones the before-call pass left: recomputed from its recorded conclusions.
  const serves = act?.action ?? null
  const before = view.passes.find(
    pass => pass.call === at && pass.point === 'before_action' && pass.action === serves,
  )
  if (before?.outcome !== 'go') return denied()
  const subject = {
    action: input.action,
    original: call.original,
    effectiveArguments: call.effectiveArguments,
    definition: described.ok,
    batch,
  }
  const effect = effectOf(subject, conclusionsOf(read.entries, before))
  if ((rewrittenArguments(effect) ?? call.effectiveArguments) !== fixed.effectiveArguments)
    return denied()
  return observed(input, fixed, read)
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
