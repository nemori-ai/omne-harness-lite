import type { Exchange } from './exchange.ts'

/** `waiting`: the platform said it was too soon, so it was never given. `unsure`: nobody could tell to the end, and the person was told. */
export type SendState = 'sending' | 'waiting' | 'sent' | 'refused' | 'unknown' | 'unsure'

export const UNREACHABLE = 'unreachable'
export type Landed = Readonly<{ id: string; place: string; topic: string | null }>
/** What a platform answers of one message. `too-soon` says that this one did not go. */
export type SendAnswer =
  | Readonly<{ kind: 'sent' } & Landed>
  /** `gone`: the assistant is no more where it would speak. */
  | Readonly<{ kind: 'refused'; reason: string; gone: boolean }>
  | Readonly<{ kind: 'too-soon'; afterMs: number }>
  | Readonly<{ kind: 'unknown'; reason: string }>
export type FindAnswer =
  | Readonly<{ kind: 'found' } & Landed>
  | Readonly<{ kind: 'not-there' | 'cannot' }>

export type NotClear = 'taken-over' | 'stopped' | 'over' | 'not-yours' | 'new-words' | 'too-many'
export type SendEvent =
  | Readonly<{ kind: 'give'; clear: NotClear | null }>
  | Readonly<{ kind: 'answered'; answer: SendAnswer }>
  | Readonly<{ kind: 'found'; answer: FindAnswer; looksLeft: number }>
  | Readonly<{ kind: 'restarted' }>

/** `give` to the platform, once; `look` for it there; `tell` the person that nobody knows. */
export type SendStep = Readonly<{ state: SendState | null; act: 'give' | 'look' | 'tell' | null }>
const at = (state: SendState | null, act: SendStep['act'] = null): SendStep => ({ state, act })

const ENDED: ReadonlySet<SendState> = new Set(['sent', 'refused', 'unsure'])
export const isSettled = (state: SendState): boolean => ENDED.has(state)

/** The one table of a message on its way out. It is written down as `sending` before it is given, so what is found so after a fall may have gone; it is looked for, and never given again. */
export function sendStep(state: SendState | null, event: SendEvent): SendStep {
  if (state !== null && isSettled(state)) return at(state)
  switch (event.kind) {
    case 'give':
      if (state === 'sending' || state === 'unknown') return at(state)
      return event.clear === null ? at('sending', 'give') : at('refused')
    case 'answered':
      if (state !== 'sending' && state !== 'unknown') return at(state)
      if (event.answer.kind === 'too-soon') return at(state === 'sending' ? 'waiting' : state)
      return event.answer.kind === 'unknown' ? at('unknown', 'look') : at(event.answer.kind)
    case 'found':
      if (state !== 'unknown') return at(state)
      if (event.answer.kind === 'found') return at('sent')
      return event.answer.kind === 'cannot' || event.looksLeft <= 0
        ? at('unsure', 'tell')
        : at('unknown', 'look')
    case 'restarted':
      return state === 'sending' ? at('unknown', 'look') : at(state)
  }
}

const HOUR_MS = 3_600_000
export const sentLately = (sentAt: readonly string[], now: string): readonly string[] =>
  sentAt.filter(at => Date.parse(now) - Date.parse(at) < HOUR_MS)

/** What has to stand at the moment a message is given: the exchange is still this session's to answer, and nothing was said after it was written. `unseen`: the session has words of this exchange it had not read when it wrote. */
export function clearToSend(
  exchange: Exchange,
  by: Readonly<{ session: string; unseen: boolean; now: string; hourly: number }>,
): NotClear | null {
  if (exchange.state === 'taken') return 'taken-over'
  if (exchange.state !== 'talking') return exchange.state
  if (exchange.home?.session !== by.session) return 'not-yours'
  if (by.unseen || exchange.given < exchange.heard || exchange.handing !== null) return 'new-words'
  return sentLately(exchange.sentAt, by.now).length >= by.hourly ? 'too-many' : null
}
