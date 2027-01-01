import type { ContentBlock } from '@omne-harness/content-block'
import {
  cardRequestOf,
  decodeAgentOperationId,
  loopHumanWaits,
  type ActionId,
  type AgentOperationId,
  type CardReply,
  type CardRequest,
  type CardRoundId,
  type DecisionCardDraft,
  type DurableEvidence,
  type ExtensionInvocationResult,
  type ExtensionReplayBinding,
  type LoopCard,
  type LoopCardClosing,
  type LoopData,
  type LoopRecordEntry,
  type LoopRecordRead,
  type LoopRecordView,
  type PassageId,
} from '@omne-harness/agent-contract'
import { canonical } from '../canonical.ts'
import { createCardDesk, PRESENTING_UNKNOWN, type CardDesk } from '../card-desk.ts'
import { agentEvidence, cardRequestIdentity, cardRound } from '../identities.ts'
import type { LoopDrive, Step } from './drive.ts'
import type { MemberCards } from './passes.ts'

// A round asks a person on one place: a call, the action it serves, and the point or `admission`. It is saved before
// it is presented; what the answer means goes back to its source, admission or the member that asked.

export type CardPlace = Readonly<{ call: number; action: ActionId | null; point: string }>
export type RoundRequest = Readonly<{ original: DurableEvidence; requests: readonly CardRequest[] }>
type CardResponse = Exclude<CardReply, { kind: 'pending' }>
export type Replied = Readonly<{ identity: string; card: DurableEvidence; response: CardResponse }>
export type MemberAsk = Readonly<{ card: DecisionCardDraft; passage: PassageId; ask: LoopData }>
export type Withdrawn = Readonly<{ answered: readonly Replied[] | null }>

export class CardSteps<P, B extends ContentBlock> {
  private readonly host: LoopDrive<P, B>
  private readonly unsent = new Set<CardRoundId>()
  private readonly desk: CardDesk

  constructor(host: LoopDrive<P, B>) {
    this.host = host
    this.desk = createCardDesk(
      { cards: host.deps.cards },
      host.access,
      host.execution,
      this.unsent,
      () => host.authority,
    )
  }

  rounds(view: LoopRecordView, { call, action, point }: CardPlace): readonly LoopCard[] {
    return view.cards.filter(
      card => card.call === call && card.action === action && card.point === point,
    )
  }

  /** Whether a person already answered this very card on this place: asking it again ends the place refused. */
  repeats(read: LoopRecordRead, view: LoopRecordView, place: CardPlace, card: DecisionCardDraft) {
    const last = this.rounds(view, place).at(-1)
    if (last?.state !== 'answered') return false
    const asked = requestOf(read, last.round).requests.map(item => item.value)
    return canonical(asked) === canonical([cardRequestOf('', card).value])
  }

  async open(
    read: LoopRecordRead,
    view: LoopRecordView,
    place: CardPlace,
    passage: PassageId,
    card: DecisionCardDraft,
    ask: LoopData,
  ): Promise<Step> {
    if (!this.host.nested.mayAsk(place.action)) return 'idle'
    const { entry, round } = this.opening(view, place, passage, card, ask)
    const step = await this.host.commit(read, place.call, `card-${round}`, { append: [entry] })
    if (step === 'progress') this.opened(round)
    return step
  }

  /** The entry that opens the next round at a place; `opened` once it is saved, so this process presents it. */
  opening(
    view: LoopRecordView,
    place: CardPlace,
    passage: PassageId,
    card: DecisionCardDraft,
    ask: LoopData,
  ): Readonly<{ entry: LoopRecordEntry; round: CardRoundId }> {
    const round = cardRound(passage, this.rounds(view, place).length + 1)
    const requests = [cardRequestOf(cardRequestIdentity(round, 1), card)]
    const request: RoundRequest = { original: agentEvidence(`${round}/ask`, ask), requests }
    const entry: LoopRecordEntry = {
      kind: 'card-opened',
      ...place,
      passage,
      round,
      request: plainData(request),
    }
    return { entry, round }
  }

  opened(round: CardRoundId): void {
    this.desk.opened(round)
  }

  async next(read: LoopRecordRead, view: LoopRecordView, card: LoopCard): Promise<Step> {
    return card.state === 'opened' ? this.present(read, view, card) : this.read(read, view, card)
  }

