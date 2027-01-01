import type {
  Access,
  AgentExecutionId,
  Authority,
  CardReply,
  CardRequest,
  CardRoundId,
  DecisionCards,
  DurableEvidence,
  Failure,
  PassageId,
} from '@omne-harness/agent-contract'
import { succeed, type Outcome } from '@omne-harness/operation-result'
import { agentEvidence } from './identities.ts'

type Unavailable = Extract<Failure, { kind: 'unavailable' }>

type CardRoundRequest = Readonly<{
  passage: PassageId
  round: CardRoundId
  original: DurableEvidence
  requests: readonly CardRequest[]
}>
type RoundCards =
  | Readonly<{ kind: 'cards'; cards: readonly DurableEvidence[] }>
  | Readonly<{ kind: 'refused'; failure: DurableEvidence }>
  | Readonly<{ kind: 'unknown'; failure: Unavailable }>
export type CardDesk = Readonly<{
  present(request: CardRoundRequest): Promise<Outcome<RoundCards, Failure>>
  read(card: DurableEvidence): Promise<Outcome<CardReply, Failure>>
  opened(round: CardRoundId): void
}>

type Request = Parameters<CardDesk['present']>[0]

export const PRESENTING_UNKNOWN: Unavailable = {
  kind: 'unavailable',
  owner: 'agentDecisionCards',
  diagnostic: 'the result of presenting a card round is unknown',
}
const unknown = (): Outcome<RoundCards, Failure> =>
  succeed({ kind: 'unknown', failure: PRESENTING_UNKNOWN })

// A round this process opened is presented; any other is looked up by its round and whole request
// first, so a lost receipt does not present the cards again.
export function createCardDesk<P>(
  ports: Readonly<{ cards: DecisionCards<P> }>,
  access: Access<P>,
  execution: AgentExecutionId,
  unsent: Set<CardRoundId>,
  authority: () => Authority,
): CardDesk {
  async function present(request: Request): Promise<Outcome<RoundCards, Failure>> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (unsent.delete(request.round)) {
        const presented = await ports.cards.present({ ...access, advance: authority(), ...request })
        if ('ok' in presented) return succeed({ kind: 'cards', cards: presented.ok })
        const { failure } = presented
        if (failure.kind === 'denied' || failure.kind === 'conflict' || failure.kind === 'invalid')
          return succeed({
            kind: 'refused',
            failure: agentEvidence(`${request.round}/present-failed`, failure),
          })
        // The port was not there, so nothing was presented: the round stays unsent and goes again.
        if (failure.kind === 'unavailable') {
          unsent.add(request.round)
          return succeed({ kind: 'unknown', failure })
        }
        if (failure.kind !== 'commit-unknown') return presented
      }
      const found = await ports.cards.lookup({ ...access, execution, ...request })
      if ('failure' in found)
        return found.failure.kind === 'unavailable'
          ? succeed({ kind: 'unknown', failure: found.failure })
          : found
      if (found.ok.kind === 'presented') return succeed({ kind: 'cards', cards: found.ok.cards })
      if (found.ok.kind === 'unknown') return unknown()
      unsent.add(request.round)
    }
    return unknown()
  }
  return {
    present,
    read: card => ports.cards.read({ ...access, card }),
    opened: round => void unsent.add(round),
  }
}
