import {
  foldLoopRecord,
  type AgentEvent,
  type DurableEvidence,
  type LoopRecordEntry,
  type Passage,
  type PassageCard,
  type ActionIdentity,
  type CommandReceipt,
} from '@omne-harness/agent-contract'
import type { SessionLogConsequence } from '@omne-harness/session-contract'
import { canonical } from './canonical.ts'

export type HumanFragment = Readonly<{
  original: Readonly<{
    execution: AgentEvent['execution']
    sequence: string
    source: DurableEvidence
    receipt: CommandReceipt
  }>
  passage: Readonly<{
    id: string
    position: string
    dimension: Passage['dimension']
    action: string | null
  }>
  cards: readonly Readonly<{ round: string; ask?: ActionIdentity; card: PassageCard }>[]
}>

// A loop execution's card waits a person on a place of its record: admission, a point, or a member's ordinal there.
const positionOf = (point: string): string =>
  point === 'admission' ? 'before_action' : (point.split('/')[0] ?? point)

/** The cards a loop execution's waiting event names, read from the round its record presented. */
export function captureLoopHuman(
  event: AgentEvent,
  entries: readonly LoopRecordEntry[],
  receipt: CommandReceipt,
): readonly HumanFragment[] {
  if (event.body.kind !== 'waiting') return []
  const folded = foldLoopRecord(entries)
  if (!('ok' in folded)) throw new TypeError('the loop record does not fold')
  const { cards } = folded.ok
  return event.body.waits.flatMap(wait => {
    if (wait.kind !== 'human') return []
    const round = cards.find(
      item => item.passage === wait.passage && canonical(item.cards) === canonical(wait.cards),
    )
    if (round === undefined) throw new TypeError('human wait names no presented round')
    const original = {
      execution: event.execution,
      sequence: event.sequence,
      source: event.cause,
      receipt,
    }
    const passage = {
      id: wait.passage,
      position: positionOf(round.point),
      dimension: null,
      action: round.action,
    }
    const shown = wait.cards.map((card, index) => ({
      round: round.round,
      card: { identity: `${round.round}/card/${index + 1}`, card, response: null, processed: null },
    }))
    return [{ original, passage, cards: shown }]
  })
}
export function humanWaiting(
  fragment: HumanFragment,
): Extract<SessionLogConsequence, { kind: 'registered-waiting' }>['other'][number] {
  const members = fragment.cards.map(({ card }) => ({
    card: card.card,
    decision:
      card.response?.kind === 'chosen' ||
      card.response?.kind === 'declined' ||
      card.response?.kind === 'remark'
        ? card.response.evidence
        : null,
  }))
  return fragment.passage.action === null
    ? {
        kind: 'extension-passage',
        passage: fragment.passage.id,
        position: fragment.passage.position,
        members,
      }
    : {
        kind: 'extension-batch',
        passage: fragment.passage.id,
        position: fragment.passage.position,
        members: members.map(member => ({ ...member, action: fragment.passage.action! })),
      }
}
