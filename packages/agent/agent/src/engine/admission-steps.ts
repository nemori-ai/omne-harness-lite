import type { ContentBlock } from '@omne-harness/content-block'
import {
  admissionPassageOf,
  isLoopDetachAction,
  cardDraftOf,
  type ActionBatchId,
  type ActionId,
  type ActionToolCall,
  type AdmissionDecision,
  type Adoption,
  type Failure,
  type LoopCard,
  type LoopDenial,
  type LoopRecordRead,
  type LoopRecordView,
  type LoopVerdict,
  type PassageId,
} from '@omne-harness/agent-contract'
import { succeed, type Outcome } from '@omne-harness/operation-result'
import type { ToolInvokeRequest } from '@omne-harness/tool-contract'
import { canonical } from '../canonical.ts'
import type { HandBack } from '../tool-calls.ts'
import {
  asking,
  plainData,
  repliesOf,
  requestOf,
  type CardPlace,
  type Replied,
} from './card-steps.ts'
import type { LoopDrive, Step } from './drive.ts'
import { rewrittenArguments, vetoReason } from './passes.ts'
import { loopConsumer, minted, type LoopToolCall } from './requests.ts'

// Admission judges an action once its chain went on; a card asks a person, and admission judges again with the answer.

export type AdmissionAsk = Readonly<{
  action: ActionId
  original: ActionToolCall
  effectiveArguments: string
  definition: Adoption
  nested?: Readonly<{ parent: ActionId; ordinal: number }>
}>

export type SourceHalt =
  | Readonly<{ kind: 'wait'; failure: Extract<Failure, { kind: 'unavailable' }> }>
  | Readonly<{ kind: 'undecidable'; reason: string }>

/** How an answer of the admission port or the trusted request source is taken (Agent SPEC 256); null: the step's own. */
export const sourceHalt = (failure: Failure): SourceHalt | null =>
  failure.kind === 'unavailable'
    ? { kind: 'wait', failure }
    : failure.kind === 'denied'
      ? { kind: 'undecidable', reason: 'the port refused to judge this action' }
      : null

export const admissionDown = (diagnostic: string) =>
  ({ kind: 'unavailable', owner: 'agentActionAdmission', diagnostic }) as const

type ToolRequests = NonNullable<LoopDrive<unknown, ContentBlock>['deps']['toolRequests']>

/** The request the trusted source prepares for an allowed action is that action as judged; any other is invalid (Agent SPEC 256). */
export async function allowedRequest<P, B extends ContentBlock>(
  host: LoopDrive<P, B>,
  requests: ToolRequests,
  { action, original, effectiveArguments, definition }: AdmissionAsk,
  releaseTarget?: string,
): Promise<Readonly<{ request: ToolInvokeRequest }> | Readonly<{ unprepared: Failure }>> {
  const consumer = loopConsumer(host.execution, action)
  const detached = isLoopDetachAction(action)
  const input = {
    ...host.at(),
    action,
    original,
    effectiveArguments,
    consumer,
    definition,
    ...(releaseTarget === undefined ? {} : { releaseTarget }),
    ...(detached ? { mode: 'background' as const } : {}),
  }
  const prepared = await requests.prepare(input)
  if ('failure' in prepared) return { unprepared: prepared.failure }
  const request = prepared.ok
  const same =
    canonical(request.consumer) === canonical(consumer) &&
    (!detached || request.mode === 'background') &&
    request.releaseTarget === releaseTarget &&
    request.arguments.effective === effectiveArguments &&
    canonical(request.availability.definition) === canonical(definition)
  if (same) return { request }
  const reason = `the request for ${action} is not the allowed action`
  return { unprepared: { kind: 'invalid', field: 'toolRequests', reason, disclosed: reason } }
}

export type Decided = Exclude<
  AdmissionDecision,
  { kind: 'need-decision' | 'unavailable' | 'undecidable' }
>

