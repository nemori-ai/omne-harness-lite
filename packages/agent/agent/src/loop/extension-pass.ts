import {
  cardRequestOf,
  type ActionId,
  type AgentCheckpoint,
  type CardRoundId,
  type Conclusion,
  type ExtensionChain,
  type Passage,
} from '@omne-harness/agent-contract'
import { callId, vetoes, type With } from '../extension-chain.ts'
import { cardRequestIdentity, cardRound } from '../identities.ts'
import { openRound, repeatsAnsweredRound } from './passages.ts'

const finalOf = (call: Passage): Conclusion | null =>
  call.progress.kind === 'resolved' || call.progress.kind === 'applied'
    ? call.progress.conclusion
    : null

export function callsOf(
  chain: ExtensionChain,
  passages: readonly Passage[],
  action: ActionId | null,
): readonly Passage[] {
  const calls: Passage[] = []
  for (let ordinal = 0; ordinal < chain.members.length; ordinal += 1) {
    const id = callId(chain.pass, action, ordinal)
    const call = passages.find(passage => passage.id === id)
    if (call === undefined) break
    calls.push(call)
  }
  return calls
}

export type ChainState =
  | Readonly<{ kind: 'pending'; call: Passage; earlier: readonly Conclusion[] }>
  | Readonly<{ kind: 'ended'; conclusions: readonly Conclusion[] }>

export function chainState(calls: readonly Passage[]): ChainState {
  const conclusions: Conclusion[] = []
  for (const call of calls) {
    const conclusion = finalOf(call)
    if (conclusion === null) return { kind: 'pending', call, earlier: conclusions }
    conclusions.push(conclusion)
  }
  return { kind: 'ended', conclusions }
}

export function nextOrdinal(chain: ExtensionChain, call: Passage, conclusion: Conclusion) {
  const next = call.ordinal + 1
  return vetoes(conclusion) || next >= chain.members.length ? null : next
}

/** What the checkpoint holds once a pass is adopted: no open chain, and none of its calls. */
export type PassState = Pick<AgentCheckpoint, 'chain' | 'passages'>

export function closedPass(at: PassState): Partial<PassState> {
  const { chain } = at
  if (chain === null) return {}
  return {
    chain: null,
    passages: at.passages.filter(passage => !passage.id.startsWith(`${chain.pass}/`)),
  }
}

export type Asked =
  | Readonly<{ kind: 'opened'; call: Passage; round: CardRoundId }>
  | Readonly<{ kind: 'repeated' }>

export function askedRound(call: Passage, ask: With<'ask'>): Asked {
  const rounds = call.progress.kind === 'requested' ? 0 : call.progress.rounds.length
  const round = cardRound(call.id, rounds + 1)
  const requests = [cardRequestOf(cardRequestIdentity(round, 1), ask.output.card)]
  if (repeatsAnsweredRound(call, requests)) return { kind: 'repeated' }
  const opened = openRound(call, round, ask, requests)
  if ('failure' in opened)
    throw new Error(`the call ${call.id} cannot open a round in ${opened.failure.state}`)
  return { kind: 'opened', call: opened.ok, round }
}
