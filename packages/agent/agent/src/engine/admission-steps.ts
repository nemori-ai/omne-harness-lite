import type { ContentBlock } from '@omne-harness/content-block'
import {
  admissionPassageOf,
  cardDraftOf,
  type ActionId,
  type ActionToolCall,
  type AdmissionDecision,
  type Adoption,
  type DenialCategory,
  type LoopCard,
  type LoopRecordRead,
  type LoopRecordView,
} from '@omne-harness/agent-contract'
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
}>

export type Admitted =
  | Readonly<{ kind: 'step'; step: Step }>
  | Readonly<{ kind: 'refused'; reason: string; category: DenialCategory }>
  | Readonly<{
      kind: 'decided'
      decision: Exclude<AdmissionDecision, { kind: 'need-decision' }>
      effectiveArguments: string
    }>

const CLOSED_UNANSWERED = 'the card was closed with no answer'
const ASKED_AGAIN = 'admission asked the card a person just answered again'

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
  const passage = minted(admissionPassageOf(ask.action), ask.action)
  const effectiveArguments = chosenArguments(read, last) ?? ask.effectiveArguments
  const admitted = await host.deps.admission.admit({
    ...host.at(),
    ...ask,
    effectiveArguments,
    advance: host.authority,
    passage,
    permissions: [],
    decision: last === undefined ? null : handBackOf(repliesOf(read, last.round)),
  })
  if ('failure' in admitted) return { kind: 'step', step: await host.unless(admitted.failure) }
  const decision = admitted.ok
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

/** Where admission's card for an action asks: the call, and the action when the call is a batch. */
export const admissionPlace = (call: number, action: ActionId | null): CardPlace => ({
  call,
  action,
  point: 'admission',
})