export const verdictOf = (decision: Decided, concurrent: boolean): LoopVerdict => {
  const admission = {
    evidence: decision.evidence,
    notice: decision.notice ?? null,
    ...(decision.kind === 'allow' && decision.releaseTarget !== undefined
      ? { releaseTarget: decision.releaseTarget }
      : {}),
  }
  if (decision.kind === 'allow') return { kind: 'allowed', concurrent, request: null, admission }
  const { reason, category } = decision
  return { kind: 'denied', by: 'admission', reason, category, admission }
}

export const undecided = ({ passing }: Readonly<{ passing?: true }>): LoopDenial =>
  passing === true ? 'undecided-now' : null

export const deniedBy = (by: string, reason: string, category: LoopDenial): LoopVerdict => ({
  kind: 'denied',
  by,
  reason,
  category,
  admission: null,
})

export type Admitted =
  | Readonly<{ kind: 'step'; step: Step }>
  | Readonly<{ kind: 'refused'; reason: string; category: LoopDenial }>
  | Readonly<{
      kind: 'decided'
      decision: Exclude<AdmissionDecision, { kind: 'need-decision' }>
      effectiveArguments: string
    }>

export async function admitAsking<P, B extends ContentBlock>(
  host: LoopDrive<P, B>,
  read: LoopRecordRead,
  view: LoopRecordView,
  place: CardPlace,
  ask: AdmissionAsk,
): Promise<Admitted> {
  const last = host.cards.rounds(view, place).at(-1)
  if (asking(last)) return { kind: 'step', step: await host.cards.next(read, view, last) }
  if (last?.state === 'closed')
    return { kind: 'refused', reason: CLOSED_UNANSWERED, category: 'card-closed' }
  const asked = await askAdmission(host, read, last, ask, null)
  if ('failure' in asked) {
    const { failure } = asked
    const halt = sourceHalt(failure)
    if (halt === null) return { kind: 'step', step: await host.unless(failure) }
    const decision =
      halt.kind === 'undecidable'
        ? ({ kind: 'undecidable', diagnostic: halt.reason } as const)
        : ({
            kind: 'unavailable',
            diagnostic: halt.failure.diagnostic,
          } as const)
    return { kind: 'decided', decision, effectiveArguments: ask.effectiveArguments }
  }
  const { decision, effectiveArguments, passage } = asked.ok
  if (decision.kind !== 'need-decision') return { kind: 'decided', decision, effectiveArguments }
  if (host.cards.repeats(read, view, place, decision.card))
    return { kind: 'refused', reason: ASKED_AGAIN, category: 'asked-again' }
  const opened = await host.cards.open(
    read,
    view,
    place,
    passage,
    decision.card,
    plainData(decision),
  )
  return { kind: 'step', step: opened }
}

export type Asked = Readonly<{
  decision: AdmissionDecision
  effectiveArguments: string
  passage: PassageId
}>

/** Admission asked once: the answer to the last round handed back, the arguments a person chose, the batch pass named. */
export async function askAdmission<P, B extends ContentBlock>(
  host: LoopDrive<P, B>,
  read: LoopRecordRead,
  last: LoopCard | undefined,
  ask: AdmissionAsk,
  batch: Readonly<{ id: ActionBatchId; pass: string }> | null,
): Promise<Outcome<Asked, Failure>> {
  const passage = minted(admissionPassageOf(ask.action), ask.action)
  const effectiveArguments = chosenArguments(read, last) ?? ask.effectiveArguments
  const reply = last?.state === 'answered' ? handBackOf(repliesOf(read, last.round)) : null
  const questionDetail =
    reply !== null && last !== undefined ? cardDraftOfRound(read, last.round)?.detail : undefined
  const admitted = await host.deps.admission.admit({
    ...host.at(),
    ...ask,
    effectiveArguments,
    advance: host.authority,
    passage,
    permissions: [],
    decision: reply === null || questionDetail === undefined ? reply : { ...reply, questionDetail },
    ...(batch === null ? {} : { batch }),
  })
  return 'failure' in admitted
    ? admitted
    : succeed({ decision: admitted.ok, effectiveArguments, passage })
}

export const CLOSED_UNANSWERED = 'the card was closed with no answer'
export const ASKED_AGAIN = 'admission asked the card a person just answered again'