  private async present(read: LoopRecordRead, view: LoopRecordView, card: LoopCard) {
    const { passage, round, call } = card
    const presented = await this.desk.present({ passage, round, ...requestOf(read, round) })
    if ('failure' in presented) return this.host.unless(presented.failure)
    const { ok } = presented
    if (ok.kind === 'unknown') return this.host.unless(ok.failure)
    if (ok.kind === 'refused') return this.close(read, view, card, 'refused')
    const shown = { call, action: card.action, point: card.point, passage, round, cards: ok.cards }
    const waits = this.host.waitsOf(read, this.host.openOf(view), null, [
      ...loopHumanWaits(view),
      shown,
    ])
    return this.host.commit(read, call, `presented-${round}`, {
      append: [{ kind: 'card-presented', round, cards: ok.cards }],
      events: [{ kind: 'waiting', waits }],
    })
  }

  private async read(read: LoopRecordRead, view: LoopRecordView, card: LoopCard): Promise<Step> {
    const { requests } = requestOf(read, card.round)
    const replied: Replied[] = []
    for (const [index, shown] of card.cards.entries()) {
      const reply = await this.desk.read(shown)
      if ('failure' in reply) return this.host.unless(reply.failure)
      if (reply.ok.kind === 'pending') return 'idle'
      if (reply.ok.kind === 'invalidated') return this.close(read, view, card, 'invalidated')
      replied.push({ identity: requests[index]?.identity ?? '', card: shown, response: reply.ok })
    }
    const answer = plainData(replied)
    return this.settle(read, view, card, { kind: 'card-answered', round: card.round, answer })
  }

  /** A member that asks waits on its round, is called again with the answered rounds, and takes a close as a veto. */
  async member<R>(
    read: LoopRecordRead,
    view: LoopRecordView,
    place: CardPlace,
    conclude: (asked: MemberCards) => Promise<R>,
    askOf: (result: R) => MemberAsk | null,
  ): Promise<Readonly<{ step: Step }> | Readonly<{ result: R }>> {
    const rounds = this.rounds(view, place)
    const last = rounds.at(-1)
    if (asking(last)) return { step: await this.next(read, view, last) }
    const answered = replayRounds(read, rounds)
    const result = await conclude({
      rounds: answered,
      given: last?.state === 'closed' ? CLOSED_VETO : null,
    })
    const asked = askOf(result)
    if (asked === null) return { result }
    if (view.adoption.attendance === 'unattended')
      return { result: await conclude({ rounds: answered, given: NOBODY_VETO }) }
    if (!this.repeats(read, view, place, asked.card))
      return { step: await this.open(read, view, place, asked.passage, asked.card, asked.ask) }
    return { result: await conclude({ rounds: answered, given: { kind: 'replayInconsistent' } }) }
  }

  close(
    read: LoopRecordRead,
    view: LoopRecordView,
    card: LoopCard,
    why: Exclude<LoopCardClosing, 'released'>,
  ): Promise<Step> {
    return this.settle(read, view, card, { kind: 'card-closed', round: card.round, why })
  }

  async release(
    read: LoopRecordRead,
    view: LoopRecordView,
    round: CardRoundId,
    control: AgentOperationId,
  ): Promise<Step> {
    const card = view.cards.find(each => each.round === round)
    if (card === undefined) throw new TypeError(`round ${round} was never opened`)
    const left = await this.withdraw(read, view, round, 'released')
    if (typeof left !== 'object' || !('answered' in left)) return left
    return this.settle(
      read,
      view,
      card,
      left.answered === null
        ? { kind: 'card-closed', round, why: 'released', control }
        : { kind: 'card-answered', round, answer: plainData(left.answered) },
    )
  }

  private settle(
    read: LoopRecordRead,
    view: LoopRecordView,
    card: LoopCard,
    entry: Extract<LoopRecordEntry, { kind: 'card-answered' | 'card-closed' }>,
  ): Promise<Step> {
    const phase = entry.kind === 'card-answered' ? 'answered' : 'closed'
    return this.host.commit(read, card.call, `${phase}-${card.round}`, {
      append: [entry],
      events: [{ kind: 'waiting', waits: this.waitsWithout(read, view, card) }],
    })
  }

