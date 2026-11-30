import type { ContentBlock } from '@omne-harness/content-block'
import {
  admissionPassageOf,
  cardDraftOf,
  type ActionBatchId,
  type ActionId,
  type ActionToolCall,
  type AdmissionDecision,
  type Adoption,
  type DenialCategory,
  type Failure,
  type LoopCard,
  type LoopRecordRead,
  type LoopRecordView,
  type PassageId,
} from '@omne-harness/agent-contract'
import { succeed, type Outcome } from '@omne-harness/operation-result'
import type { HandBack } from '../loop/tools.ts'
import {
  asking,
  plainData,
  repliesOf,
  requestOf,
  type CardPlace,
  type Replied,
} from './card-steps.ts'
import type { LoopDrive, Step } from './drive.ts'
import { minted } from './requests.ts'

// Admission judges an action once its chain went on. When it needs a person, a card asks; the answer goes back to
// admission, which judges again with it.

export type AdmissionAsk = Readonly<{
  action: ActionId
  original: ActionToolCall
  effectiveArguments: string
  definition: Adoption
  nested?: Readonly<{ parent: ActionId; ordinal: number }>
}>

/** How an answer of the admission port or the trusted request source is taken (Agent SPEC 256); null: the step's own. */
export const sourceHalt = (
  failure: Failure,
): Readonly<{ kind: 'wait' }> | Readonly<{ kind: 'undecidable'; reason: string }> | null =>
  failure.kind === 'unavailable'
    ? { kind: 'wait' }
    : failure.kind === 'denied'
      ? { kind: 'undecidable', reason: 'the port refused to judge this action' }
      : null

export type Admitted =
  | Readonly<{ kind: 'step'; step: Step }>
  | Readonly<{ kind: 'refused'; reason: string; category: DenialCategory }>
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
    const halt = sourceHalt(asked.failure)
    if (halt?.kind !== 'undecidable')
      return { kind: 'step', step: await host.unless(asked.failure) }
    const decision = { kind: 'undecidable', diagnostic: halt.reason } as const
    return { kind: 'decided', decision, effectiveArguments: ask.effectiveArguments }
  }
  const { decision, effectiveArguments, passage } = asked.ok
  if (decision.kind !== 'need-decision') return { kind: 'decided', decision, effectiveArguments }
  if (host.cards.repeats(read, view, place, decision.card))
    return { kind: 'refused', reason: ASKED_AGAIN, category: 'rule' }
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
  const admitted = await host.deps.admission.admit({
    ...host.at(),
    ...ask,
    effectiveArguments,
    advance: host.authority,
    passage,
    permissions: [],
    decision: last?.state === 'answered' ? handBackOf(repliesOf(read, last.round)) : null,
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
export function chosenArguments(read: LoopRecordRead, last: LoopCard | undefined): string | null {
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
