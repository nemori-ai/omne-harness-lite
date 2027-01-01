import { createHash } from 'node:crypto'
import {
  admissionActionOf,
  cardDraftOf,
  type AgentExecutionId,
  type CardReply,
  type CardRequest,
  type CardRoundId,
  type DecisionCardDraft,
  type DurableEvidence,
  type PassageId,
} from '@omne-harness/agent-contract'
import { byReplyKind, type Card, type CardRef } from '@omne-harness/human-intervention'
import { writeJsonText, type JsonValue } from '@omne-harness/json-text'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'

export const AGENT_CARDS_OWNER = '@omne-harness/harness-server/agent-cards'

const TITLE_LIMIT = 256

const digestOf = (parts: readonly string[]): string =>
  createHash('sha256').update(JSON.stringify(parts)).digest('hex')

// Passage and round identities repeat in every execution, so the round is keyed within its execution.
export function roundKey(
  execution: AgentExecutionId,
  passage: PassageId,
  round: CardRoundId,
): string {
  return digestOf([execution, passage, round])
}

/**
 * Which time a round is handed to HITL, from 1. A hand-over ruled out for good leaves its wait and its
 * operations behind; the next one has its own, so a round has the cards of one hand-over at most.
 */
export type HandOver = number

export function roundWait(key: string, destination: string, handOver: HandOver) {
  const incarnation = String(handOver)
  return { owner: 'agent', waitId: `round/${key}`, incarnation, destination } as const
}

export function roundOperation(key: string, step: string, handOver: HandOver = 1): string {
  return handOver === 1
    ? `agent-cards/${key}/${step}`
    : `agent-cards/${key}/${step}/${String(handOver)}`
}

type Question =
  | Readonly<{
      kind: 'extension'
      cardId: string
      title: string
      description: string
      declineConsequence: string
      options: readonly Readonly<{ id: string; label: string; description: string }>[]
    }>
  // Its body is the draft's detail as the admission filled it; registration checks its shape.
  | Readonly<Record<string, unknown> & { kind: 'release'; cardId: string }>

export type RoundCards = Readonly<{
  kind: 'admission' | 'agent-extension'
  questions: readonly Question[]
}>

const EXTENSION_DECLINE = 'The extension gets no answer.'

function titleOf(explanation: string): string {
  const line = explanation.trim().split('\n', 1)[0] ?? ''
  const sentence = /^.*?(?:[。！？]|[.!?](?=\s|$))/u.exec(line)?.[0] ?? line
  return [...sentence].slice(0, TITLE_LIMIT).join('')
}

export function roundCards(
  passage: PassageId,
  requests: readonly CardRequest[],
): Outcome<RoundCards, string> {
  if (requests.length === 0) return fail('the round has no card request')
  const drafts: DecisionCardDraft[] = []
  for (const request of requests) {
    const draft = cardDraftOf(request)
    if (draft === null) return fail(`the request ${request.identity} carries no card draft`)
    if (draft.explanation.trim() === '')
      return fail(`the draft of the request ${request.identity} has no explanation`)
    drafts.push(draft)
  }
  const admitted = admissionActionOf(passage)
  const kind =
    admitted !== null && drafts.every(draft => draft.about.action === admitted)
      ? 'admission'
      : 'agent-extension'
  const questions: Question[] = []
  for (const [index, draft] of drafts.entries()) {
    const cardId = `c${String(index + 1)}`
    if (kind === 'admission') {
      const release = releaseOf(draft)
      if (release === null) return fail('an admission draft carries no release card')
      questions.push({ ...release, cardId })
    } else
      questions.push({
        kind: 'extension',
        cardId,
        title: titleOf(draft.explanation),
        description: draft.explanation,
        declineConsequence: EXTENSION_DECLINE,
        options: draft.options.map(option => ({
          id: option.id,
          label: option.label,
          description: option.label,
        })),
      })
  }
  return succeed({ kind, questions })
}

// Only an admission's own chain carries a release card; an extension's draft never becomes one.
function releaseOf(
  draft: DecisionCardDraft,
): Readonly<Record<string, unknown> & { kind: 'release' }> | null {
  if (draft.detail?.kind !== 'object') return null
  const body = JSON.parse(writeJsonText(draft.detail)) as Readonly<Record<string, unknown>>
  return body['kind'] === 'release'
    ? (body as Readonly<Record<string, unknown> & { kind: 'release' }>)
    : null
}

const CARD_RECORD = 'hitl-card/'

/** Its revision is the hand-over that made the card, so the wait of a card is known without a read. */
export function cardEvidence(card: CardRef, handOver: HandOver): DurableEvidence {
  const { tenantRef, requestId } = card.request
  return {
    owner: AGENT_CARDS_OWNER,
    record: `${CARD_RECORD}${requestId}/${card.cardId}`,
    revision: String(handOver),
    digest: `sha256:${digestOf([tenantRef, requestId, card.cardId])}`,
  }
}

export const handOverOf = (card: DurableEvidence): HandOver => Number(card.revision)

export function cardRefOf(evidence: DurableEvidence, tenantRef: string): CardRef | null {
  if (evidence.owner !== AGENT_CARDS_OWNER || !evidence.record.startsWith(CARD_RECORD)) return null
  const path = evidence.record.slice(CARD_RECORD.length)
  const cut = path.lastIndexOf('/')
  if (cut <= 0 || cut === path.length - 1) return null
  const card = {
    request: { tenantRef, requestId: path.slice(0, cut) },
    cardId: path.slice(cut + 1),
  } as CardRef
  return cardEvidence(card, handOverOf(evidence)).digest === evidence.digest ? card : null
}

// A release card hands the gate it was made for back with the answer, as the admission wrote it.
function gateOf(question: Card['question']): JsonValue | null {
  if (question.kind !== 'release' || question.gate === undefined) return null
  return {
    kind: 'object',
    entries: Object.entries(question.gate).map(([key, value]) => ({
      key,
      value: { kind: 'string', value },
    })),
  }
}

export function replyOf(card: Card): CardReply {
  if (card.kind === 'pending') return { kind: 'pending' }
  if (card.kind === 'invalidated')
    return {
      kind: 'invalidated',
      evidence: {
        owner: AGENT_CARDS_OWNER,
        record: `hitl-invalidated/${card.terminalEvidenceRef}`,
        revision: card.revision,
        digest: `sha256:${digestOf([card.terminalEvidenceRef, card.reason])}`,
      },
    }
  const { ref, reply } = card.decision
  const evidence: DurableEvidence = {
    owner: AGENT_CARDS_OWNER,
    record: `hitl-decision/${ref.decisionId}`,
    revision: '1',
    digest: `sha256:${digestOf([JSON.stringify(ref)])}`,
  }
  return byReplyKind<CardReply>(reply, {
    selection: chosen => ({
      kind: 'chosen',
      option: chosen.optionId,
      value: gateOf(card.question),
      evidence,
    }),
    text: remark => ({ kind: 'remark', text: remark.text, evidence }),
    decline: () => ({ kind: 'declined', evidence }),
    form: () => {
      throw new Error('A form reply decides only a form card, and no card of a round is one')
    },
  })
}