/** The words a person answered the last round with instead of a decision; they follow the denial of the action. */
export function guidanceWords(read: LoopRecordRead, last: LoopCard | undefined): string | null {
  if (last?.state !== 'answered') return null
  const answer = handBackOf(repliesOf(read, last.round))?.answer
  return answer?.kind === 'remark' ? answer.text : null
}

/** The arguments a person chose: admission's card proposed a rewrite and the answer to its last round picked it. */
function chosenArguments(read: LoopRecordRead, last: LoopCard | undefined): string | null {
  if (last?.state !== 'answered') return null
  const rewrite = cardDraftOfRound(read, last.round)?.proposedRewrite
  const answer = handBackOf(repliesOf(read, last.round))?.answer
  return rewrite !== undefined && answer?.kind === 'chosen' && answer.option === rewrite.option
    ? rewrite.effectiveArguments
    : null
}

function handBackOf(replies: readonly Replied[]): HandBack | null {
  const replied = replies.find(item => item.response.kind !== 'invalidated')
  if (replied === undefined || replied.response.kind === 'invalidated') return null
  return { card: replied.card, answer: replied.response }
}

const cardDraftOfRound = (read: LoopRecordRead, round: LoopCard['round']) => {
  const [request] = requestOf(read, round).requests
  return request === undefined ? null : cardDraftOf(request)
}

export const admissionPlace = (call: number, action: ActionId | null): CardPlace => ({
  call,
  action,
  point: 'admission',
})

export type Released =
  | Readonly<{ step: Step }>
  | Readonly<{
      allowed: AdmissionAsk
      decision: Extract<Decided, { kind: 'allow' }>
      unjudged(failure: Failure): Step | Promise<Step>
    }>

export async function releaseLoopCall<P, B extends ContentBlock>(
  host: LoopDrive<P, B>,
  read: LoopRecordRead,
  { call, action, serves }: Readonly<{ call: number; action: ActionId; serves: ActionId | null }>,
  tool: LoopToolCall,
  blocked: (by: string, reason: string) => Promise<Step>,
): Promise<Released> {
  const requests = host.deps.toolRequests
  if (requests === undefined)
    return { step: await blocked('assembly', 'no trusted Tool request source is assembled') }
  const consumer = loopConsumer(host.execution, action)
  const input = { ...host.at(), action, ...tool, consumer }
  const unjudged = (failure: Failure) => {
    const halt = sourceHalt(failure)
    return halt?.kind === 'undecidable'
      ? blocked('tool-requests', halt.reason)
      : host.unless(failure)
  }
  const described = await requests.describe(input)
  if ('failure' in described) return { step: await unjudged(described.failure) }
  if (described.ok.kind === 'answered')
    return { step: await blocked('tool-requests', described.ok.text) }
  const definition = described.ok.definition.adoption
  const place = { id: `${action}/before_action`, action, position: 'before_action' as const }
  const before = await host.pass(
    read,
    call,
    serves,
    { ...place, dimension: null, purpose: null },
    {
      action,
      original: tool.original,
      effectiveArguments: tool.effectiveArguments,
      definition: described.ok.definition,
      batch: [action],
    },
  )
  if (typeof before !== 'object' || !('effect' in before)) return { step: before }
  if (before.effect.route === 'vetoed')
    return { step: await blocked('extension', vetoReason(before.effect)) }
  const judged = await admitAsking(host, read, host.folded(read), admissionPlace(call, serves), {
    action,
    original: tool.original,
    effectiveArguments: rewrittenArguments(before.effect) ?? tool.effectiveArguments,
    definition,
  })
  if (judged.kind === 'step') return { step: judged.step }
  if (judged.kind === 'refused') return { step: await blocked('admission', judged.reason) }
  const { decision, effectiveArguments } = judged
  if (decision.kind === 'deny') return { step: await blocked('admission', decision.reason) }
  if (decision.kind === 'undecidable')
    return { step: await blocked('admission', decision.diagnostic) }
  if (decision.kind === 'unavailable') {
    host.wakesOn(decision.wake)
    return { step: await host.unless(admissionDown(decision.diagnostic)) }
  }
  const allowed = { action, original: tool.original, effectiveArguments, definition }
  return { allowed, decision, unjudged }
}