  /** Invalidates what a person may still see of a round no longer wanted, once by the round's operation; a person who answered first keeps the answer. */
  async withdraw(
    read: LoopRecordRead,
    view: LoopRecordView,
    round: CardRoundId,
    why: LoopCardClosing,
  ): Promise<Step | Withdrawn> {
    const card = view.cards.find(each => each.round === round)
    if (!asking(card) || this.unsent.has(round)) return { answered: null }
    const shown = await this.shown(read, card)
    if (typeof shown !== 'object' || !('cards' in shown)) return shown
    const operation = decodeAgentOperationId(`${round}/withdraw`)
    if ('failure' in operation) throw new TypeError(`round ${round} names no withdraw operation`)
    const withdrawn = await this.host.deps.cards.invalidate({
      ...this.host.access,
      operation: operation.ok,
      execution: this.host.execution,
      passage: card.passage,
      round,
      cards: shown.cards,
      reason: agentEvidence(`${round}/withdrawn`, why),
    })
    if ('failure' in withdrawn) return this.host.unless(withdrawn.failure)
    return { answered: answeredFirst(requestOf(read, round).requests, withdrawn.ok) }
  }

  private async shown(
    read: LoopRecordRead,
    card: LoopCard,
  ): Promise<Step | Withdrawn | Readonly<{ cards: readonly DurableEvidence[] }>> {
    if (card.state === 'presented') return { cards: card.cards }
    const { passage, round } = card
    const found = await this.host.deps.cards.lookup({
      ...this.host.at(),
      passage,
      round,
      ...requestOf(read, round),
    })
    if ('failure' in found) return this.host.unless(found.failure)
    if (found.ok.kind === 'unknown') return this.host.unless(PRESENTING_UNKNOWN)
    return found.ok.kind === 'presented' ? { cards: found.ok.cards } : { answered: null }
  }

  private waitsWithout(read: LoopRecordRead, view: LoopRecordView, card: LoopCard) {
    const left = loopHumanWaits(view).filter(wait => wait.round !== card.round)
    return this.host.waitsOf(read, this.host.openOf(view), null, left)
  }
}

function replayRounds(
  read: LoopRecordRead,
  rounds: readonly LoopCard[],
): ExtensionReplayBinding['rounds'] {
  return rounds.flatMap(card =>
    card.state === 'answered'
      ? [
          {
            round: card.round,
            cards: repliesOf(read, card.round).map(({ identity, card: shown, response }) => ({
              identity,
              card: shown,
              response:
                response.kind === 'invalidated'
                  ? null
                  : { evidence: response.evidence, answer: response },
            })),
          },
        ]
      : [],
  )
}

export function repliesOf(read: LoopRecordRead, round: CardRoundId): readonly Replied[] {
  const answered = read.entries.find(
    entry => entry.kind === 'card-answered' && entry.round === round,
  )
  if (answered?.kind !== 'card-answered') throw new TypeError(`round ${round} is not answered`)
  return answered.answer as unknown as readonly Replied[]
}

export function requestOf(read: LoopRecordRead, round: CardRoundId): RoundRequest {
  const opened = read.entries.find(entry => entry.kind === 'card-opened' && entry.round === round)
  if (opened?.kind !== 'card-opened') throw new TypeError(`round ${round} was never opened`)
  return opened.request as unknown as RoundRequest
}

export const plainData = (value: unknown): LoopData => JSON.parse(JSON.stringify(value)) as LoopData

function answeredFirst(
  requests: readonly CardRequest[],
  replies: readonly Readonly<{ card: DurableEvidence; reply: CardReply }>[],
): readonly Replied[] | null {
  const replied = replies.flatMap(({ card, reply }, index): Replied[] =>
    reply.kind === 'invalidated' || reply.kind === 'pending'
      ? []
      : [{ identity: requests[index]?.identity ?? '', card, response: reply }],
  )
  return replied.length === replies.length && replies.length > 0 ? replied : null
}

export const asking = (
  card: LoopCard | undefined,
): card is LoopCard & Readonly<{ state: 'opened' | 'presented' }> =>
  card?.state === 'opened' || card?.state === 'presented'

const CLOSED_VETO: ExtensionInvocationResult = {
  kind: 'output',
  value: { kind: 'veto', reason: 'card-closed' },
}
export const NOBODY_VETO: ExtensionInvocationResult = {
  kind: 'output',
  value: { kind: 'veto', reason: 'nobody-to-ask' },
}
