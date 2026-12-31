import type { Exchange } from './exchange.ts'
import type { Heard, SpeaksAs } from './heard.ts'
import { stepOf, type Step } from './step.ts'

export type DispatchInput = Readonly<{
  heard: Heard
  speaker: SpeaksAs
  /** It was fetched after a time away longer than the person lets pass. */
  late: boolean
  /** It was taken down before, or the assistant wrote it. */
  known: 'seen' | 'own' | null
  /** What private words can be besides words: a code to bind an account with, or the answer to a card. */
  word: 'binding' | 'card' | null
  exchange: Exchange | null
  /** Whether what the person wrote down covers this group or this colleague. */
  brief: boolean
  /** What the exchange was stopped for is no more. */
  gone: boolean
  /** The account the assistant hears with is the person's own. */
  asPerson: boolean
}>
/** What the person is told when nobody answers a colleague; a word of their own is answered by pointing at the application. */
export type Tell = 'no-brief' | 'late' | 'self-spoke'
export type Dispatch =
  | Readonly<{ kind: 'ignore'; why: 'seen' | 'own' | 'bot' | 'not-ours' }>
  | Readonly<{ kind: 'binding' | 'card' }>
  /** It is a change of a message that was handed over, or that still waits to be. */
  | Readonly<{ kind: 'change' }>
  | Readonly<{ kind: 'exchange'; step: Exclude<Step, { kind: 'barred' }> }>
  | Readonly<{ kind: 'open' }>
  | Readonly<{ kind: 'tell'; what: Tell }>

const ignore = (why: Extract<Dispatch, { kind: 'ignore' }>['why']): Dispatch => ({
  kind: 'ignore',
  why,
})

/** The word as an event of the exchange it is in. */
function inExchange(input: DispatchInput, exchange: Exchange): Dispatch {
  const { heard, speaker, brief } = input
  const isAsked = heard.addressed === 'yes' || heard.place.kind === 'private'
  if (speaker === 'self') {
    const back = heard.addressed === 'yes' && heard.place.kind === 'group'
    const step = stepOf(
      exchange,
      back ? { kind: 'hand-back', brief, gone: input.gone } : { kind: 'person-speaks' },
    )
    return step.kind === 'barred' ? { kind: 'tell', what: 'no-brief' } : { kind: 'exchange', step }
  }
  // What the person asked is answered however late; anything else that late is the person's to pick from.
  const isTheirQuestion = exchange.home?.kind === 'work' && exchange.state !== 'over'
  if (input.late && !isTheirQuestion && exchange.state !== 'taken')
    return isAsked || exchange.state === 'talking'
      ? { kind: 'tell', what: 'late' }
      : ignore('not-ours')
  const step = stepOf(exchange, { kind: 'colleague', addressed: isAsked, brief })
  return step.kind === 'barred' ? ignore('not-ours') : { kind: 'exchange', step }
}

/** Where one thing heard goes. The questions are asked in this order, and the first that holds decides; none of them is asked of a model. */
export function dispatchOf(input: DispatchInput): Dispatch {
  const { heard, speaker, known, word, exchange, brief } = input
  if (known !== null) return ignore(known)
  if (speaker === 'bot') return ignore('bot')
  if (word !== null && heard.place.kind === 'private') return { kind: word }
  if (heard.kind !== 'said') return exchange === null ? ignore('not-ours') : { kind: 'change' }
  if (exchange !== null) return inExchange(input, exchange)
  const isPrivate = heard.place.kind === 'private'
  if (isPrivate && input.asPerson && !brief) return ignore('not-ours')
  if (heard.addressed !== 'yes' && !isPrivate) return ignore('not-ours')
  if (speaker === 'self') return { kind: 'tell', what: 'self-spoke' }
  if (input.late) return { kind: 'tell', what: 'late' }
  return brief ? { kind: 'open' } : { kind: 'tell', what: 'no-brief' }
}
